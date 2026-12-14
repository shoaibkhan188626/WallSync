package com.wallsync.wallpaper

import org.json.JSONArray
import org.json.JSONObject
import kotlin.random.Random

/**
 * Phase A rotation pick logic, mirrored faithfully from the JS pure
 * logic in src/utils/automation.js (pickNextRotation and friends)
 * because this worker runs with the JS runtime dead. Keep the two in
 * sync when changing either.
 *
 * Modes:
 *  - "shuffle": persistent no-repeat bag — every candidate once before
 *    any repeat. Bag state is JSON {signature, queue, seen} stored in
 *    SharedPreferences; queue = not yet shown this cycle, seen =
 *    already shown (lets reconciliation tell new URLs from shown ones).
 *  - "random": uniform pick, avoiding an immediate repeat of lastUrl
 *    when there is a choice. Repeats are otherwise possible.
 *  - "sequential": the original Phase 7 behaviour, in order. Also the
 *    fallback for missing/unknown mode values, so payloads written by
 *    older app versions keep behaving exactly as before.
 *
 * Phase D: pick() can prefer known-dark candidates at night
 * (preferDark + luminanceByUrl). The dark subset composes with every
 * mode; when nothing is known dark the full set is used, so rotation
 * never fails just because nothing is dark. Unknown luminance is
 * neutral — never assumed dark.
 */
internal object RotationPicker {

  data class Pick(val url: String, val index: Int, val bagJson: String?)

  // Rotation provider filter, mirrored from src/utils/automation.js
  // (normalizeAutomationProvider). Payloads written before the
  // provider selector existed have no provider field and default to
  // "all" — every source, exactly as before. Unknown values also
  // collapse to "all" rather than filtering rotation to nothing.
  val PROVIDERS = setOf(
    "all", "nasa", "openverse", "wikimedia", "unsplash",
    "artic", "inaturalist", "smithsonian"
  )

  fun normalizeProvider(raw: String?): String {
    val id = raw?.trim()?.lowercase().orEmpty()
    return if (id in PROVIDERS) id else "all"
  }

  fun payloadProvider(payload: JSONObject): String =
    normalizeProvider(payload.optString("provider", "all"))

  fun sourceSignature(payload: JSONObject): String {
    val sourceType = payload.optString("sourceType", "favourites")
    val scope = when (sourceType) {
      "collection" -> payload.optString("collectionId", "")
      "category" -> payload.optString("category", "nature")
      else -> ""
    }
    // Provider rescopes the shuffle bag; "all" adds no suffix so
    // pre-provider payloads keep their existing bag untouched
    // (mirrors rotationSourceSignature in automation.js).
    val provider = payloadProvider(payload)
    val providerSuffix = if (provider == "all") "" else "|$provider"
    return "$sourceType|$scope$providerSuffix"
  }

  // Same "dark" threshold the backend tone filter uses (Phase B).
  const val DARK_LUMINANCE_MAX = 0.15

  /** Night window [start, end), may wrap midnight; start==end = empty. */
  fun isNightHour(hour: Int, startHour: Int, endHour: Int): Boolean {
    if (hour !in 0..23 || startHour !in 0..23 || endHour !in 0..23) return false
    if (startHour == endHour) return false
    return if (startHour < endHour) {
      hour >= startHour && hour < endHour
    } else {
      hour >= startHour || hour < endHour
    }
  }

