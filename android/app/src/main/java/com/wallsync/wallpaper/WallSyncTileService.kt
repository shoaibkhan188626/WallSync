package com.wallsync.wallpaper

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.widget.Toast
import com.wallsync.R

/**
 * Quick Settings tile (Phase C): tap rotates the wallpaper now through
 * the same enqueue path as the widget / Rotate Now
 * ([RotationRequests.enqueueRotateNow]). When rotation is not
 * configured yet, tap opens the app at Settings instead of failing
 * silently. Tile state/label reflect configured vs not-configured.
 */
class WallSyncTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    updateTile()
  }

  override fun onTileAdded() {
    super.onTileAdded()
    updateTile()
  }

  override fun onClick() {
    super.onClick()
    val configured = RotationRequests.hasUsableSource(
      AutomationStore.readPayload(applicationContext)
    )
    if (!configured) {
      openApp(RotationRequests.OPEN_TARGET_SETTINGS)
      return
    }
    if (RotationRequests.enqueueRotateNow(applicationContext)) {
      Toast.makeText(this, R.string.widget_rotating, Toast.LENGTH_SHORT).show()
    }
    updateTile()
  }

  private fun updateTile() {
    val tile = qsTile ?: return
    val payload = AutomationStore.readPayload(applicationContext)
    val configured = RotationRequests.hasUsableSource(payload)
    tile.label = getString(R.string.tile_label)
    tile.icon = Icon.createWithResource(this, R.drawable.ic_tile_rotate)
    tile.state = if (configured) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    tile.contentDescription = getString(
      if (configured) R.string.tile_description else R.string.tile_description_setup
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      tile.subtitle = getString(
        if (configured) R.string.tile_subtitle else R.string.tile_subtitle_setup
      )
    }
    tile.updateTile()
  }

  private fun openApp(openTarget: String) {
    val intent = RotationRequests.openAppIntent(applicationContext, openTarget)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      // API 34+: the Intent overload of startActivityAndCollapse is
      // removed; a PendingIntent is required.
      var flags = PendingIntent.FLAG_UPDATE_CURRENT
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        flags = flags or PendingIntent.FLAG_IMMUTABLE
      }
      val pending = PendingIntent.getActivity(this, 0, intent, flags)
      startActivityAndCollapse(pending)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }
}
