package com.wallsync.wallpaper

import android.Manifest
import android.app.WallpaperManager
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.media.ExifInterface
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.DisplayMetrics
import android.view.WindowManager
import com.wallsync.BuildConfig
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.math.max

/**
 * Shared native wallpaper engine used by the React Native module and the
 * WorkManager rotation worker. All functions are blocking — callers run
 * them off the main thread.
 *
 * Error codes surfaced to JS: INVALID_URI, INVALID_TARGET,
 * UNSUPPORTED_TARGET, NOT_ALLOWED, FILE_NOT_FOUND, DOWNLOAD_FAILED,
 * FILE_TOO_LARGE, DECODE_FAILED, OUT_OF_MEMORY, PERMISSION_REQUIRED,
 * SAVE_FAILED, APPLY_FAILED.
 */
internal class WallpaperException(
  val code: String,
  message: String,
  cause: Throwable? = null
) : Exception(message, cause)

internal object WallpaperEngine {

  data class Crop(val scale: Float = 1f, val offsetX: Float = 0f, val offsetY: Float = 0f) {
    companion object {
      fun of(scale: Double, offsetX: Double, offsetY: Double) = Crop(
        scale.coerceIn(1.0, 4.0).toFloat(),
        offsetX.coerceIn(-0.5, 0.5).toFloat(),
        offsetY.coerceIn(-0.5, 0.5).toFloat()
      )
    }
  }

  /** Ranges mirror src/utils/customization.js. */
  data class Edits(
    val dim: Float = 0f,
    val vignette: Float = 0f,
    val contrast: Float = 1f,
    val blur: Float = 0f
  ) {
    val isEmpty: Boolean
      get() = dim <= 0.001f && vignette <= 0.001f &&
        kotlin.math.abs(contrast - 1f) <= 0.001f && blur <= 0.001f

    companion object {
      fun of(dim: Double, vignette: Double, contrast: Double, blur: Double) = Edits(
        dim.coerceIn(0.0, 0.85).toFloat(),
        vignette.coerceIn(0.0, 0.85).toFloat(),
        contrast.coerceIn(0.5, 1.5).toFloat(),
        blur.coerceIn(0.0, 25.0).toFloat()
      )
    }
  }

  // -------------------------------------------------------------------------
  // Apply
  // -------------------------------------------------------------------------

