package com.wallsync.wallpaper

import android.content.Context
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.Operation
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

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
        // Phase C: vault file:// candidates make the schedule
        // network-free unless the user explicitly asked for Wi-Fi only.
        .setRequiredNetworkType(RotationRequests.periodicNetworkType(payload))
        .setRequiresCharging(payload.optBoolean("chargingOnly", false))
        .build()
      val request = PeriodicWorkRequestBuilder<WallpaperRotationWorker>(
        intervalHours.toLong(), TimeUnit.HOURS
      )
        .setConstraints(constraints)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.MINUTES)
        .addTag(TAG)
        .build()
      val operation = WorkManager.getInstance(reactApplicationContext)
        .enqueueUniquePeriodicWork(
          UNIQUE_PERIODIC, ExistingPeriodicWorkPolicy.UPDATE, request
        )
      // WS88: resolve only once WorkManager confirms the enqueue
      // reached a terminal state. Resolving immediately let JS
      // record a confirmed install (and clear its pending
      // cancellation marker) for work that could still fail.
      settleWithOperation(operation, promise, "Unable to schedule rotation.")
    } catch (e: Throwable) {
      promise.reject("AUTOMATION_FAILED", e.message ?: "Unable to schedule rotation.", e)
    }
  }

  @ReactMethod
  fun cancel(promise: Promise) {
    try {
      val operation = WorkManager.getInstance(reactApplicationContext)
        .cancelUniqueWork(UNIQUE_PERIODIC)
      // WS88: JS treats a resolved cancel as confirmed suspension
      // and stops retrying, so it must wait for WorkManager's
      // terminal state; a failed cancellation rejects instead.
      settleWithOperation(operation, promise, "Unable to cancel rotation.")
    } catch (e: Throwable) {
      promise.reject("AUTOMATION_FAILED", e.message ?: "Unable to cancel rotation.", e)
    }
  }

  @ReactMethod
  fun rotateNow(payloadJson: String, promise: Promise) {
    try {
      JSONObject(payloadJson) // validate before storing
      AutomationStore.storePayload(reactApplicationContext, payloadJson)
      // Explicit user action: ignore periodic Wi-Fi/charging
      // constraints; shared enqueue path with widget + QS tile.
      if (!RotationRequests.enqueueRotateNow(reactApplicationContext)) {
        promise.reject("AUTOMATION_FAILED", "No wallpapers available for rotation.")
        return
      }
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
        putString("lastTitle", prefs.getString(AutomationStore.KEY_LAST_TITLE, null))
        putString(
          "lastWallpaperId",
          prefs.getString(AutomationStore.KEY_LAST_WALLPAPER_ID, null)
        )
        putString(
          "lastProvider",
          prefs.getString(AutomationStore.KEY_LAST_PROVIDER, null)
        )
        putString(
          "lastPreviewUrl",
          prefs.getString(AutomationStore.KEY_LAST_PREVIEW_URL, null)
        )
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

  private fun settleWithOperation(
    operation: Operation,
    promise: Promise,
    failureMessage: String
  ) {
    WorkManagerOperationPromise.settle(
      operation,
      promise,
      failureMessage,
      ContextCompat.getMainExecutor(reactApplicationContext)
    )
  }

  private companion object {
    const val TAG = RotationRequests.TAG
    const val UNIQUE_PERIODIC = "wallsync_rotation_periodic"
  }
}

/**
 * Isolated WorkManager -> React Native promise settlement (WS88).
 *
 * The promise settles exactly once, and only after [Operation]
 * reaches a terminal state: SUCCESS resolves, FAILURE (or a
 * listener error) rejects so JS keeps the cancellation/install
 * unconfirmed and retry-eligible. The outcome is computed before
 * the single resolve/reject attempt, so a throwing settlement
 * can never fall through into a second, opposite settlement.
 */
internal object WorkManagerOperationPromise {

  fun settle(
    operation: Operation,
    promise: Promise,
    failureMessage: String,
    executor: Executor
  ) {
    val settled = AtomicBoolean(false)
    operation.result.addListener(
      {
        if (!settled.compareAndSet(false, true)) return@addListener
        val failure: Throwable? = try {
          when (operation.result.get()) {
            // State.SUCCESS is a nested class, not an enum
            // constant, so this branch needs an `is` type check
            // to compile.
            is Operation.State.SUCCESS -> null
            else -> RuntimeException(failureMessage)
          }
        } catch (e: Throwable) {
          // ExecutionException wraps the WorkManager failure.
          e.cause ?: e
        }
        try {
          if (failure == null) {
            promise.resolve(true)
          } else {
            promise.reject(
              "AUTOMATION_FAILED",
              failure.message ?: failureMessage,
              failure
            )
          }
        } catch (ignored: Throwable) {
          // The one settlement attempt already happened; never
          // retry with the opposite outcome.
        }
      },
      executor
    )
  }
}
