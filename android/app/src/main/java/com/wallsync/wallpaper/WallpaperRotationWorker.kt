package com.wallsync.wallpaper

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.widget.Toast
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.wallsync.R
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Calendar

/**
 * Phase 7 auto-rotation. WorkManager persists the schedule across process
 * death and reboot, so no RECEIVE_BOOT_COMPLETED permission is needed.
 *
 * Config arrives as a JSON payload built in JS (automationService.js) and
 * stored in SharedPreferences by WallSyncAutomationModule, so this worker
 * runs with the JS runtime dead. For a live category it fetches the backend
 * discover endpoint using the apiBaseUrl from that payload (JS config is the
 * single source of truth — nothing is hardcoded here); on any failure it
 * falls back to the offline snapshot URLs in the payload.
 *
 * Phase D: time-aware rotation prefers dark candidates during the
 * configured night window (live fetch asks the backend for tone=dark;
 * local candidates use per-item luminance from the payload), and
 * scheduled runs can pause while battery saver is on. Manual rotates
 * (KEY_MANUAL input data, set by RotationRequests) always run.
 *
 * Outcome toasts: manual triggers (widget tap, QS tile, in-app
 * Rotate Now — all enqueue through RotationRequests with
 * KEY_MANUAL) toast success and failure, since the user just asked
 * and is watching for the change. Scheduled runs toast failure
 * only; a success toast every interval would be spam. Retries and
 * the battery-saver pause toast nothing (not a final outcome).
 * Text toasts posted from the background can be delayed or
 * suppressed by some Android versions/OEM skins, so the widget
 * status line remains the durable record.
 */
internal object AutomationStore {
  const val PREFS_NAME = "wallsync_automation"
  const val KEY_PAYLOAD = "payload_json"
  const val KEY_LAST_INDEX = "last_index"
  const val KEY_LAST_URL = "last_url"
  const val KEY_LAST_RUN_AT = "last_run_at"
  const val KEY_LAST_ERROR = "last_error"
  const val KEY_SHUFFLE_BAG = "shuffle_bag_json"

  fun storePayload(context: Context, payloadJson: String) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit().putString(KEY_PAYLOAD, payloadJson).apply()
  }

  fun readPayload(context: Context): JSONObject? {
    val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_PAYLOAD, null) ?: return null
    return try {
      JSONObject(raw)
    } catch (_: Exception) {
      null
    }
  }

  fun recordResult(
    context: Context,
    index: Int,
    url: String?,
    error: String?,
    bagJson: String? = null
  ) {
    val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putInt(KEY_LAST_INDEX, index)
      .putString(KEY_LAST_URL, url)
      .putLong(KEY_LAST_RUN_AT, System.currentTimeMillis())
      .putString(KEY_LAST_ERROR, error)
    // Shuffle bag is only advanced on a successful apply (bagJson is
    // passed only then), so a failed download does not consume a turn.
    if (bagJson != null) {
      editor.putString(KEY_SHUFFLE_BAG, bagJson)
    }
    editor.apply()
    WallSyncWidgetProvider.updateAll(context)
  }
}

