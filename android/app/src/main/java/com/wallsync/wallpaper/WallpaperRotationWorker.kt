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
  const val KEY_LAST_TITLE = "last_title"
  const val KEY_LAST_WALLPAPER_ID = "last_wallpaper_id"
  const val KEY_LAST_PROVIDER = "last_provider"
  const val KEY_LAST_PREVIEW_URL = "last_preview_url"
  const val KEY_SHUFFLE_BAG = "shuffle_bag_json"
  const val KEY_FAILURES = "candidate_failures_json"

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
    bagJson: String? = null,
    title: String? = null,
    wallpaperId: String? = null,
    provider: String? = null,
    previewUrl: String? = null
  ) {
    val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putInt(KEY_LAST_INDEX, index)
      .putString(KEY_LAST_URL, url)
      .putLong(KEY_LAST_RUN_AT, System.currentTimeMillis())
      .putString(KEY_LAST_ERROR, error)
    // Identity of the applied wallpaper for JS history/undo. Only
    // overwritten on success (title passed then); failures keep the
    // last successful identity alongside lastUrl.
    if (error == null) {
      editor
        .putString(KEY_LAST_TITLE, title)
        .putString(KEY_LAST_WALLPAPER_ID, wallpaperId)
        .putString(KEY_LAST_PROVIDER, provider)
        .putString(KEY_LAST_PREVIEW_URL, previewUrl)
    }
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
    val provider: String? = null,
    val wallpaperId: String? = null,
    val title: String? = null,
    val previewUrl: String? = null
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

    // Failure cooldown: candidates that failed repeatedly are
    // skipped for a window so one broken wallpaper cannot stall
    // rotation; if every candidate is cooling down, all are used.
    val nowMs = System.currentTimeMillis()
    val failures = readFailures(prefs, nowMs)
    val cooling = failures.filterValues {
      it.second >= FAILURE_COOLDOWN_COUNT &&
        nowMs - it.first < FAILURE_COOLDOWN_MS
    }.keys
    val eligibleItems = candidateItems.filter { it.url !in cooling }
      .ifEmpty { candidateItems }
    val eligible = eligibleItems.map { it.url }

    // Try another candidate within this execution on failure
    // (bounded attempts), instead of preserving the cursor on the
    // broken item and re-selecting it forever.
    val attempted = mutableSetOf<String>()
    var cursorIndex = lastIndex
    var cursorUrl = lastUrl
    var lastError: Throwable? = null
    var lastErrorCode: String? = null
    val maxAttempts = minOf(MAX_CANDIDATE_ATTEMPTS, eligible.size)
    repeat(maxAttempts) {
      val remaining = eligible.filter { it !in attempted }
      if (remaining.isEmpty()) return@repeat
      val pick = RotationPicker.pick(
        mode = payload.optString("mode", "sequential"),
        candidates = remaining,
        // Picker indexes into `remaining`, so translate the cursor.
        lastIndex = remaining.indexOf(cursorUrl).takeIf { it >= 0 }
          ?: cursorIndex.coerceAtMost(remaining.size - 1),
        lastUrl = cursorUrl,
        bagJson = prefs.getString(AutomationStore.KEY_SHUFFLE_BAG, null),
        signature = RotationPicker.sourceSignature(payload),
        preferDark = night,
        luminanceByUrl = eligibleItems.associate { it.url to it.luminance }
      ) ?: return@repeat
      attempted.add(pick.url)
      try {
        WallpaperEngine.applyWallpaper(
          applicationContext, pick.url, target,
          WallpaperEngine.Crop(), WallpaperEngine.Edits()
        )
        clearFailure(prefs, failures, pick.url, nowMs)
        val applied = candidateItems.firstOrNull { it.url == pick.url }
        AutomationStore.recordResult(
          applicationContext, candidates.indexOf(pick.url), pick.url,
          null, pick.bagJson,
          title = applied?.title,
          wallpaperId = applied?.wallpaperId,
          provider = applied?.provider,
          previewUrl = applied?.previewUrl
        )
        toastOutcome(manual, success = true)
        return Result.success()
      } catch (e: Throwable) {
        lastError = e
        lastErrorCode = (e as? WallpaperException)?.code
        recordFailure(prefs, failures, pick.url, nowMs)
        // Advance the selection cursor past the broken candidate;
        // lastUrl (last successfully applied) is preserved in the
        // failure record below.
        cursorIndex = candidates.indexOf(pick.url)
        cursorUrl = pick.url
      }
    }
    AutomationStore.recordResult(
      applicationContext, lastIndex, lastUrl,
      if (lastErrorCode != null) "$lastErrorCode: ${lastError?.message}"
      else lastError?.message ?: "Rotation failed."
    )
    if (lastErrorCode == "DOWNLOAD_FAILED" && runAttemptCount < MAX_RETRIES) {
      return Result.retry()
    }
    toastOutcome(manual, success = false)
    return Result.failure()
  }

  /**
   * Failure records are capped so the SharedPreferences blob can
   * never grow without bound as candidates churn: entries older
   * than 7 days are dropped (the cooldown window is 6 hours, so
   * anything older carries no signal), at most the 200 newest
   * records are kept, and malformed entries (non-positive
   * timestamp/count, or a timestamp implausibly far in the
   * future after a clock change) are discarded. Applied on read
   * and on every write, so a store written by an older build is
   * trimmed on the next rotation run.
   */
  private fun pruneFailures(
    failures: Map<String, Pair<Long, Int>>,
    nowMs: Long
  ): MutableMap<String, Pair<Long, Int>> {
    val cutoff = nowMs - FAILURE_RETENTION_MS
    val kept = failures.entries
      .filter { (_, value) ->
        value.first > cutoff &&
          value.first <= nowMs + FAILURE_COOLDOWN_MS &&
          value.second > 0
      }
      .sortedWith(
        compareByDescending<Map.Entry<String, Pair<Long, Int>>> { it.value.first }
          .thenByDescending { it.value.second }
      )
      .take(MAX_FAILURE_RECORDS)
    val out = mutableMapOf<String, Pair<Long, Int>>()
    for ((url, value) in kept) {
      out[url] = value
    }
    return out
  }

  private fun readFailures(
    prefs: android.content.SharedPreferences,
    nowMs: Long
  ): MutableMap<String, Pair<Long, Int>> {
    val out = mutableMapOf<String, Pair<Long, Int>>()
    try {
      val raw = prefs.getString(AutomationStore.KEY_FAILURES, null) ?: return out
      val obj = JSONObject(raw)
      for (key in obj.keys()) {
        val entry = obj.optJSONObject(key) ?: continue
        out[key] = entry.optLong("at") to entry.optInt("count")
      }
    } catch (_: Exception) {
      return out
    }
    val pruned = pruneFailures(out, nowMs)
    if (pruned.size != out.size) {
      // Persist the trim now; otherwise stale records would
      // linger until the next failure/success write.
      writeFailures(prefs, pruned, nowMs)
    }
    return pruned
  }

  private fun writeFailures(
    prefs: android.content.SharedPreferences,
    failures: Map<String, Pair<Long, Int>>,
    nowMs: Long
  ) {
    val obj = JSONObject()
    for ((url, value) in pruneFailures(failures, nowMs)) {
      obj.put(url, JSONObject().put("at", value.first).put("count", value.second))
    }
    prefs.edit().putString(AutomationStore.KEY_FAILURES, obj.toString()).apply()
  }

  private fun recordFailure(
    prefs: android.content.SharedPreferences,
    failures: MutableMap<String, Pair<Long, Int>>,
    url: String,
    nowMs: Long
  ) {
    val previous = failures[url]
    failures[url] = nowMs to ((previous?.second ?: 0) + 1)
    val pruned = pruneFailures(failures, nowMs)
    failures.clear()
    failures.putAll(pruned)
    writeFailures(prefs, failures, nowMs)
  }

  private fun clearFailure(
    prefs: android.content.SharedPreferences,
    failures: MutableMap<String, Pair<Long, Int>>,
    url: String,
    nowMs: Long
  ) {
    if (failures.remove(url) != null) writeFailures(prefs, failures, nowMs)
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
        items.add(
          Candidate(
            url,
            luminance,
            itemProvider,
            wallpaperId = obj.optString("wallpaperId").ifBlank { null },
            title = obj.optString("title").ifBlank { null },
            previewUrl = obj.optString("previewUrl").ifBlank { null }
          )
        )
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
              itemProvider,
              wallpaperId = item.optString("id").ifBlank { null },
              title = item.optJSONObject("metadata")
                ?.optString("title")?.ifBlank { null },
              previewUrl = source.optString("previewUrl").ifBlank { null }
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
    private const val MAX_CANDIDATE_ATTEMPTS = 5
    private const val FAILURE_COOLDOWN_COUNT = 2
    private const val FAILURE_COOLDOWN_MS = 6L * 60 * 60 * 1000
    // Failure-record retention cap: 7 days / 200 records.
    private const val FAILURE_RETENTION_MS = 7L * 24 * 60 * 60 * 1000
    private const val MAX_FAILURE_RECORDS = 200
    private const val MAX_RESPONSE_BYTES = 1024 * 1024
  }
}
