package com.wallsync.wallpaper

import android.content.Context
import android.content.Intent
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.workDataOf
import androidx.work.WorkManager
import com.wallsync.MainActivity
import org.json.JSONObject

/**
 * Single enqueue path for "rotate now" — used by Settings (via
 * WallSyncAutomationModule), the home-screen widget and the Quick
 * Settings tile, so the three can never drift apart.
 *
 * Phase C offline rule: when the snapshot contains vault file://
 * candidates, no network constraint is attached, so rotation runs in
 * airplane mode; the worker then restricts itself to local candidates
 * while offline. Network is only required when every candidate is
 * remote (or a live category has no local fallback).
 */
internal object RotationRequests {

  const val TAG = "wallsync_rotation"
  const val UNIQUE_ONCE = "wallsync_rotation_once"
  const val EXTRA_OPEN_TARGET = "wallsync_open_target"
  const val OPEN_TARGET_SETTINGS = "settings"

  fun snapshotUrls(payload: JSONObject): List<String> {
    val array = payload.optJSONArray("snapshotUrls") ?: return emptyList()
    val urls = mutableListOf<String>()
    for (i in 0 until array.length()) {
      val url = array.optString(i)
      if (url.isNotBlank() && !urls.contains(url)) urls.add(url)
    }
    return urls
  }

  /** True when a rotation has something to apply without setup. */
  fun hasUsableSource(payload: JSONObject?): Boolean {
    if (payload == null) return false
    if (payload.optString("sourceType", "favourites") == "category") return true
    return snapshotUrls(payload).isNotEmpty()
  }

  fun hasLocalCandidate(payload: JSONObject): Boolean =
    snapshotUrls(payload).any { it.startsWith("file://") }

  /**
   * Enqueues one-time rotation from the stored payload.
   * @return false when nothing is configured (caller guides to setup).
   */
  fun enqueueRotateNow(context: Context): Boolean {
    val payload = AutomationStore.readPayload(context)
    if (!hasUsableSource(payload)) return false
    val builder = OneTimeWorkRequestBuilder<WallpaperRotationWorker>()
      .addTag(TAG)
      // Explicit user tap (Settings/widget/tile): worker must not
      // apply the battery-saver pause to manual rotations.
      .setInputData(workDataOf(WallpaperRotationWorker.KEY_MANUAL to true))
    if (!hasLocalCandidate(payload!!)) {
      builder.setConstraints(
        Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
      )
    }
    WorkManager.getInstance(context).enqueueUniqueWork(
      UNIQUE_ONCE, ExistingWorkPolicy.KEEP, builder.build()
    )
    return true
  }

  /** Network type for the periodic schedule, honouring the vault. */
  fun periodicNetworkType(payload: JSONObject): NetworkType = when {
    payload.optBoolean("wifiOnly", false) -> NetworkType.UNMETERED
    hasLocalCandidate(payload) -> NetworkType.NOT_REQUIRED
    else -> NetworkType.CONNECTED
  }

  fun openAppIntent(context: Context, openTarget: String? = null): Intent =
    Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      if (openTarget != null) putExtra(EXTRA_OPEN_TARGET, openTarget)
    }
}
