package com.wallsync.wallpaper

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.util.DisplayMetrics
import android.view.WindowManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.max

/**
 * Error codes surfaced to JS via promise.reject(code, ...):
 *  INVALID_URI, INVALID_TARGET, UNSUPPORTED_TARGET, NOT_ALLOWED, FILE_NOT_FOUND,
 *  DOWNLOAD_FAILED, FILE_TOO_LARGE, DECODE_FAILED, OUT_OF_MEMORY, APPLY_FAILED
 */
private class WallpaperException(
  val code: String,
  message: String,
  cause: Throwable? = null
) : Exception(message, cause)

class WallSyncWallpaperModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  // Serialises apply calls so rapid taps can't race each other.
  private val applyMutex = Mutex()

  init {
    scope.launch { cleanStaleTempFiles() }
  }

  override fun getName(): String = "WallSyncWallpaper"

  override fun invalidate() {
    super.invalidate()
    scope.cancel()
  }

  /**
   * @param sourceUri HTTP(S) URL or local file:// URI
   * @param target "home" | "lock" | "both"
   */
  @ReactMethod
  fun applyWallpaper(sourceUri: String, target: String, cropScale: Double, cropOffsetX: Double, cropOffsetY: Double, promise: Promise) {
    if (sourceUri.isBlank()) {
      promise.reject("INVALID_URI", "Wallpaper URI cannot be empty.")
      return
    }

    val flags = try {
      resolveTargetFlags(target)
    } catch (e: WallpaperException) {
      promise.reject(e.code, e.message)
      return
    }

    scope.launch {
      try {
        applyMutex.withLock {
          performApply(sourceUri.trim(), flags, cropScale.coerceIn(1.0,4.0).toFloat(), cropOffsetX.coerceIn(-0.5,0.5).toFloat(), cropOffsetY.coerceIn(-0.5,0.5).toFloat())
        }
        promise.resolve(true)
      } catch (e: CancellationException) {
        throw e // Module invalidated; let the coroutine cancel cleanly.
      } catch (e: WallpaperException) {
        promise.reject(e.code, e.message, e)
      } catch (e: OutOfMemoryError) {
        promise.reject(
          "OUT_OF_MEMORY",
          "Image is too large to process on this device.",
          e
        )
      } catch (e: Throwable) {
        promise.reject("APPLY_FAILED", e.message ?: "Unable to apply wallpaper.", e)
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Core flow
  // ---------------------------------------------------------------------------

  private suspend fun performApply(sourceUri: String, flags: Int, cropScale: Float, cropOffsetX: Float, cropOffsetY: Float) {
    val wallpaperManager = WallpaperManager.getInstance(reactApplicationContext)
    checkWallpaperAllowed(wallpaperManager)

    val uri = try {
      Uri.parse(sourceUri)
    } catch (e: Exception) {
      throw WallpaperException("INVALID_URI", "Wallpaper URI is malformed.", e)
    }

    var tempFile: File? = null
    var decoded: Bitmap? = null
    var finalBitmap: Bitmap? = null

    try {
      val imageFile: File = when (uri.scheme?.lowercase()) {
        "file" -> {
          val path = uri.path
            ?: throw WallpaperException("INVALID_URI", "Local file path is missing.")
          File(path).also {
            if (!it.exists() || !it.isFile) {
              throw WallpaperException("FILE_NOT_FOUND", "Local wallpaper file not found.")
            }
          }
        }
        "http", "https" -> downloadToTempFile(sourceUri).also { tempFile = it }
        else -> throw WallpaperException(
          "INVALID_URI",
          "Only http, https and file URIs are supported."
        )
      }

      val (screenWidth, screenHeight) = getPhysicalScreenSize()

      // Tell the launcher the exact display dimensions so it doesn't stretch
      // the wallpaper across scrollable pages. Some OEMs ignore this.
      try {
        wallpaperManager.suggestDesiredDimensions(screenWidth, screenHeight)
      } catch (_: Exception) {
      }

      currentCoroutineContext().ensureActive()

      val orientation = readExifOrientation(imageFile)

      decoded = decodeSampledBitmap(
        file = imageFile,
        reqWidth = (screenWidth * cropScale).toInt(),
        reqHeight = (screenHeight * cropScale).toInt(),
        swapAxes = orientation.swapsAxes
      ) ?: throw WallpaperException("DECODE_FAILED", "Failed to decode wallpaper image.")

      currentCoroutineContext().ensureActive()

      finalBitmap = createCenterCroppedBitmap(
        source = decoded, targetWidth = screenWidth, targetHeight = screenHeight,
        orientation = orientation, cropScale = cropScale,
        cropOffsetX = cropOffsetX, cropOffsetY = cropOffsetY
      )

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        wallpaperManager.setBitmap(finalBitmap, null, true, flags)
      } else {
        wallpaperManager.setBitmap(finalBitmap)
      }
    } finally {
      if (finalBitmap != null && finalBitmap !== decoded) {
        finalBitmap.recycle()
      }
      decoded?.recycle()
      tempFile?.delete()
    }
  }

  // ---------------------------------------------------------------------------
  // Validation helpers
  // ---------------------------------------------------------------------------

  private fun resolveTargetFlags(target: String): Int {
    val normalized = target.trim().lowercase()
    if (normalized != "home" && normalized != "lock" && normalized != "both") {
      throw WallpaperException(
        "INVALID_TARGET",
        "Target must be \"home\", \"lock\" or \"both\"."
      )
    }

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
      // Pre-N devices can only set a single shared wallpaper.
      if (normalized == "lock") {
        throw WallpaperException(
          "UNSUPPORTED_TARGET",
          "Setting the lock screen separately requires Android 7.0 or newer."
        )
      }
      return 0
    }

    return when (normalized) {
      "home" -> WallpaperManager.FLAG_SYSTEM
      "lock" -> WallpaperManager.FLAG_LOCK
      else -> WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK
    }
  }

  private fun checkWallpaperAllowed(manager: WallpaperManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !manager.isWallpaperSupported) {
      throw WallpaperException("NOT_ALLOWED", "This device does not support wallpapers.")
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !manager.isSetWallpaperAllowed) {
      throw WallpaperException(
        "NOT_ALLOWED",
        "Changing the wallpaper is disabled on this device or profile."
      )
    }
  }

  // ---------------------------------------------------------------------------
  // Screen size
  // ---------------------------------------------------------------------------

  private fun getPhysicalScreenSize(): Pair<Int, Int> {
    val windowManager =
      reactApplicationContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager

    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val bounds = windowManager.maximumWindowMetrics.bounds
      Pair(bounds.width(), bounds.height())
    } else {
      val metrics = DisplayMetrics()
      @Suppress("DEPRECATION")
      windowManager.defaultDisplay.getRealMetrics(metrics)
      Pair(metrics.widthPixels, metrics.heightPixels)
    }
  }

  // ---------------------------------------------------------------------------
  // Decoding
  // ---------------------------------------------------------------------------

  private class ExifTransform(
    val rotationDegrees: Float,
    val flipHorizontal: Boolean
  ) {
    val swapsAxes: Boolean
      get() = rotationDegrees == 90f || rotationDegrees == 270f
  }

  private fun readExifOrientation(file: File): ExifTransform {
    val orientation = try {
      ExifInterface(file.absolutePath).getAttributeInt(
        ExifInterface.TAG_ORIENTATION,
        ExifInterface.ORIENTATION_NORMAL
      )
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    return when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> ExifTransform(90f, false)
      ExifInterface.ORIENTATION_ROTATE_180 -> ExifTransform(180f, false)
      ExifInterface.ORIENTATION_ROTATE_270 -> ExifTransform(270f, false)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> ExifTransform(0f, true)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> ExifTransform(180f, true)
      ExifInterface.ORIENTATION_TRANSPOSE -> ExifTransform(90f, true)
      ExifInterface.ORIENTATION_TRANSVERSE -> ExifTransform(270f, true)
      else -> ExifTransform(0f, false)
    }
  }

  private fun decodeSampledBitmap(
    file: File,
    reqWidth: Int,
    reqHeight: Int,
    swapAxes: Boolean
  ): Bitmap? {
    val boundsOptions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, boundsOptions)

    val rawWidth = boundsOptions.outWidth
    val rawHeight = boundsOptions.outHeight
    if (rawWidth <= 0 || rawHeight <= 0) return null

    // Dimensions as the image will appear once EXIF rotation is applied.
    val effWidth = if (swapAxes) rawHeight else rawWidth
    val effHeight = if (swapAxes) rawWidth else rawHeight

    // Scale needed so the image just covers the screen (center-crop).
    val coverScale = max(
      reqWidth.toFloat() / effWidth.toFloat(),
      reqHeight.toFloat() / effHeight.toFloat()
    )

    // Halve while the decoded image would still be at least screen-cover size.
    var sampleSize = 1
    while (coverScale * sampleSize * 2f <= 1f) {
      sampleSize *= 2
    }

    val decodeOptions = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    return BitmapFactory.decodeFile(file.absolutePath, decodeOptions)
  }

  private fun createCenterCroppedBitmap(
    source: Bitmap,
    targetWidth: Int,
    targetHeight: Int,
    orientation: ExifTransform,
    cropScale: Float = 1f, cropOffsetX: Float = 0f, cropOffsetY: Float = 0f
  ): Bitmap {
    val needsTransform = orientation.rotationDegrees != 0f || orientation.flipHorizontal
    if (!needsTransform && cropScale == 1f && cropOffsetX == 0f && cropOffsetY == 0f && source.width == targetWidth && source.height == targetHeight) {
      return source
    }

    val effWidth = if (orientation.swapsAxes) source.height else source.width
    val effHeight = if (orientation.swapsAxes) source.width else source.height

    val scale = max(
      targetWidth.toFloat() / effWidth.toFloat(),
      targetHeight.toFloat() / effHeight.toFloat()
    ) * cropScale

    val output = Bitmap.createBitmap(
      targetWidth.coerceAtLeast(1),
      targetHeight.coerceAtLeast(1),
      Bitmap.Config.ARGB_8888
    )

    // Move the source centre to the origin, apply EXIF rotation/flip, scale to
    // cover, then move the centre to the middle of the output.
    val matrix = Matrix().apply {
      postTranslate(-source.width / 2f, -source.height / 2f)
      if (orientation.rotationDegrees != 0f) postRotate(orientation.rotationDegrees)
      if (orientation.flipHorizontal) postScale(-1f, 1f)
      postScale(scale, scale)
      postTranslate(targetWidth / 2f + cropOffsetX * targetWidth, targetHeight / 2f + cropOffsetY * targetHeight)
    }

    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
    Canvas(output).drawBitmap(source, matrix, paint)
    return output
  }

  // ---------------------------------------------------------------------------
  // Download
  // ---------------------------------------------------------------------------

  private suspend fun downloadToTempFile(sourceUri: String): File {
    val targetFile = try {
      File.createTempFile(TEMP_PREFIX, TEMP_SUFFIX, reactApplicationContext.cacheDir)
    } catch (e: Exception) {
      throw WallpaperException("DOWNLOAD_FAILED", "Unable to create a temporary file.", e)
    }

    try {
      val connection = openFollowingRedirects(sourceUri)
      try {
        val declaredLength = connection.contentLengthLong
        if (declaredLength > MAX_DOWNLOAD_BYTES) {
          throw WallpaperException("FILE_TOO_LARGE", "Image exceeds the maximum allowed size.")
        }

        connection.inputStream.use { input ->
          FileOutputStream(targetFile).use { output ->
            val buffer = ByteArray(16 * 1024)
            var total = 0L
            while (true) {
              currentCoroutineContext().ensureActive()
              val read = input.read(buffer)
              if (read == -1) break
              total += read
              if (total > MAX_DOWNLOAD_BYTES) {
                throw WallpaperException(
                  "FILE_TOO_LARGE",
                  "Image exceeds the maximum allowed size."
                )
              }
              output.write(buffer, 0, read)
            }
          }
        }
      } finally {
        connection.disconnect()
      }
      return targetFile
    } catch (e: Throwable) {
      targetFile.delete()
      if (e is CancellationException || e is WallpaperException || e is OutOfMemoryError) {
        throw e
      }
      throw WallpaperException(
        "DOWNLOAD_FAILED",
        e.message ?: "Unable to download wallpaper.",
        e
      )
    }
  }

  /**
   * Opens a connection and follows redirects manually so that http -> https
   * redirects (which HttpURLConnection refuses to follow) still work, and
   * every hop is checked to be http(s).
   */
  private fun openFollowingRedirects(initialUrl: String): HttpURLConnection {
    var current = URL(initialUrl)

    repeat(MAX_REDIRECTS + 1) {
      val protocol = current.protocol.lowercase()
      if (protocol != "http" && protocol != "https") {
        throw WallpaperException("INVALID_URI", "Redirected to an unsupported URL scheme.")
      }

      val connection = (current.openConnection() as HttpURLConnection).apply {
        connectTimeout = 15_000
        readTimeout = 25_000
        instanceFollowRedirects = false
        setRequestProperty("User-Agent", "WallSync-Android/1.0")
      }

      connection.connect()
      val code = connection.responseCode

      when (code) {
        in 200..299 -> return connection
        301, 302, 303, 307, 308 -> {
          val location = connection.getHeaderField("Location")
          connection.disconnect()
          if (location.isNullOrBlank()) {
            throw WallpaperException("DOWNLOAD_FAILED", "Redirect without a Location header.")
          }
          current = URL(current, location)
        }
        else -> {
          connection.disconnect()
          throw WallpaperException("DOWNLOAD_FAILED", "Image server responded with HTTP $code")
        }
      }
    }

    throw WallpaperException("DOWNLOAD_FAILED", "Too many redirects.")
  }

  // ---------------------------------------------------------------------------
  // Housekeeping
  // ---------------------------------------------------------------------------

  /** Removes temp files left behind if the process was killed mid-download. */
  private fun cleanStaleTempFiles() {
    try {
      val cutoff = System.currentTimeMillis() - STALE_TEMP_AGE_MS
      reactApplicationContext.cacheDir
        .listFiles { f -> f.isFile && f.name.startsWith(TEMP_PREFIX) }
        ?.filter { it.lastModified() < cutoff }
        ?.forEach { it.delete() }
    } catch (_: Exception) {
    }
  }

  private companion object {
    const val TEMP_PREFIX = "wallsync_apply_"
    const val TEMP_SUFFIX = ".img"
    const val MAX_DOWNLOAD_BYTES = 50L * 1024L * 1024L // 50 MB
    const val MAX_REDIRECTS = 5
    const val STALE_TEMP_AGE_MS = 60L * 60L * 1000L // 1 hour
  }
}