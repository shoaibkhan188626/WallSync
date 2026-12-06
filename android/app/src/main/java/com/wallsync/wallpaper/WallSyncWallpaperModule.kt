package com.wallsync.wallpaper

import android.app.WallpaperManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class WallSyncWallpaperModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun getName(): String = "WallSyncWallpaper"

  override fun invalidate() {
    super.invalidate()
    scope.cancel()
  }

  /**
   * @param sourceUri HTTP(S) URL or local file:// path
   * @param target "home" | "lock" | "both"
   */
  @ReactMethod
  fun applyWallpaper(sourceUri: String, target: String, promise: Promise) {
    if (sourceUri.isBlank()) {
      promise.reject("INVALID_URI", "Wallpaper URI cannot be empty.")
      return
    }

    scope.launch {
      var bitmap: Bitmap? = null
      try {
        val rawBytes = loadImageBytes(sourceUri)
        bitmap = decodeSampledBitmap(rawBytes, maxDimension = 3840)
          ?: throw IllegalStateException("Failed to decode image bitmap.")

        val outputStream = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 95, outputStream)
        val jpegBytes = outputStream.toByteArray()

        val wallpaperManager = WallpaperManager.getInstance(reactApplicationContext)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          val flags = when (target.lowercase()) {
            "home" -> WallpaperManager.FLAG_SYSTEM
            "lock" -> WallpaperManager.FLAG_LOCK
            else -> WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK
          }
          ByteArrayInputStream(jpegBytes).use { stream ->
            wallpaperManager.setStream(stream, null, true, flags)
          }
        } else {
          ByteArrayInputStream(jpegBytes).use { stream ->
            wallpaperManager.setStream(stream)
          }
        }

        withContext(Dispatchers.Main) {
          promise.resolve(true)
        }
      } catch (e: Exception) {
        withContext(Dispatchers.Main) {
          promise.reject("APPLY_FAILED", e.message ?: "Unable to apply wallpaper.", e)
        }
      } finally {
        bitmap?.recycle()
      }
    }
  }

  private fun loadImageBytes(sourceUri: String): ByteArray {
    if (sourceUri.startsWith("file://")) {
      val file = File(sourceUri.removePrefix("file://"))
      if (!file.exists()) {
        throw IllegalArgumentException("Local wallpaper file not found.")
      }
      return file.readBytes()
    }

    val url = URL(sourceUri)
    val connection = (url.openConnection() as HttpURLConnection).apply {
      connectTimeout = 15_000
      readTimeout = 20_000
      instanceFollowRedirects = true
      setRequestProperty("User-Agent", "WallSync-Android/1.0")
    }

    return try {
      connection.connect()
      val code = connection.responseCode
      if (code !in 200..299) {
        throw IllegalStateException("Image server responded with HTTP $code")
      }
      connection.inputStream.use { it.readBytes() }
    } finally {
      connection.disconnect()
    }
  }

  private fun decodeSampledBitmap(bytes: ByteArray, maxDimension: Int): Bitmap? {
    val boundsOptions = BitmapFactory.Options().apply {
      inJustDecodeBounds = true
    }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, boundsOptions)

    val srcWidth = boundsOptions.outWidth
    val srcHeight = boundsOptions.outHeight
    if (srcWidth <= 0 || srcHeight <= 0) {
      return null
    }

    var sampleSize = 1
    while (srcWidth / sampleSize > maxDimension || srcHeight / sampleSize > maxDimension) {
      sampleSize *= 2
    }

    val decodeOptions = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOptions)
  }
}