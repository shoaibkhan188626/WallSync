package com.wallsync.wallpaper

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import android.widget.Toast
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.wallsync.MainActivity
import com.wallsync.R
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

/**
 * Home-screen widget: tap rotates wallpaper now using the stored Phase 7
 * automation payload (source/target), exactly like Rotate Now in Settings,
 * ignoring Wi-Fi/charging constraints. If nothing is configured yet (no
 * payload, or favourites/collection snapshot is empty), tap opens the app
 * so the user can set it up instead of silently failing.
 */
class WallSyncWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    ids.forEach { updateWidget(context, manager, it) }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == ACTION_ROTATE) {
      rotate(context)
      updateAll(context)
    }
  }

  private fun rotate(context: Context) {
    val payload = AutomationStore.readPayload(context)
    if (payload == null || !hasUsableSource(payload)) {
      Toast.makeText(context, R.string.widget_setup_needed, Toast.LENGTH_LONG).show()
      openApp(context)
      return
    }
    val request = OneTimeWorkRequestBuilder<WallpaperRotationWorker>()
      .setConstraints(
        Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
      )
      .addTag("wallsync_rotation")
      .build()
    WorkManager.getInstance(context).enqueueUniqueWork(
      "wallsync_rotation_once", ExistingWorkPolicy.KEEP, request
    )
    Toast.makeText(context, R.string.widget_rotating, Toast.LENGTH_SHORT).show()
  }

  private fun hasUsableSource(payload: JSONObject): Boolean {
    if (payload.optString("sourceType", "favourites") == "category") return true
    val urls = payload.optJSONArray("snapshotUrls") ?: return false
    return urls.length() > 0
  }

  private fun openApp(context: Context) {
    val intent = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    context.startActivity(intent)
  }

  companion object {
    const val ACTION_ROTATE = "com.wallsync.widget.ROTATE"

    fun updateAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(
        ComponentName(context, WallSyncWidgetProvider::class.java)
      )
      ids.forEach { updateWidget(context, manager, it) }
    }

    private fun pendingIntent(context: Context, intent: Intent, code: Int): PendingIntent {
      var flags = PendingIntent.FLAG_UPDATE_CURRENT
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        flags = flags or PendingIntent.FLAG_IMMUTABLE
      }
      return PendingIntent.getBroadcast(context, code, intent, flags)
    }

    private fun updateWidget(context: Context, manager: AppWidgetManager, id: Int) {
      val views = RemoteViews(context.packageName, R.layout.widget_wallsync)
      val payload = AutomationStore.readPayload(context)
      val prefs = context.getSharedPreferences(AutomationStore.PREFS_NAME, Context.MODE_PRIVATE)
      val lastRun = prefs.getLong(AutomationStore.KEY_LAST_RUN_AT, 0L)
      val lastError = prefs.getString(AutomationStore.KEY_LAST_ERROR, null)

      val status = when {
        payload == null -> context.getString(R.string.widget_not_configured)
        lastError != null && lastRun > 0 ->
          context.getString(R.string.widget_last_failed)
        payload.optBoolean("enabled", false) && lastRun > 0 -> {
          val intervalMs = payload.optInt("intervalHours", 24) * 3_600_000L
          val next = DateFormat.getTimeInstance(DateFormat.SHORT)
            .format(Date(lastRun + intervalMs))
          context.getString(
            R.string.widget_status_next,
            sourceLabel(context, payload), targetLabel(context, payload), next
          )
        }
        else -> context.getString(
          R.string.widget_status,
          sourceLabel(context, payload), targetLabel(context, payload)
        )
      }
      views.setTextViewText(R.id.widget_status, status)
      views.setContentDescription(
        R.id.widget_root,
        context.getString(R.string.widget_content_description, status)
      )

      val rotateIntent = Intent(context, WallSyncWidgetProvider::class.java)
        .setAction(ACTION_ROTATE)
      val rotatePending = pendingIntent(context, rotateIntent, id * 2)
      views.setOnClickPendingIntent(R.id.widget_rotate, rotatePending)
      views.setOnClickPendingIntent(R.id.widget_rotate_button, rotatePending)

      val openIntent = Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      var openFlags = PendingIntent.FLAG_UPDATE_CURRENT
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        openFlags = openFlags or PendingIntent.FLAG_IMMUTABLE
      }
      views.setOnClickPendingIntent(
        R.id.widget_open,
        PendingIntent.getActivity(context, id * 2 + 1, openIntent, openFlags)
      )
      manager.updateAppWidget(id, views)
    }

    private fun sourceLabel(context: Context, payload: JSONObject): String =
      when (payload.optString("sourceType", "favourites")) {
        "collection" -> context.getString(R.string.widget_source_collection)
        "category" -> payload.optString("category", "nature")
          .replaceFirstChar { it.uppercase() }
        else -> context.getString(R.string.widget_source_favourites)
      }

    private fun targetLabel(context: Context, payload: JSONObject): String =
      when (payload.optString("target", "both")) {
        "home" -> context.getString(R.string.widget_target_home)
        "lock" -> context.getString(R.string.widget_target_lock)
        else -> context.getString(R.string.widget_target_both)
      }
  }
}