  /** WCAG relative luminance from #RGB/#RRGGBB, null when unparseable. */
  fun luminanceFromHex(hex: String?): Double? {
    if (hex.isNullOrBlank()) return null
    var digits = hex.trim().removePrefix("#")
    if (digits.length == 3 && digits.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) {
      digits = digits.map { "$it$it" }.joinToString("")
    }
    if (digits.length != 6) return null
    val value = digits.toLongOrNull(16) ?: return null
    fun channel(shift: Int): Double {
      val srgb = ((value shr shift) and 0xFF).toDouble() / 255.0
      return if (srgb <= 0.03928) srgb / 12.92
      else Math.pow((srgb + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
  }

  fun isDarkLuminance(luminance: Double?): Boolean =
    luminance != null && luminance.isFinite() && luminance <= DARK_LUMINANCE_MAX

  /** Dark subset, or the full set when nothing is known dark. */
  fun preferDarkCandidates(
    candidates: List<String>,
    luminanceByUrl: Map<String, Double?>
  ): List<String> {
    val pool = candidates.distinct()
    val dark = pool.filter { isDarkLuminance(luminanceByUrl[it]) }
    return if (dark.isNotEmpty()) dark else pool
  }

  fun pick(
    mode: String,
    candidates: List<String>,
    lastIndex: Int,
    lastUrl: String?,
    bagJson: String?,
    signature: String,
    random: Random = Random.Default,
    preferDark: Boolean = false,
    luminanceByUrl: Map<String, Double?> = emptyMap()
  ): Pick? {
    val all = candidates.distinct()
    if (all.isEmpty()) return null
    val pool = if (preferDark) preferDarkCandidates(all, luminanceByUrl) else all
    // Night shuffle gets its own bag scope so day/night cycles don't
    // consume each other's turns (only when the pool was restricted).
    val bagSignature =
      if (preferDark && pool.size < all.size) "$signature|dark" else signature
    return when (mode) {
      "random" -> {
        val choices = if (pool.size > 1) pool.filter { it != lastUrl } else pool
        val url = choices[random.nextInt(choices.size)]
        Pick(url, all.indexOf(url), bagJson)
      }
      "shuffle" -> {
        val pick = pickShuffle(pool, lastUrl, bagJson, bagSignature, random)
        Pick(pick.url, all.indexOf(pick.url), pick.bagJson)
      }
      else -> {
        if (pool.size == all.size) {
          var index = if (pool.size == 1) 0 else (lastIndex + 1).mod(pool.size)
          if (pool.size > 1 && pool[index] == lastUrl) {
            index = (index + 1) % pool.size
          }
          Pick(pool[index], index, bagJson)
        } else {
          // Advance within the dark subset: after lastUrl if present,
          // else first subset item after the stored position.
          val lastInPool = pool.indexOf(lastUrl)
          var poolIndex = if (lastInPool >= 0) {
            (lastInPool + 1) % pool.size
          } else {
            val after = pool.indexOfFirst { all.indexOf(it) > lastIndex }
            if (after >= 0) after else 0
          }
          if (pool.size > 1 && pool[poolIndex] == lastUrl) {
            poolIndex = (poolIndex + 1) % pool.size
          }
          val url = pool[poolIndex]
          Pick(url, all.indexOf(url), bagJson)
        }
      }
    }
  }

  private fun pickShuffle(
    pool: List<String>,
    lastUrl: String?,
    bagJson: String?,
    signature: String,
    random: Random
  ): Pick {
    var bag = reconcileBag(bagJson, pool, signature, random)
    var queue = bag.first
    var seen = bag.second
    if (queue.isEmpty()) {
      queue = pool.shuffled(random).toMutableList()
      // Fresh cycle must not open with the wallpaper already on screen.
      if (queue.size > 1 && queue[0] == lastUrl) {
        val first = queue[0]
        queue[0] = queue[1]
        queue[1] = first
      }
      seen = mutableListOf()
    }
    val url = queue.removeAt(0)
    seen.add(url)
    return Pick(url, pool.indexOf(url), encodeBag(signature, queue, seen))
  }

  /** Returns (queue, seen) reconciled against the current candidates. */
  private fun reconcileBag(
    bagJson: String?,
    pool: List<String>,
    signature: String,
    random: Random
  ): Pair<MutableList<String>, MutableList<String>> {
    val parsed = try {
      if (bagJson.isNullOrBlank()) null else JSONObject(bagJson)
    } catch (_: Exception) {
      null
    }
    if (parsed == null || parsed.optString("signature") != signature) {
      return pool.shuffled(random).toMutableList() to mutableListOf()
    }
    val queue = jsonArrayToList(parsed.optJSONArray("queue"))
      .filter { pool.contains(it) }
      .toMutableList()
    val seen = jsonArrayToList(parsed.optJSONArray("seen"))
      .filter { pool.contains(it) && !queue.contains(it) }
      .toMutableList()
    val fresh = pool.filter { !queue.contains(it) && !seen.contains(it) }
    // New arrivals join this cycle at shuffled positions, not the end.
    for (url in fresh.shuffled(random)) {
      queue.add(random.nextInt(queue.size + 1), url)
    }
    return queue to seen
  }

  private fun encodeBag(
    signature: String,
    queue: List<String>,
    seen: List<String>
  ): String {
    return JSONObject()
      .put("signature", signature)
      .put("queue", JSONArray(queue))
      .put("seen", JSONArray(seen))
      .toString()
  }

  private fun jsonArrayToList(array: JSONArray?): List<String> {
    if (array == null) return emptyList()
    val out = mutableListOf<String>()
    for (i in 0 until array.length()) {
      val value = array.optString(i)
      if (value.isNotBlank() && !out.contains(value)) out.add(value)
    }
    return out
  }
}