  fun applyWallpaper(context: Context, sourceUri: String, target: String, crop: Crop, edits: Edits) {
    val flags = resolveTargetFlags(target)
    val wallpaperManager = WallpaperManager.getInstance(context)
    checkWallpaperAllowed(wallpaperManager)

    withResolvedImageFile(context, sourceUri) { imageFile ->
      val (screenWidth, screenHeight) = getPhysicalScreenSize(context)
      // Render at the size the launcher actually wants, not just the
      // physical screen: desiredMinimumWidth/Height is commonly
      // wider than the display (scrolling/parallax home screens),
      // and handing the system a screen-sized bitmap makes it
      // upscale/crop that bitmap itself — a real softness source on
      // the home screen even from a sharp original. Suggesting the
      // same dimensions we render keeps the system's own scaling
      // out of the path. Capped for memory (see resolveRenderSize).
      val (renderWidth, renderHeight) = resolveRenderSize(
        screenWidth,
        screenHeight,
        wallpaperManager.desiredMinimumWidth,
        wallpaperManager.desiredMinimumHeight
      )
      try {
        wallpaperManager.suggestDesiredDimensions(renderWidth, renderHeight)
      } catch (_: Exception) {
      }
      val framed = renderFramed(context, imageFile, renderWidth, renderHeight, crop, edits)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          wallpaperManager.setBitmap(framed, null, true, flags)
        } else {
          wallpaperManager.setBitmap(framed)
        }
      } finally {
        framed.recycle()
      }
    }
  }

  // -------------------------------------------------------------------------
  // Save to gallery (Phase 6)
  // -------------------------------------------------------------------------

  /**
   * Saves the original image bytes untouched (curated quality preserved) to
   * Pictures/WallSync. Android 10+ via MediaStore with IS_PENDING — zero
   * runtime permissions. Pre-10 falls back to the public Pictures directory
   * and requires WRITE_EXTERNAL_STORAGE (declared maxSdkVersion=28; JS
   * requests it only on those versions).
   * @return content:// (or file:// pre-10) URI string of the saved image.
   */
  fun saveToGallery(context: Context, sourceUri: String, title: String, provider: String): String {
    return withResolvedImageFile(context, sourceUri) { imageFile ->
      val mimeType = detectMimeType(imageFile)
        ?: throw WallpaperException("DECODE_FAILED", "File is not a supported image.")
      val displayName = buildDisplayName(title, provider, extensionForMime(mimeType))
      writeToGallery(context, displayName, mimeType) { output ->
        FileInputStream(imageFile).use { input -> input.copyTo(output) }
      }
    }
  }

  /**
   * Saves the framed + edited render (same pixels Apply would set) as a new
   * JPEG in Pictures/WallSync. Non-destructive: the source is never modified.
   */
  fun saveEditedToGallery(
    context: Context,
    sourceUri: String,
    title: String,
    provider: String,
    crop: Crop,
    edits: Edits
  ): String {
    return withResolvedImageFile(context, sourceUri) { imageFile ->
      val (screenWidth, screenHeight) = getPhysicalScreenSize(context)
      val framed = renderFramed(context, imageFile, screenWidth, screenHeight, crop, edits)
      try {
        val displayName = buildDisplayName(title, provider, "jpg")
        writeToGallery(context, displayName, "image/jpeg") { output ->
          if (!framed.compress(Bitmap.CompressFormat.JPEG, 92, output)) {
            throw WallpaperException("SAVE_FAILED", "Unable to encode edited image.")
          }
        }
      } finally {
        framed.recycle()
      }
    }
  }

  private fun writeToGallery(
    context: Context,
    displayName: String,
    mimeType: String,
    writer: (OutputStream) -> Unit
  ): String {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val resolver = context.contentResolver
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, displayName)
        put(MediaStore.Images.Media.MIME_TYPE, mimeType)
        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/WallSync")
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        ?: throw WallpaperException("SAVE_FAILED", "MediaStore insert failed.")
      try {
        val output = resolver.openOutputStream(uri)
          ?: throw WallpaperException("SAVE_FAILED", "Unable to open gallery output.")
        output.use(writer)
        val done = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
        resolver.update(uri, done, null, null)
        return uri.toString()
      } catch (e: Throwable) {
        try {
          resolver.delete(uri, null, null)
        } catch (_: Exception) {
        }
        if (e is WallpaperException) throw e
        throw WallpaperException("SAVE_FAILED", e.message ?: "Unable to save image.", e)
      }
    }

    // Android 9 and below (minSdk 24).
    if (context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) !=
      PackageManager.PERMISSION_GRANTED
    ) {
      throw WallpaperException(
        "PERMISSION_REQUIRED",
        "Storage permission is needed to save to the gallery on this Android version."
      )
    }
    @Suppress("DEPRECATION")
    val pictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
    val dir = File(pictures, "WallSync")
    if (!dir.exists() && !dir.mkdirs()) {
      throw WallpaperException("SAVE_FAILED", "Unable to create Pictures/WallSync.")
    }
    var file = File(dir, displayName)
    var suffix = 1
    while (file.exists()) {
      val dot = displayName.lastIndexOf('.')
      val base = if (dot > 0) displayName.substring(0, dot) else displayName
      val ext = if (dot > 0) displayName.substring(dot) else ""
      file = File(dir, "$base-$suffix$ext")
      suffix++
    }
    try {
      FileOutputStream(file).use(writer)
    } catch (e: Throwable) {
      file.delete()
      if (e is WallpaperException) throw e
      throw WallpaperException("SAVE_FAILED", e.message ?: "Unable to save image.", e)
    }
    MediaScannerConnection.scanFile(context, arrayOf(file.absolutePath), arrayOf(mimeType), null)
    return Uri.fromFile(file).toString()
  }

  private fun buildDisplayName(title: String, provider: String, extension: String): String {
    fun sanitize(raw: String): String = raw
      .replace(Regex("[^A-Za-z0-9 _-]"), "")
      .trim()
      .replace(Regex("\\s+"), "-")
      .take(48)
      .trim('-')
    val base = listOf(sanitize(title), sanitize(provider))
      .filter { it.isNotEmpty() }
      .joinToString("-")
      .ifEmpty { "wallpaper" }
    return "$base-${System.currentTimeMillis()}.$extension"
  }

  private fun detectMimeType(file: File): String? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, options)
    return options.outMimeType
  }

  private fun extensionForMime(mimeType: String): String = when (mimeType.lowercase()) {
    "image/png" -> "png"
    "image/webp" -> "webp"
    "image/gif" -> "gif"
    else -> "jpg"
  }

  // -------------------------------------------------------------------------
  // Rendering: decode (downsampled) -> frame/crop -> edits
  // -------------------------------------------------------------------------

  private fun renderFramed(
    context: Context,
    imageFile: File,
    screenWidth: Int,
    screenHeight: Int,
    crop: Crop,
    edits: Edits
  ): Bitmap {
    val orientation = readExifOrientation(imageFile)
    val decoded = decodeSampledBitmap(
      file = imageFile,
      reqWidth = (screenWidth * crop.scale).toInt(),
      reqHeight = (screenHeight * crop.scale).toInt(),
      swapAxes = orientation.swapsAxes
    ) ?: throw WallpaperException("DECODE_FAILED", "Failed to decode wallpaper image.")

    var framed: Bitmap? = null
    try {
      framed = createCenterCroppedBitmap(
        source = decoded, targetWidth = screenWidth, targetHeight = screenHeight,
        orientation = orientation, crop = crop
      )
      val edited = renderEdits(framed, edits)
      if (edited !== framed) {
        framed.recycle()
      }
      return edited
    } catch (e: Throwable) {
      if (framed != null && framed !== decoded && !framed.isRecycled) {
        framed.recycle()
      }
      throw e
    } finally {
      if (!decoded.isRecycled && decoded !== framed) {
        decoded.recycle()
      }
    }
  }

  /**
   * Memory-safe edit render at screen size: blur is a downscale/upscale
   * approximation (no RenderScript), contrast+dim a single colour matrix,
   * vignette a radial gradient overlay. Returns [source] itself when there
   * is nothing to do; otherwise a new bitmap the caller owns.
   */
  private fun renderEdits(source: Bitmap, edits: Edits): Bitmap {
    if (edits.isEmpty) return source

    val blurred = if (edits.blur > 0.01f) blurBitmap(source, edits.blur) else source
    val output = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(output)

    // out = (contrast * (in - 127.5) + 127.5) * (1 - dim)
    val scale = edits.contrast * (1f - edits.dim)
    val translate = 127.5f * (1f - edits.contrast) * (1f - edits.dim)
    val matrix = ColorMatrix(
      floatArrayOf(
        scale, 0f, 0f, 0f, translate,
        0f, scale, 0f, 0f, translate,
        0f, 0f, scale, 0f, translate,
        0f, 0f, 0f, 1f, 0f
      )
    )
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
      colorFilter = ColorMatrixColorFilter(matrix)
    }
    canvas.drawBitmap(blurred, 0f, 0f, paint)
    if (blurred !== source) {
      blurred.recycle()
    }

    if (edits.vignette > 0.001f) {
      val radius = max(source.width, source.height) * 0.75f
      val edgeAlpha = (edits.vignette * 255f).toInt().coerceIn(0, 255)
      val gradient = RadialGradient(
        source.width / 2f, source.height / 2f, radius,
        intArrayOf(Color.TRANSPARENT, Color.argb(edgeAlpha, 0, 0, 0)),
        floatArrayOf(0.55f, 1f),
        Shader.TileMode.CLAMP
      )
      val vignettePaint = Paint().apply { shader = gradient }
      canvas.drawRect(0f, 0f, source.width.toFloat(), source.height.toFloat(), vignettePaint)
    }
    return output
  }

  private fun blurBitmap(source: Bitmap, blur: Float): Bitmap {
    var current = source
    val passes = if (blur > 8f) 2 else 1
    repeat(passes) {
      val factor = (1f / (1f + blur * 0.45f)).coerceIn(0.03f, 1f)
      val smallWidth = max(1, (current.width * factor).toInt())
      val smallHeight = max(1, (current.height * factor).toInt())
      val small = Bitmap.createScaledBitmap(current, smallWidth, smallHeight, true)
      val upscaled = Bitmap.createScaledBitmap(small, source.width, source.height, true)
      if (small !== current && small !== upscaled) {
        small.recycle()
      }
      if (current !== source && current !== upscaled) {
        current.recycle()
      }
      current = upscaled
    }
    return current
  }


  // -------------------------------------------------------------------------
  // Phase C: offline vault / share / import file handling
  // -------------------------------------------------------------------------

  data class ManagedFile(
    val path: String,
    val fileUri: String,
    val bytes: Long,
    val width: Int = 0,
    val height: Int = 0
  )
  data class ImportedImage(
    val path: String, val fileUri: String, val bytes: Long,
    val mimeType: String, val width: Int, val height: Int
  )

  private fun vaultDir(context: Context): File =
    File(context.filesDir, "vault").apply { mkdirs() }

  private fun importsDir(context: Context): File =
    File(context.filesDir, "imports").apply { mkdirs() }

  private fun sharedDir(context: Context): File =
    File(context.cacheDir, "shared").apply { mkdirs() }

  // Stable digest of the complete provider-qualified ID: sanitizing
  // alone collides (nature/123, nature:123, nature_123 all map to
  // one name), so the filename is the SHA-256 of the full ID.
  private fun sanitizeVaultId(id: String): String {
    val digest = MessageDigest.getInstance("SHA-256")
      .digest(id.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it) }
  }

  /**
   * Downloads (or copies, for file:// sources such as imported
   * favourites) a wallpaper original into app-private vault storage.
   * Replaces any previous vault copy for the same id.
   */
  fun downloadToVault(context: Context, id: String, sourceUri: String): ManagedFile {
    return withResolvedImageFile(context, sourceUri) { imageFile ->
      val mimeType = detectMimeType(imageFile)
        ?: throw WallpaperException("DECODE_FAILED", "File is not a supported image.")
      val dir = vaultDir(context)
      val base = sanitizeVaultId(id)
      val target = File(dir, "$base.${extensionForMime(mimeType)}")
      // Atomic replacement: write beside the target, verify the
      // copy, then rename over the target only after verification,
      // so a failed/corrupt download never destroys the previous
      // vault copy. There is deliberately no copy-overwrite
      // fallback: copying onto the target truncates the old copy
      // first, so a mid-copy failure would lose both.
      val stamp = System.nanoTime()
      val temp = File(dir, "$base.tmp-$stamp")
      val backup = File(dir, "$base.bak-$stamp")
      try {
        FileInputStream(imageFile).use { input ->
          FileOutputStream(temp).use { output ->
            input.copyTo(output)
            output.fd.sync()
          }
        }
        // Verify BEFORE replacing: a zero/invalid dimension on
        // either axis means the bytes do not decode as an image,
        // whatever the mime sniff said. The old copy stays put.
        val verified = managedFileOf(temp)
        if (verified.bytes <= 0 || verified.width <= 0 || verified.height <= 0) {
          throw WallpaperException(
            "DECODE_FAILED",
            "Downloaded file is not a decodable image."
          )
        }
        if (!temp.renameTo(target)) {
          // Same-directory rename should not fail; if the platform
          // refuses to rename over an existing file, swap via a
          // backup so the old copy can be restored on failure.
          val hadTarget = target.exists()
          if (hadTarget && !target.renameTo(backup)) {
            throw WallpaperException(
              "SAVE_FAILED",
              "Unable to replace the existing vault copy."
            )
          }
          if (!temp.renameTo(target)) {
            if (hadTarget) backup.renameTo(target)
            throw WallpaperException(
              "SAVE_FAILED",
              "Unable to replace the existing vault copy."
            )
          }
          backup.delete()
        }
      } catch (e: Exception) {
        temp.delete()
        // Never delete the backup here: if the swap failed after
        // the old copy was moved aside, the backup IS the old
        // copy and listVaultFiles ignores it until reconciled.
        throw e
      }
      // Remove stale copies of this ID under other extensions
      // (and leftovers from an interrupted earlier replacement),
      // only now that the new copy is verified and in place.
      dir.listFiles { f ->
        f.isFile && f.name.substringBeforeLast('.') == base && f != target
      }?.forEach { it.delete() }
      managedFileOf(target)
    }
  }

  // Bounds-only decode: verified stored dimensions for the vault
  // manifest, without loading the bitmap.
  private fun managedFileOf(file: File): ManagedFile {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, options)
    return ManagedFile(
      file.absolutePath,
      Uri.fromFile(file).toString(),
      file.length(),
      options.outWidth.coerceAtLeast(0),
      options.outHeight.coerceAtLeast(0)
    )
  }

  fun listVaultFiles(context: Context): List<ManagedFile> {
    val dir = File(context.filesDir, "vault")
    if (!dir.isDirectory) return emptyList()
    // Replacement scratch files (.tmp-/.bak-) are not vault
    // copies: an interrupted replacement must not surface as a
    // present file with zero dimensions in JS reconciliation.
    // Real copies that no longer decode stay listed with zero
    // dimensions so JS can plan a re-download.
    return dir.listFiles { f ->
      f.isFile && !f.name.contains(".tmp-") && !f.name.contains(".bak-")
    }
      ?.map { managedFileOf(it) }
      ?: emptyList()
  }

  /** Deletes a file only if it lives inside the named managed directory. */
  fun deleteManagedFile(context: Context, path: String, subdir: String): Boolean {
    val dir = File(context.filesDir, subdir).canonicalFile
    val target = File(path).canonicalFile
    if (target.parentFile != dir) {
      throw WallpaperException("INVALID_URI", "Refusing to delete a file outside $subdir.")
    }
    return !target.exists() || target.delete()
  }

  fun clearVault(context: Context) {
    val dir = File(context.filesDir, "vault")
    dir.listFiles()?.forEach { it.delete() }
  }

  /**
   * Copies the resolved image into cache/shared for FileProvider sharing.
   * Single well-known name, overwritten per share.
   * @return the file and its mime type.
   */
  fun prepareShareFile(context: Context, sourceUri: String): Pair<File, String> {
    return withResolvedImageFile(context, sourceUri) { imageFile ->
      val mimeType = detectMimeType(imageFile)
        ?: throw WallpaperException("DECODE_FAILED", "File is not a supported image.")
      val dir = sharedDir(context)
      dir.listFiles()?.forEach { it.delete() }
      val target = File(dir, "wallsync-share.${extensionForMime(mimeType)}")
      FileInputStream(imageFile).use { input ->
        FileOutputStream(target).use { output -> input.copyTo(output) }
      }
      Pair(target, mimeType)
    }
  }

  /**
   * Copies a shared-in content:// image into app-private imports.
   * Validates mime + size (50 MB cap, same as downloads) and that the
   * bytes actually decode as an image before keeping the file.
   */
  fun importSharedImage(context: Context, uri: Uri): ImportedImage {
    val resolver = context.contentResolver
    val declaredMime = resolver.getType(uri)?.lowercase()
    if (declaredMime != null && !declaredMime.startsWith("image/")) {
      throw WallpaperException("INVALID_URI", "That file is not an image.")
    }
    var declaredSize = -1L
    try {
      resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
          if (idx >= 0 && !cursor.isNull(idx)) declaredSize = cursor.getLong(idx)
        }
      }
    } catch (_: Exception) {
    }
    if (declaredSize > MAX_DOWNLOAD_BYTES) {
      throw WallpaperException("FILE_TOO_LARGE", "That image is too large to import (50 MB max).")
    }
    val temp = File(importsDir(context), "import-${System.currentTimeMillis()}.tmp")
    try {
      val input = resolver.openInputStream(uri)
        ?: throw WallpaperException("FILE_NOT_FOUND", "Unable to open the shared image.")
      input.use { stream ->
        FileOutputStream(temp).use { output ->
          val buffer = ByteArray(16 * 1024)
          var total = 0L
          while (true) {
            val read = stream.read(buffer)
            if (read == -1) break
            total += read
            if (total > MAX_DOWNLOAD_BYTES) {
              throw WallpaperException(
                "FILE_TOO_LARGE", "That image is too large to import (50 MB max)."
              )
            }
            output.write(buffer, 0, read)
          }
        }
      }
      if (temp.length() <= 0L) {
        throw WallpaperException("DECODE_FAILED", "That image appears to be empty.")
      }
      val mimeType = detectMimeType(temp)
        ?: throw WallpaperException("DECODE_FAILED", "That file is not a supported image.")
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(temp.absolutePath, bounds)
      val target = File(
        importsDir(context),
        "import-${System.currentTimeMillis()}.${extensionForMime(mimeType)}"
      )
      if (!temp.renameTo(target)) {
        FileInputStream(temp).use { i -> FileOutputStream(target).use { o -> i.copyTo(o) } }
        temp.delete()
      }
      return ImportedImage(
        target.absolutePath, Uri.fromFile(target).toString(), target.length(),
        mimeType, bounds.outWidth, bounds.outHeight
      )
    } catch (e: Throwable) {
      temp.delete()
      if (e is WallpaperException) throw e
      throw WallpaperException("SAVE_FAILED", e.message ?: "Unable to import that image.", e)
    }
  }

  // -------------------------------------------------------------------------
  // Source resolution / download
  // -------------------------------------------------------------------------

  private fun <T> withResolvedImageFile(context: Context, sourceUri: String, block: (File) -> T): T {
    if (sourceUri.isBlank()) {
      throw WallpaperException("INVALID_URI", "Wallpaper URI cannot be empty.")
    }
    val uri = try {
      Uri.parse(sourceUri.trim())
    } catch (e: Exception) {
      throw WallpaperException("INVALID_URI", "Wallpaper URI is malformed.", e)
    }
    var tempFile: File? = null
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
        "https" -> downloadToTempFile(context, sourceUri.trim()).also { tempFile = it }
        // Cleartext is a dev-only convenience (local backend/mock);
        // release builds must never fetch wallpaper bytes over http.
        "http" -> {
          if (!BuildConfig.DEBUG) {
            throw WallpaperException(
              "INVALID_URI", "Only https wallpaper URLs are supported in release builds."
            )
          }
          downloadToTempFile(context, sourceUri.trim()).also { tempFile = it }
        }
        else -> throw WallpaperException(
          "INVALID_URI", "Only http, https and file URIs are supported."
        )
      }
      return block(imageFile)
    } finally {
      tempFile?.delete()
    }
  }

  private fun downloadToTempFile(context: Context, sourceUri: String): File {
    val targetFile = try {
      File.createTempFile(TEMP_PREFIX, TEMP_SUFFIX, context.cacheDir)
    } catch (e: Exception) {
      throw WallpaperException("DOWNLOAD_FAILED", "Unable to create a temporary file.", e)
    }
    try {
      val connection = openFollowingRedirects(sourceUri)
      try {
        if (connection.contentLengthLong > MAX_DOWNLOAD_BYTES) {
          throw WallpaperException("FILE_TOO_LARGE", "Image exceeds the maximum allowed size.")
        }
        connection.inputStream.use { input ->
          FileOutputStream(targetFile).use { output ->
            val buffer = ByteArray(16 * 1024)
            var total = 0L
            while (true) {
              val read = input.read(buffer)
              if (read == -1) break
              total += read
              if (total > MAX_DOWNLOAD_BYTES) {
                throw WallpaperException(
                  "FILE_TOO_LARGE", "Image exceeds the maximum allowed size."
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
      if (e is WallpaperException || e is OutOfMemoryError) throw e
      throw WallpaperException(
        "DOWNLOAD_FAILED", e.message ?: "Unable to download wallpaper.", e
      )
    }
  }

  private fun openFollowingRedirects(initialUrl: String): HttpURLConnection {
    var current = URL(initialUrl)
    repeat(MAX_REDIRECTS + 1) {
      val protocol = current.protocol.lowercase()
      if (protocol != "http" && protocol != "https") {
        throw WallpaperException("INVALID_URI", "Redirected to an unsupported URL scheme.")
      }
      // No https -> http downgrade via redirect in release either.
      if (protocol == "http" && !BuildConfig.DEBUG) {
        throw WallpaperException(
          "INVALID_URI", "Only https wallpaper URLs are supported in release builds."
        )
      }
      val connection = (current.openConnection() as HttpURLConnection).apply {
        connectTimeout = 15_000
        readTimeout = 25_000
        instanceFollowRedirects = false
        setRequestProperty("User-Agent", "WallSync-Android/1.0")
      }
      connection.connect()
      when (val code = connection.responseCode) {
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

  /** Removes temp files left behind if the process was killed mid-download. */
  fun cleanStaleTempFiles(context: Context) {
    try {
      val cutoff = System.currentTimeMillis() - STALE_TEMP_AGE_MS
      context.cacheDir
        .listFiles { f -> f.isFile && f.name.startsWith(TEMP_PREFIX) }
        ?.filter { it.lastModified() < cutoff }
        ?.forEach { it.delete() }
    } catch (_: Exception) {
    }
  }

  // -------------------------------------------------------------------------
  // Validation / screen / decode helpers (carried over from the original
  // module, behaviour unchanged)
  // -------------------------------------------------------------------------

  private fun resolveTargetFlags(target: String): Int {
    val normalized = target.trim().lowercase()
    if (normalized != "home" && normalized != "lock" && normalized != "both") {
      throw WallpaperException(
        "INVALID_TARGET", "Target must be \"home\", \"lock\" or \"both\"."
      )
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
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
        "NOT_ALLOWED", "Changing the wallpaper is disabled on this device or profile."
      )
    }
  }

  /**
   * Target render size for an applied wallpaper: per-axis
   * max(screen, desiredMinimum), so we never render below the
   * physical display and never below what the launcher asked for.
   * desiredMinimum values <= 0 mean "no preference" and are ignored.
   *
   * Memory cap: a pathological desired size (foldables, OEM bugs)
   * is scaled down proportionally to MAX_RENDER_PIXELS — but never
   * below the screen size on either axis, since undershooting the
   * display is the softness this exists to fix. 16 MP in ARGB_8888
   * is ~64 MB for the framed bitmap; the common desired size
   * (e.g. 2160x2400 on a 1080x2400 phone, ~5.2 MP / ~21 MB) sits
   * well under the cap.
   */
  internal fun resolveRenderSize(
    screenWidth: Int,
    screenHeight: Int,
    desiredWidth: Int,
    desiredHeight: Int
  ): Pair<Int, Int> {
    var width = max(screenWidth, desiredWidth)
    var height = max(screenHeight, desiredHeight)
    val pixels = width.toLong() * height.toLong()
    if (pixels > MAX_RENDER_PIXELS) {
      val scale = kotlin.math.sqrt(MAX_RENDER_PIXELS.toDouble() / pixels.toDouble())
      width = max(screenWidth, (width * scale).toInt())
      height = max(screenHeight, (height * scale).toInt())
    }
    return Pair(width.coerceAtLeast(1), height.coerceAtLeast(1))
  }

  private fun getPhysicalScreenSize(context: Context): Pair<Int, Int> {
    try {
      val windowManager =
        context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
      return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bounds = windowManager.maximumWindowMetrics.bounds
        Pair(bounds.width(), bounds.height())
      } else {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        Pair(metrics.widthPixels, metrics.heightPixels)
      }
    } catch (_: Exception) {
      // Worker/background contexts on some OEMs reject window metrics.
      val metrics = context.resources.displayMetrics
      return Pair(metrics.widthPixels, metrics.heightPixels)
    }
  }

  private class ExifTransform(val rotationDegrees: Float, val flipHorizontal: Boolean) {
    val swapsAxes: Boolean
      get() = rotationDegrees == 90f || rotationDegrees == 270f
  }

  private fun readExifOrientation(file: File): ExifTransform {
    val orientation = try {
      ExifInterface(file.absolutePath).getAttributeInt(
        ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL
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

    val effWidth = if (swapAxes) rawHeight else rawWidth
    val effHeight = if (swapAxes) rawWidth else rawHeight
    val coverScale = max(
      reqWidth.toFloat() / effWidth.toFloat(),
      reqHeight.toFloat() / effHeight.toFloat()
    )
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
    crop: Crop
  ): Bitmap {
    val needsTransform = orientation.rotationDegrees != 0f || orientation.flipHorizontal
    if (!needsTransform && crop.scale == 1f && crop.offsetX == 0f && crop.offsetY == 0f &&
      source.width == targetWidth && source.height == targetHeight
    ) {
      return source
    }
    val effWidth = if (orientation.swapsAxes) source.height else source.width
    val effHeight = if (orientation.swapsAxes) source.width else source.height
    val scale = max(
      targetWidth.toFloat() / effWidth.toFloat(),
      targetHeight.toFloat() / effHeight.toFloat()
    ) * crop.scale

    val output = Bitmap.createBitmap(
      targetWidth.coerceAtLeast(1), targetHeight.coerceAtLeast(1), Bitmap.Config.ARGB_8888
    )
    val matrix = Matrix().apply {
      postTranslate(-source.width / 2f, -source.height / 2f)
      if (orientation.rotationDegrees != 0f) postRotate(orientation.rotationDegrees)
      if (orientation.flipHorizontal) postScale(-1f, 1f)
      postScale(scale, scale)
      postTranslate(
        targetWidth / 2f + crop.offsetX * targetWidth,
        targetHeight / 2f + crop.offsetY * targetHeight
      )
    }
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
    Canvas(output).drawBitmap(source, matrix, paint)
    return output
  }

  private const val TEMP_PREFIX = "wallsync_"
  private const val TEMP_SUFFIX = ".img"
  private const val MAX_DOWNLOAD_BYTES = 50L * 1024L * 1024L // 50 MB
  private const val MAX_REDIRECTS = 5
  private const val STALE_TEMP_AGE_MS = 60L * 60L * 1000L // 1 hour
  private const val MAX_RENDER_PIXELS = 16_000_000L
}
