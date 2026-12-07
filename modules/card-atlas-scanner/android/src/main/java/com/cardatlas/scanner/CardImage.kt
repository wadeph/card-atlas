package com.cardatlas.scanner

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrixColorFilter
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import androidx.exifinterface.media.ExifInterface
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal object CardImage {
  private const val MAX_EDGE = 2400
  private const val PREVIEW_EDGE = 640
  private const val CACHE_PREFIX = "card-atlas-enhanced-"

  fun decode(context: Context, uriString: String): Bitmap {
    val uri = Uri.parse(uriString)
    require(uri.scheme == "file" || uri.scheme == "content") { "Choose a local image." }
    val resolver = context.contentResolver
    if (Build.VERSION.SDK_INT >= 28) {
      return ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val scale = min(1.0, MAX_EDGE.toDouble() / max(info.size.width, info.size.height))
        if (scale < 1.0) {
          decoder.setTargetSize(max(1, (info.size.width * scale).roundToInt()), max(1, (info.size.height * scale).roundToInt()))
        }
      }
    }

    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
    require(options.outWidth > 0 && options.outHeight > 0) { "The image could not be read." }
    val longEdge = max(options.outWidth, options.outHeight)
    options.inJustDecodeBounds = false
    while (longEdge / options.inSampleSize.coerceAtLeast(1) > MAX_EDGE) {
      options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    }
    val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
      ?: error("The image could not be read.")
    val orientation = resolver.openInputStream(uri)?.use { input ->
      runCatching { ExifInterface(input) }.getOrNull()
    } ?: return decoded
    if (orientation.rotationDegrees == 0 && !orientation.isFlipped) return decoded
    val matrix = Matrix().apply {
      if (orientation.isFlipped) postScale(-1f, 1f)
      postRotate(orientation.rotationDegrees.toFloat())
    }
    return Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true).also {
      if (it !== decoded) decoded.recycle()
    }
  }

  fun enhance(context: Context, bitmap: Bitmap): String? {
    val scale = min(1.0, PREVIEW_EDGE.toDouble() / max(bitmap.width, bitmap.height))
    val previewWidth = max(1, (bitmap.width * scale).roundToInt())
    val previewHeight = max(1, (bitmap.height * scale).roundToInt())
    val preview = Bitmap.createScaledBitmap(bitmap, previewWidth, previewHeight, true)
    val pixels = IntArray(previewWidth * previewHeight)
    try {
      preview.getPixels(pixels, 0, previewWidth, 0, 0, previewWidth, previewHeight)
    } finally {
      if (preview !== bitmap) preview.recycle()
    }
    val corners = CardBoundary.find(pixels, previewWidth, previewHeight) ?: return null
    val width = max(corners[0].distanceTo(corners[1]), corners[2].distanceTo(corners[3])) * bitmap.width / previewWidth
    val height = max(corners[0].distanceTo(corners[3]), corners[1].distanceTo(corners[2])) * bitmap.height / previewHeight
    val outputWidth = width.roundToInt()
    val outputHeight = height.roundToInt()
    val source = FloatArray(8) { index ->
      val point = corners[index / 2]
      if (index % 2 == 0) point.x.toFloat() * bitmap.width / previewWidth
      else point.y.toFloat() * bitmap.height / previewHeight
    }
    val right = outputWidth - 1f
    val bottom = outputHeight - 1f
    val destination = floatArrayOf(0f, 0f, right, 0f, right, bottom, 0f, bottom)
    val perspective = Matrix()
    if (!perspective.setPolyToPoly(source, 0, destination, 0, 4)) return null
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
      colorFilter = ColorMatrixColorFilter(floatArrayOf(
        1.05f, 0f, 0f, 0f, -6f,
        0f, 1.05f, 0f, 0f, -6f,
        0f, 0f, 1.05f, 0f, -6f,
        0f, 0f, 0f, 1f, 0f,
      ))
    }
    val output = Bitmap.createBitmap(outputWidth, outputHeight, Bitmap.Config.ARGB_8888)
    try {
      Canvas(output).drawBitmap(bitmap, perspective, paint)
      return writeEnhanced(context, output)
    } finally {
      output.recycle()
    }
  }

  private fun writeEnhanced(context: Context, bitmap: Bitmap): String {
    val file = File.createTempFile(CACHE_PREFIX, ".jpg", context.cacheDir)
    try {
      file.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 94, it)) }
      return Uri.fromFile(file).toString()
    } catch (error: Exception) {
      file.delete()
      throw error
    }
  }

  fun releaseEnhanced(context: Context, uriString: String) {
    val uri = Uri.parse(uriString)
    if (uri.scheme != "file") return
    val file = uri.path?.let(::File)?.canonicalFile ?: return
    if (file.parentFile == context.cacheDir.canonicalFile && file.name.startsWith(CACHE_PREFIX) && file.extension == "jpg") {
      file.delete()
    }
  }

}
