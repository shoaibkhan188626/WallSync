package com.wallsync.wallpaper

import android.app.WallpaperManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentUris
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Thin React Native bridge over [WallpaperEngine].
 * JS contract (src/services/wallpaperService.js):
 *  applyWallpaper(uri, target, cropScale, cropOffsetX, cropOffsetY,
 *                 editsJson, scrollMode) -> true
 *  saveToGallery(sourceUri, title, provider) -> saved URI string
 *  saveEditedToGallery(uri, title, provider, crop..., edits...) -> URI string
 */
class WallSyncWallpaperModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  // Serialises apply/save so rapid taps can't race each other.
  private val mutex = Mutex()
  private var pendingEditUri: String? = null
  private var pendingEditSinceSec: Long = 0
  private var pendingEditSize: Long = -1

  init {
    scope.launch {
      WallpaperEngine.cleanStaleTempFiles(reactApplicationContext)
      // WS25: restore vault mains from their .backup companions
      // (missing/corrupt main, clean temp) before JS reconciles.
      WallpaperEngine.recoverVaultFiles(reactApplicationContext)
    }
  }

  override fun getName(): String = "WallSyncWallpaper"

  override fun invalidate() {
    super.invalidate()
    scope.cancel()
  }

  @ReactMethod
  fun applyWallpaper(
    sourceUri: String,
    target: String,
    cropScale: Double,
    cropOffsetX: Double,
    cropOffsetY: Double,
    editsJson: String,
    scrollMode: String,
    promise: Promise
  ) {
    runLocked(promise, "APPLY_FAILED") {
      WallpaperEngine.applyWallpaper(
        reactApplicationContext,
        sourceUri,
        target,
        WallpaperEngine.Crop.of(cropScale, cropOffsetX, cropOffsetY),
        WallpaperEngine.Edits.fromJson(editsJson),
        scrollMode
      )
      true
    }
  }

  @ReactMethod
  fun setWallpaperScrollMode(mode: String) {
    WallpaperEngine.setScrollMode(reactApplicationContext, mode)
  }

  @ReactMethod
  fun saveToGallery(sourceUri: String, title: String, provider: String, promise: Promise) {
    runLocked(promise, "SAVE_FAILED") {
      WallpaperEngine.saveToGallery(reactApplicationContext, sourceUri, title, provider)
    }
  }

  @ReactMethod
  fun saveEditedToGallery(
    sourceUri: String,
    title: String,
    provider: String,
    cropScale: Double,
    cropOffsetX: Double,
    cropOffsetY: Double,
    editsJson: String,
    promise: Promise
  ) {
    runLocked(promise, "SAVE_FAILED") {
      WallpaperEngine.saveEditedToGallery(
        reactApplicationContext,
        sourceUri,
        title,
        provider,
        WallpaperEngine.Crop.of(cropScale, cropOffsetX, cropOffsetY),
        WallpaperEngine.Edits.fromJson(editsJson)
      )
    }
  }


  // -------------------------------------------------------------------------
  // Phase C: offline vault
  // -------------------------------------------------------------------------

  @ReactMethod
  fun downloadToVault(id: String, sourceUri: String, promise: Promise) {
    runLocked(promise, "DOWNLOAD_FAILED") {
      val result = WallpaperEngine.downloadToVault(reactApplicationContext, id, sourceUri)
      Arguments.createMap().apply {
        putString("id", id)
        putString("path", result.path)
        putString("fileUri", result.fileUri)
        putDouble("bytes", result.bytes.toDouble())
        putInt("width", result.width)
        putInt("height", result.height)
      }
    }
  }

  @ReactMethod
  fun listVault(promise: Promise) {
    runLocked(promise, "VAULT_FAILED") {
      val array = Arguments.createArray()
      WallpaperEngine.listVaultFiles(reactApplicationContext).forEach { file ->
        array.pushMap(Arguments.createMap().apply {
          putString("path", file.path)
          putString("fileUri", file.fileUri)
          putDouble("bytes", file.bytes.toDouble())
          putInt("width", file.width)
          putInt("height", file.height)
        })
      }
      array
    }
  }

  @ReactMethod
  fun deleteVaultEntry(path: String, promise: Promise) {
    runLocked(promise, "VAULT_FAILED") {
      WallpaperEngine.deleteManagedFile(reactApplicationContext, path, "vault")
    }
  }

  @ReactMethod
  fun clearVault(promise: Promise) {
    runLocked(promise, "VAULT_FAILED") {
      // Structured per-file result (WS37), not a bare true:
      // { deleted: [path], failed: [{path, error}],
      //   deletedCount, failedCount, complete }
      val result = WallpaperEngine.clearVault(reactApplicationContext)
      Arguments.createMap().apply {
        putArray(
          "deleted",
          Arguments.createArray().apply {
            result.deleted.forEach { pushString(it) }
          }
        )
        putArray(
          "failed",
          Arguments.createArray().apply {
            result.failed.forEach { failure ->
              pushMap(Arguments.createMap().apply {
                putString("path", failure.path)
                putString("error", failure.error)
              })
            }
          }
        )
        putInt("deletedCount", result.deleted.size)
        putInt("failedCount", result.failed.size)
        putBoolean("complete", result.complete)
        result.enumerationError?.let { putString("enumerationError", it) }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase C: share-out (image + attribution text via FileProvider)
  // RN 0.80+: ReactContextBaseJavaModule is Kotlin, so the bare
  // `currentActivity` synthetic no longer resolves — go via the context.
  // -------------------------------------------------------------------------

  @ReactMethod
  fun shareWallpaper(sourceUri: String, text: String, title: String, promise: Promise) {
    runLocked(promise, "SHARE_FAILED") {
      val activity = reactApplicationContext.currentActivity
        ?: throw WallpaperException("SHARE_FAILED", "No active screen to share from.")
      val (file, mimeType) =
        WallpaperEngine.prepareShareFile(reactApplicationContext, sourceUri)
      val uri = FileProvider.getUriForFile(
        reactApplicationContext,
        reactApplicationContext.packageName + ".fileprovider",
        file
      )
      val send = Intent(Intent.ACTION_SEND).apply {
        type = mimeType
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_TEXT, text)
        putExtra(Intent.EXTRA_TITLE, title)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(send, title).apply {
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(chooser)
      true
    }
  }

  // System crop-and-set preview: each manufacturer's lock/home
  // differs, so offer the OS flow alongside our own lock preview.
  // Resolves false when no activity handles the intent, so JS can
  // fall back to the in-app preview.
  @ReactMethod
  fun previewInSystem(sourceUri: String, promise: Promise) {
    runLocked(promise, "PREVIEW_FAILED") {
      val activity = reactApplicationContext.currentActivity
        ?: throw WallpaperException("PREVIEW_FAILED", "No active screen.")
      val (file, _) =
        WallpaperEngine.prepareShareFile(reactApplicationContext, sourceUri)
      val uri = FileProvider.getUriForFile(
        reactApplicationContext,
        reactApplicationContext.packageName + ".fileprovider",
        file
      )
      try {
        val intent = WallpaperManager.getInstance(reactApplicationContext)
          .getCropAndSetWallpaperIntent(uri)
          .apply { addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        activity.startActivity(intent)
        true
      } catch (e: ActivityNotFoundException) {
        false
      } catch (e: IllegalArgumentException) {
        false
      }
    }
  }

  // -------------------------------------------------------------------------
  // After returning from the editor: proof first, guess last.
// 1. Our own file changed in place -> that is the edit, proven.
// 2. Else a save-a-copy editor: only accept an image created
//    after editing started, in a Pictures folder. Never grab
//    the newest gallery image blindly (a WhatsApp download
//    during editing is not the edit).
// 3. Else null (cancelled / nothing saved).
@ReactMethod
fun getEditedResult(promise: Promise) {
  runLocked(promise, "EDIT_FAILED") {
    val pending = pendingEditUri ?: return@runLocked null
    val resolver = reactApplicationContext.contentResolver
    var result: String? = null
    // 1. In-place change is proof.
    val uri = Uri.parse(pending)
    var modified = 0L
    try {
      resolver.query(uri, arrayOf(MediaStore.Images.Media.DATE_MODIFIED),
        null, null, null)?.use { c -> if (c.moveToFirst()) modified = c.getLong(0) }
    } catch (e: Exception) { }
    if (modified > pendingEditSinceSec || querySize(uri) != pendingEditSize) {
      result = pending
    }
    // 2. Save-a-copy fallback, tightly scoped.
    if (result == null) {
      try {
        resolver.query(
          MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
          arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DATE_ADDED,
            MediaStore.Images.Media.RELATIVE_PATH
          ),
          MediaStore.Images.Media.DATE_ADDED + " >= ?",
          arrayOf(pendingEditSinceSec.toString()),
          MediaStore.Images.Media.DATE_ADDED + " DESC"
        )?.use { c ->
          while (c.moveToNext()) {
            val id = c.getLong(0)
            val relativePath = c.getString(2) ?: ""
            val candidate = ContentUris.withAppendedId(
              MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id).toString()
            if (candidate != pending &&
                relativePath.startsWith("Pictures")) {
              result = candidate
              break
            }
          }
        }
      } catch (e: Exception) { /* no copy found */ }
    }
    if (result != null) pendingEditUri = null
    result
  }
}
  

  private fun querySize(uri: Uri): Long {
    return try {
      reactApplicationContext.contentResolver.query(
        uri, arrayOf(MediaStore.Images.Media.SIZE), null, null, null
      )?.use { c -> if (c.moveToFirst()) c.getLong(0) else -1L } ?: -1L
    } catch (e: Exception) { -1L }
  }

  // After returning from the editor: the edited file if it changed in
  // place, else the newest gallery image (editors that save a copy),
  // else null (cancelled / nothing saved).
  @ReactMethod
  fun getEditedResult(promise: Promise) {
    runLocked(promise, "EDIT_FAILED") {
      val pending = pendingEditUri ?: return@runLocked null
      val resolver = reactApplicationContext.contentResolver
      var result: String? = null
      // Newest gallery image first: covers save-a-copy editors.
      try {
        resolver.query(
          MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
          arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_MODIFIED),
          null, null, MediaStore.Images.Media.DATE_MODIFIED + " DESC"
        )?.use { c ->
          if (c.moveToFirst()) {
            val id = c.getLong(0); val modified = c.getLong(1)
            val newest = ContentUris.withAppendedId(
              MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id).toString()
            if (newest != pending && modified >= pendingEditSinceSec - 2) {
              result = newest
            }
          }
        }
      } catch (e: Exception) { /* fall through to in-place check */ }
      if (result == null) {
        val uri = Uri.parse(pending)
        var modified = 0L
        try {
          resolver.query(uri, arrayOf(MediaStore.Images.Media.DATE_MODIFIED),
            null, null, null)?.use { c -> if (c.moveToFirst()) modified = c.getLong(0) }
        } catch (e: Exception) { }
        if (modified > pendingEditSinceSec || querySize(uri) != pendingEditSize) {
          result = pending
        }
      }
      if (result != null) pendingEditUri = null
      result
    }
  }

  // Phase C: share-in. MainActivity is singleTask; a SEND intent lands
  // in onNewIntent (warm) or the launch intent (cold). JS polls this on
  // mount and on every app activation; consuming clears the intent so
  // the same share is never imported twice.
  // -------------------------------------------------------------------------

  @ReactMethod
  fun getPendingImport(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    val intent = activity?.intent
    if (activity == null || intent == null ||
      intent.action != Intent.ACTION_SEND ||
      intent.type?.startsWith("image/") != true
    ) {
      promise.resolve(null)
      return
    }
    val streamUri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(Intent.EXTRA_STREAM)
    }
    // Consume before copying so a failure cannot loop on every resume.
    activity.intent = Intent(activity, activity.javaClass)
    if (streamUri == null) {
      promise.resolve(Arguments.createMap().apply {
        putString("error", "That share did not include an image.")
      })
      return
    }
    runLocked(promise, "IMPORT_FAILED") {
      try {
        val imported =
          WallpaperEngine.importSharedImage(reactApplicationContext, streamUri)
        Arguments.createMap().apply {
          putString("path", imported.path)
          putString("fileUri", imported.fileUri)
          putDouble("bytes", imported.bytes.toDouble())
          putString("mimeType", imported.mimeType)
          putInt("width", imported.width)
          putInt("height", imported.height)
        }
      } catch (e: WallpaperException) {
        Arguments.createMap().apply { putString("error", e.message) }
      }
    }
  }

  @ReactMethod
  fun discardImport(path: String, promise: Promise) {
    runLocked(promise, "IMPORT_FAILED") {
      WallpaperEngine.deleteManagedFile(reactApplicationContext, path, "imports")
    }
  }

  /** Quick Settings tile asks JS to open Settings when unconfigured. */
  @ReactMethod
  fun getPendingOpenTarget(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    val target = activity?.intent?.getStringExtra(RotationRequests.EXTRA_OPEN_TARGET)
    if (target != null) {
      activity.intent.removeExtra(RotationRequests.EXTRA_OPEN_TARGET)
    }
    promise.resolve(target)
  }

  private fun runLocked(promise: Promise, fallbackCode: String, block: () -> Any?) {
    scope.launch {
      try {
        val result = mutex.withLock { block() }
        promise.resolve(result)
      } catch (e: CancellationException) {
        throw e
      } catch (e: WallpaperException) {
        promise.reject(e.code, e.message, e)
      } catch (e: OutOfMemoryError) {
        promise.reject("OUT_OF_MEMORY", "Image is too large to process on this device.", e)
      } catch (e: Throwable) {
        promise.reject(fallbackCode, e.message ?: "Wallpaper operation failed.", e)
      }
    }
  }
}
