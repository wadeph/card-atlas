package com.cardatlas.scanner

import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizerOptionsInterface
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit

class CardAtlasScannerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CardAtlasScanner")

    AsyncFunction("recognize") { uri: String, scripts: List<String> ->
      val bitmap = CardImage.decode(context(), uri)
      recognize(InputImage.fromBitmap(bitmap, 0), scripts, bitmap.width, bitmap.height)
    }

    AsyncFunction("enhance") { uri: String ->
      val context = context()
      val bitmap = CardImage.decode(context, uri)
      try {
        CardImage.enhance(context, bitmap)
      } finally {
        bitmap.recycle()
      }
    }

    AsyncFunction("releaseEnhanced") { uri: String ->
      CardImage.releaseEnhanced(context(), uri)
    }
  }

  private fun context() = checkNotNull(appContext.reactContext) { "The scanner context is no longer available." }

  private fun recognize(image: InputImage, scripts: List<String>, width: Int, height: Int): Map<String, Any> {
    val lines = scripts.distinct().flatMap { script ->
      TextRecognition.getClient(textOptions(script)).use { client ->
        val result = Tasks.await(client.process(image), 20, TimeUnit.SECONDS)
        result.textBlocks.flatMap { block ->
          block.lines.map { line ->
            val data = mutableMapOf<String, Any>(
              "text" to line.text,
              "confidence" to line.confidence.toDouble(),
              "script" to script,
              "language" to line.recognizedLanguage,
            )
            line.boundingBox?.let { box ->
              val left = (box.left.toDouble() / width).coerceIn(0.0, 1.0)
              val top = (box.top.toDouble() / height).coerceIn(0.0, 1.0)
              data["bounds"] = mapOf(
                "left" to left,
                "top" to top,
                "width" to (box.right.toDouble() / width - left).coerceIn(0.0, 1.0 - left),
                "height" to (box.bottom.toDouble() / height - top).coerceIn(0.0, 1.0 - top),
              )
            }
            data
          }
        }
      }
    }

    val options = BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
    val qr = BarcodeScanning.getClient(options).use { scanner ->
      Tasks.await(scanner.process(image), 20, TimeUnit.SECONDS).mapNotNull { it.rawValue }.distinct()
    }
    return mapOf("lines" to lines, "qr" to qr)
  }

  private fun textOptions(script: String): TextRecognizerOptionsInterface = when (script) {
    "latin" -> TextRecognizerOptions.DEFAULT_OPTIONS
    "chinese" -> ChineseTextRecognizerOptions.Builder().build()
    "japanese" -> JapaneseTextRecognizerOptions.Builder().build()
    "korean" -> KoreanTextRecognizerOptions.Builder().build()
    else -> throw IllegalArgumentException("Unsupported OCR script.")
  }
}