class WallpaperRotationWorker(
  appContext: Context,
  params: WorkerParameters
) : Worker(appContext, params) {

  private data class Candidate(
    val url: String,
    val luminance: Double?,
    val provider: String? = null
  )

  override fun doWork(): Result {
    // Read before the payload check so even a missing-payload manual
    // tap gets its failure toast.
    val manual = inputData.getBoolean(KEY_MANUAL, false)
    val payload = AutomationStore.readPayload(applicationContext)
      ?: run {
        toastOutcome(manual, success = false)
        return Result.failure()
      }

    val target = payload.optString("target", "both")
    val sourceType = payload.optString("sourceType", "favourites")
    val snapshotItems = jsonArrayToCandidates(payload.optJSONArray("snapshotItems"))
      .ifEmpty {
        jsonArrayToUrls(payload.optJSONArray("snapshotUrls"))
          .map { Candidate(it, null) }
      }

    val prefs = applicationContext.getSharedPreferences(
      AutomationStore.PREFS_NAME, Context.MODE_PRIVATE
    )
    val lastIndex = prefs.getInt(AutomationStore.KEY_LAST_INDEX, -1)
    val lastUrl = prefs.getString(AutomationStore.KEY_LAST_URL, null)

    // Phase D battery-saver pause: scheduled runs only. Manual
    // Rotate Now / widget / tile taps always run.
    if (!manual && payload.optBoolean("pauseOnBatterySaver", false) &&
      isBatterySaverOn(applicationContext)
    ) {
      AutomationStore.recordResult(
        applicationContext, lastIndex, lastUrl,
        "Paused: battery saver is on."
      )
      // Periodic work has exponential backoff (30m base); cap retries
      // so a long battery-saver stretch waits for the next period
      // instead of spinning.
      return if (runAttemptCount < MAX_RETRIES) Result.retry() else Result.failure()
    }

    val night = payload.optBoolean("timeAware", false) &&
      RotationPicker.isNightHour(
        Calendar.getInstance().get(Calendar.HOUR_OF_DAY),
        payload.optInt("nightStartHour", 22),
        payload.optInt("nightEndHour", 6)
      )

    val online = isOnline(applicationContext)
    val unfilteredItems = when {
      // Phase C: offline (e.g. airplane mode) rotation uses vault
      // file:// candidates only — remote URLs would just fail.
      !online -> snapshotItems.filter { it.url.startsWith("file://") }
      sourceType == "category" ->
        fetchLiveCategoryItems(payload, night).ifEmpty { snapshotItems }
      else -> snapshotItems
    }
    // Provider filter re-checked natively against each candidate's
    // captured provider, so a stored snapshot can never rotate a
    // different provider's wallpaper than the one selected. Old
    // payloads have no provider field (normalized to "all", no
    // filtering) and their snapshot items have no provider either —
    // the two absences only ever occur together. A specific provider
    // with no matching candidates fails honestly below instead of
    // silently rotating something else.
    val provider = RotationPicker.payloadProvider(payload)
    val candidateItems = if (provider == "all") {
      unfilteredItems
    } else {
      unfilteredItems.filter { it.provider == provider }
    }
    val candidates = candidateItems.map { it.url }

    if (candidates.isEmpty()) {
      AutomationStore.recordResult(
        applicationContext, -1, null,
        "No wallpapers available for rotation source \"$sourceType\"."
      )
      toastOutcome(manual, success = false)
      return Result.failure()
    }

    // Phase A modes; missing mode (older payload) = sequential, as before.
    val pick = RotationPicker.pick(
      mode = payload.optString("mode", "sequential"),
      candidates = candidates,
      lastIndex = lastIndex,
      lastUrl = lastUrl,
      bagJson = prefs.getString(AutomationStore.KEY_SHUFFLE_BAG, null),
      signature = RotationPicker.sourceSignature(payload),
      preferDark = night,
      luminanceByUrl = candidateItems.associate { it.url to it.luminance }
    ) ?: run {
      toastOutcome(manual, success = false)
      return Result.failure()
    }
    val index = pick.index
    val url = pick.url

    return try {
      WallpaperEngine.applyWallpaper(
        applicationContext, url, target,
        WallpaperEngine.Crop(), WallpaperEngine.Edits()
      )
      AutomationStore.recordResult(applicationContext, index, url, null, pick.bagJson)
      toastOutcome(manual, success = true)
      Result.success()
    } catch (e: WallpaperException) {
      AutomationStore.recordResult(
        applicationContext, lastIndex, lastUrl, "${e.code}: ${e.message}"
      )
      // Transient download problems are worth a WorkManager retry with
      // backoff; everything else waits for the next scheduled run.
      if (e.code == "DOWNLOAD_FAILED" && runAttemptCount < MAX_RETRIES) {
        // Not final yet — no toast until retries are exhausted.
        Result.retry()
      } else {
        toastOutcome(manual, success = false)
        Result.failure()
      }
    } catch (e: Throwable) {
      AutomationStore.recordResult(
        applicationContext, lastIndex, lastUrl, e.message ?: "Rotation failed."
      )
      toastOutcome(manual, success = false)
      Result.failure()
    }
  }

  /**
   * Success/failure toast for a finished rotation. Manual triggers
   * always toast; scheduled runs toast failure only (success stays
   * silent to avoid interval spam). No title is included: rotation
   * candidates carry only a URL, so there is no honest title to
   * show. Posted on the main looper — doWork runs on a background
   * thread and Toast requires a Looper thread.
   */
  private fun toastOutcome(manual: Boolean, success: Boolean) {
    if (!manual && success) return
    val messageRes =
      if (success) R.string.rotation_success else R.string.rotation_failed
    Handler(Looper.getMainLooper()).post {
      Toast.makeText(applicationContext, messageRes, Toast.LENGTH_SHORT).show()
    }
  }

  private fun isBatterySaverOn(context: Context): Boolean {
    return try {
      val manager =
        context.getSystemService(Context.POWER_SERVICE) as PowerManager
      manager.isPowerSaveMode
    } catch (_: Exception) {
      false
    }
  }

  private fun jsonArrayToCandidates(array: JSONArray?): List<Candidate> {
    if (array == null) return emptyList()
    val items = mutableListOf<Candidate>()
    for (i in 0 until array.length()) {
      val obj = array.optJSONObject(i) ?: continue
      val url = obj.optString("url")
      if ((url.startsWith("http://") || url.startsWith("https://") ||
          url.startsWith("file://")) && items.none { it.url == url }
      ) {
        val luminance = if (obj.has("luminance") && !obj.isNull("luminance")) {
          obj.optDouble("luminance").takeIf { it.isFinite() }
        } else {
          null
        }
        val itemProvider = obj.optString("provider").trim().lowercase()
          .ifBlank { null }
        items.add(Candidate(url, luminance, itemProvider))
      }
    }
    return items
  }

  private fun isOnline(context: Context): Boolean {
    return try {
      val manager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      val network = manager.activeNetwork ?: return false
      val capabilities = manager.getNetworkCapabilities(network) ?: return false
      capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    } catch (_: Exception) {
      // Unknown connectivity: behave as before and let downloads decide.
      true
    }
  }

  private fun jsonArrayToUrls(array: JSONArray?): List<String> {
    if (array == null) return emptyList()
    val urls = mutableListOf<String>()
    for (i in 0 until array.length()) {
      val url = array.optString(i)
      if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("file://")) {
        if (!urls.contains(url)) urls.add(url)
      }
    }
    return urls
  }

  /** Best-effort live fetch; empty list means "use the offline snapshot". */
  private fun fetchLiveCategoryItems(payload: JSONObject, night: Boolean): List<Candidate> {
    val apiBaseUrl = payload.optString("apiBaseUrl", "").trimEnd('/')
    if (!apiBaseUrl.startsWith("http") ||
      apiBaseUrl.contains("YOUR-WALLSYNC-API") ||
      apiBaseUrl.contains("example.com")
    ) {
      return emptyList()
    }
    val category = URLEncoder.encode(payload.optString("category", "nature"), "UTF-8")
    // Provider selector: normalized against the allowlist (missing
    // in old payloads = "all", the previous hardcoded value).
    val provider = RotationPicker.payloadProvider(payload)
    var connection: HttpURLConnection? = null
    return try {
      // Phase D: at night ask the backend for dark wallpapers
      // (tone contract from Phase B); daytime fetch is unchanged.
      val tone = if (night) "&tone=dark" else ""
      val url = URL(
        "$apiBaseUrl/v1/discover?category=$category&provider=$provider&page=1&pageSize=20$tone"
      )
      connection = (url.openConnection() as HttpURLConnection).apply {
        connectTimeout = 10_000
        readTimeout = 15_000
        setRequestProperty("Accept", "application/json")
        setRequestProperty("User-Agent", "WallSync-Android/1.0")
      }
      if (connection.responseCode !in 200..299) return emptyList()
      val body = connection.inputStream.use { input ->
        val buffer = ByteArray(16 * 1024)
        val out = StringBuilder()
        var total = 0
        while (true) {
          val read = input.read(buffer)
          if (read == -1) break
          total += read
          if (total > MAX_RESPONSE_BYTES) return emptyList()
          out.append(String(buffer, 0, read, Charsets.UTF_8))
        }
        out.toString()
      }
      val data = JSONObject(body).optJSONArray("data") ?: return emptyList()
      val items = mutableListOf<Candidate>()
      for (i in 0 until data.length()) {
        val item = data.optJSONObject(i) ?: continue
        val source = item.optJSONObject("source") ?: continue
        val imageUrl = source.optString("originalUrl")
          .ifBlank { source.optString("previewUrl") }
        if ((imageUrl.startsWith("http://") || imageUrl.startsWith("https://")) &&
          items.none { it.url == imageUrl }
        ) {
          val dominantColor = item.optJSONObject("metadata")
            ?.optString("dominantColor")?.ifBlank { null }
          val itemProvider = source.optString("provider").trim().lowercase()
            .ifBlank { null }
          items.add(
            Candidate(
              imageUrl,
              RotationPicker.luminanceFromHex(dominantColor),
              itemProvider
            )
          )
        }
      }
      items
    } catch (_: Exception) {
      emptyList()
    } finally {
      connection?.disconnect()
    }
  }

  companion object {
    const val KEY_MANUAL = "manual"
    private const val MAX_RETRIES = 2
    private const val MAX_RESPONSE_BYTES = 1024 * 1024
  }
}
