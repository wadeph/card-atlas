import CoreGraphics
import CoreImage
import CoreImage.CIFilterBuiltins
import ExpoModulesCore
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

public final class CardAtlasScannerModule: Module {
  private let cachePrefix = "card-atlas-enhanced-"
  private let imageContext = CIContext()

  public func definition() -> ModuleDefinition {
    Name("CardAtlasScanner")

    AsyncFunction("recognize") { (uri: String, scripts: [String]) in
      try self.recognize(self.readImage(uri), scripts: scripts)
    }

    AsyncFunction("enhance") { (uri: String) in
      try self.enhance(self.readImage(uri))
    }

    AsyncFunction("releaseEnhanced") { (uri: String) in
      try self.releaseEnhanced(uri)
    }
  }

  private func readImage(_ uri: String) throws -> CGImage {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 2400,
    ]
    guard let url = URL(string: uri), url.isFileURL,
      let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else {
      throw ScannerError.imageUnreadable
    }
    return image
  }

  private func recognize(_ image: CGImage, scripts: [String]) throws -> [String: Any] {
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    text.usesLanguageCorrection = false
    let languagesByScript = [
      "latin": ["en-US", "es-ES", "pt-BR", "fr-FR", "tr-TR", "id-ID"],
      "chinese": ["zh-Hans", "zh-Hant"],
      "japanese": ["ja-JP"],
      "korean": ["ko-KR"],
    ]
    let supported = try text.supportedRecognitionLanguages()
    let languages = scripts.flatMap { languagesByScript[$0] ?? [] }.filter { supported.contains($0) }
    if !languages.isEmpty {
      text.recognitionLanguages = languages
    }

    let barcode = VNDetectBarcodesRequest()
    barcode.symbologies = [.qr]
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([text, barcode])

    let lines: [[String: Any]] = (text.results ?? []).compactMap { result in
      guard let candidate = result.topCandidates(1).first else { return nil }
      return [
        "text": candidate.string,
        "confidence": Double(candidate.confidence),
        "bounds": [
          "left": Double(result.boundingBox.minX),
          "top": Double(1 - result.boundingBox.maxY),
          "width": Double(result.boundingBox.width),
          "height": Double(result.boundingBox.height),
        ],
      ]
    }
    let qr = (barcode.results ?? []).compactMap(\.payloadStringValue)
    return ["lines": lines, "qr": qr]
  }

  private func enhance(_ image: CGImage) throws -> String? {
    let request = VNDetectRectanglesRequest()
    request.maximumObservations = 6
    request.minimumAspectRatio = 0.38
    request.maximumAspectRatio = 0.85
    request.minimumSize = 0.22
    request.minimumConfidence = 0.7
    request.quadratureTolerance = 32
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])

    let card = (request.results ?? [])
      .filter { result in
        let box = result.boundingBox
        return box.width * box.height >= 0.20 && box.minX > 0.002 && box.minY > 0.002
          && box.maxX < 0.998 && box.maxY < 0.998
      }
      .max { a, b in
        a.boundingBox.width * a.boundingBox.height < b.boundingBox.width * b.boundingBox.height
      }
    guard let card else { return nil }

    let input = CIImage(cgImage: image)
    let correction = CIFilter.perspectiveCorrection()
    correction.inputImage = input
    correction.crop = true
    correction.topLeft = scale(card.topLeft, to: input.extent.size)
    correction.topRight = scale(card.topRight, to: input.extent.size)
    correction.bottomLeft = scale(card.bottomLeft, to: input.extent.size)
    correction.bottomRight = scale(card.bottomRight, to: input.extent.size)
    guard let corrected = correction.outputImage, !corrected.extent.isEmpty else { return nil }

    let sharpen = CIFilter.sharpenLuminance()
    sharpen.inputImage = corrected
    sharpen.sharpness = 0.2
    guard let output = sharpen.outputImage,
      let rendered = imageContext.createCGImage(output, from: corrected.extent)
    else { return nil }

    let url = try cacheDirectory().appendingPathComponent("\(cachePrefix)\(UUID().uuidString).jpg")
    guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
      throw ScannerError.imageWriteFailed
    }
    CGImageDestinationAddImage(destination, rendered, [kCGImageDestinationLossyCompressionQuality: 0.94] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else {
      try? FileManager.default.removeItem(at: url)
      throw ScannerError.imageWriteFailed
    }
    return url.absoluteString
  }

  private func releaseEnhanced(_ uri: String) throws {
    guard let url = URL(string: uri), url.isFileURL else { return }
    let file = url.resolvingSymlinksInPath().standardizedFileURL
    guard file.deletingLastPathComponent().path == (try cacheDirectory()).path,
      file.lastPathComponent.hasPrefix(cachePrefix), file.pathExtension == "jpg",
      FileManager.default.fileExists(atPath: file.path) else { return }
    try FileManager.default.removeItem(at: file)
  }

  private func cacheDirectory() throws -> URL {
    try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .resolvingSymlinksInPath().standardizedFileURL
  }

  private func scale(_ point: CGPoint, to size: CGSize) -> CGPoint {
    CGPoint(x: point.x * size.width, y: point.y * size.height)
  }

  private enum ScannerError: LocalizedError {
    case imageUnreadable
    case imageWriteFailed

    var errorDescription: String? {
      switch self {
      case .imageUnreadable: return "The selected local image could not be read."
      case .imageWriteFailed: return "The enhanced image could not be saved."
      }
    }
  }
}
