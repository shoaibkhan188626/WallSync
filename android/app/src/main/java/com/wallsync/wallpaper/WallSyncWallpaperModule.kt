package com.wallsync.wallpaper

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
 *                 dim, vignette, contrast, blur) -> true
 *  saveToGallery(sourceUri, title, provider) -> saved URI string
 *  saveEditedToGallery(uri, title, provider, crop..., edits...) -> URI string
 */
class WallSyncWallpaperModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  // Serialises apply/save so rapid taps can't race each other.
  private val mutex = Mutex()

  init {
    scope.launch { WallpaperEngine.cleanStaleTempFiles(reactApplicationContext) }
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
    dim: Double,
    vignette: Double,
    contrast: Double,
    blur: Double,
    promise: Promise
  ) {
    runLocked(promise, "APPLY_FAILED") {
      WallpaperEngine.applyWallpaper(
        reactApplicationContext,
        sourceUri,
        target,
        WallpaperEngine.Crop.of(cropScale, cropOffsetX, cropOffsetY),
        WallpaperEngine.Edits.of(dim, vignette, contrast, blur)
      )
      true
    }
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
    dim: Double,
    vignette: Double,
    contrast: Double,
    blur: Double,
    promise: Promise
  ) {
    runLocked(promise, "SAVE_FAILED") {
      WallpaperEngine.saveEditedToGallery(
        reactApplicationContext,
        sourceUri,
        title,
        provider,
        WallpaperEngine.Crop.of(cropScale, cropOffsetX, cropOffsetY),
        WallpaperEngine.Edits.of(dim, vignette, contrast, blur)
      )
    }
  }

  private fun runLocked(promise: Promise, fallbackCode: String, block: () -> Any) {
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
