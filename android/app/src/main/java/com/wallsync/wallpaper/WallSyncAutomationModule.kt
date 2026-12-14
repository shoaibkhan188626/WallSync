package com.wallsync.wallpaper

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Phase 7 bridge: schedule/cancel/rotateNow/getStatus for
 * [WallpaperRotationWorker]. Payload JSON is built and validated in JS
 * (src/services/automationService.js); native only stores it and enqueues
 * WorkManager work with the requested constraints.
 */
class WallSyncAutomationModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "WallSyncAutomation"

  @ReactMethod
  fun schedule(payloadJson: String, promise: Promise) {
    try {
      val payload = JSONObject(payloadJson)
      AutomationStore.storePayload(reactApplicationContext, payloadJson)
      val intervalHours = payload.optInt("intervalHours", 24)
        .let { if (it in intArrayOf(1, 6, 12, 24)) it else 24 }
      val constraints = Constraints.Builder()
        .setRequiredNetworkType(
          if (payload.optBoolean("wifiOnly", false)) {
            NetworkType.UNMETERED
          } else {
            NetworkType.CONNECTED
          }
        )
        .setRequiresCharging(payload.optBoolean("chargingOnly", false))
        .build()
      val request = PeriodicWorkRequestBuilder<WallpaperRotationWorker>(
        intervalHours.toLong(), TimeUnit.HOURS
      )
        .setConstraints(constraints)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.MINUTES)
        .addTag(TAG)
        .build()
      WorkManager.getInstance(reactApplicationContext).enqueueUniquePeriodicWork(
        UNIQUE_PERIODIC, ExistingPeriodicWorkPolicy.UPDATE, request
      )
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("AUTOMATION_FAILED", e.message ?: "Unable to schedule rotation.", e)
    }
  }

  @ReactMethod
  fun cancel(promise: Promise) {
    try {
      WorkManager.getInstance(reactApplicationContext).cancelUniqueWork(UNIQUE_PERIODIC)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("AUTOMATION_FAILED", e.message ?: "Unable to cancel rotation.", e)
    }
  }

  @ReactMethod
  fun rotateNow(payloadJson: String, promise: Promise) {
    try {
      JSONObject(payloadJson) // validate before storing
      AutomationStore.storePayload(reactApplicationContext, payloadJson)
      // Rotate Now is an explicit user action: require connectivity only,
      // ignoring the periodic Wi-Fi/charging constraints.
      val request = OneTimeWorkRequestBuilder<WallpaperRotationWorker>()
        .setConstraints(
          Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        )
        .addTag(TAG)
        .build()
      WorkManager.getInstance(reactApplicationContext).enqueueUniqueWork(
        UNIQUE_ONCE, ExistingWorkPolicy.REPLACE, request
      )
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("AUTOMATION_FAILED", e.message ?: "Unable to rotate now.", e)
    }
  }

  @ReactMethod
  fun getStatus(promise: Promise) {
    try {
      val prefs = reactApplicationContext.getSharedPreferences(
        AutomationStore.PREFS_NAME, Context.MODE_PRIVATE
      )
      val map = Arguments.createMap().apply {
        putBoolean("hasPayload", prefs.contains(AutomationStore.KEY_PAYLOAD))
        putDouble(
          "lastRunAt",
          prefs.getLong(AutomationStore.KEY_LAST_RUN_AT, 0L).toDouble()
        )
        putString("lastUrl", prefs.getString(AutomationStore.KEY_LAST_URL, null))
        putString("lastError", prefs.getString(AutomationStore.KEY_LAST_ERROR, null))
        // Target of the stored payload, so JS history sync can record
        // which screens the last rotation applied to.
        putString(
          "target",
          AutomationStore.readPayload(reactApplicationContext)
            ?.optString("target", "both")
        )
      }
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("AUTOMATION_FAILED", e.message ?: "Unable to read rotation status.", e)
    }
  }

  private companion object {
    const val TAG = "wallsync_rotation"
    const val UNIQUE_PERIODIC = "wallsync_rotation_periodic"
    const val UNIQUE_ONCE = "wallsync_rotation_once"
  }
}
