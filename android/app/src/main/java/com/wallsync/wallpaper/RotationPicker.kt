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
 */
internal object RotationPicker {

  data class Pick(val url: String, val index: Int, val bagJson: String?)

  fun sourceSignature(payload: JSONObject): String {
    val sourceType = payload.optString("sourceType", "favourites")
    val scope = when (sourceType) {
      "collection" -> payload.optString("collectionId", "")
      "category" -> payload.optString("category", "nature")
      else -> ""
    }
    return "$sourceType|$scope"
  }

  fun pick(
    mode: String,
    candidates: List<String>,
    lastIndex: Int,
    lastUrl: String?,
    bagJson: String?,
    signature: String,
    random: Random = Random.Default
  ): Pick? {
    val pool = candidates.distinct()
    if (pool.isEmpty()) return null
    return when (mode) {
      "random" -> {
        val choices = if (pool.size > 1) pool.filter { it != lastUrl } else pool
        val url = choices[random.nextInt(choices.size)]
        Pick(url, pool.indexOf(url), bagJson)
      }
      "shuffle" -> pickShuffle(pool, lastUrl, bagJson, signature, random)
      else -> {
        var index = if (pool.size == 1) 0 else (lastIndex + 1).mod(pool.size)
        if (pool.size > 1 && pool[index] == lastUrl) {
          index = (index + 1) % pool.size
        }
        Pick(pool[index], index, bagJson)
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
