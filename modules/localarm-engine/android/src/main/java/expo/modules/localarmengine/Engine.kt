package expo.modules.localarmengine

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max

/**
 * All trip state lives here, persisted in SharedPreferences so it survives the
 * app being swiped away. Only queue[0] is watched; queue[1] is "next".
 *
 * Every public function is safe to call from any thread.
 */
object Engine {
  private const val PREFS = "localarm_engine"
  private const val KEY = "state"
  private val lock = Any()
  private var cache: JSONObject? = null

  data class Alarm(
    val id: String, val name: String, val lat: Double, val lng: Double,
    val radius: Double, val road: Boolean,
  )

  data class Settings(
    val sound: String, val volume: Double, val vibrate: Boolean,
    val autoStopMin: Int, val highAccuracy: Boolean, val snoozeFactor: Double,
  )

  // ---------------- persistence ----------------
  private fun state(ctx: Context): JSONObject {
    cache?.let { return it }
    val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
    val s = try { if (raw != null) JSONObject(raw) else JSONObject() } catch (e: Exception) { JSONObject() }
    cache = s
    return s
  }

  private fun persist(ctx: Context) {
    val s = cache ?: return
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, s.toString()).apply()
  }

  // ---------------- readers ----------------
  private fun alarmsOf(s: JSONObject): List<Alarm> {
    val arr = s.optJSONArray("alarms") ?: return emptyList()
    val out = ArrayList<Alarm>()
    for (i in 0 until arr.length()) {
      val a = arr.optJSONObject(i) ?: continue
      out.add(
        Alarm(
          a.optString("id"), a.optString("name", "Destination"),
          a.optDouble("lat"), a.optDouble("lng"),
          a.optDouble("radius", 1000.0), a.optString("mode") == "road",
        )
      )
    }
    return out
  }

  private fun queueOf(s: JSONObject): MutableList<String> {
    val arr = s.optJSONArray("queue") ?: return mutableListOf()
    return MutableList(arr.length()) { arr.optString(it) }
  }

  fun settings(ctx: Context): Settings = synchronized(lock) {
    val st = state(ctx).optJSONObject("settings") ?: JSONObject()
    Settings(
      st.optString("sound", "alarm"),
      st.optDouble("volume", 1.0),
      st.optBoolean("vibrate", true),
      st.optInt("autoStopMin", 0),
      st.optString("accuracy", "high") != "balanced",
      st.optDouble("snoozeFactor", 0.5),
    )
  }

  fun isActive(ctx: Context): Boolean = synchronized(lock) {
    val s = state(ctx)
    s.optBoolean("active") && queueOf(s).isNotEmpty()
  }

  data class View(
    val current: Alarm?, val next: Alarm?, val remainingCount: Int, val radius: Double,
    val distance: Double?, val source: String, val triggered: Boolean,
  )

  fun view(ctx: Context): View = synchronized(lock) {
    val s = state(ctx)
    val alarms = alarmsOf(s).associateBy { it.id }
    val q = queueOf(s)
    val cur = q.getOrNull(0)?.let { alarms[it] }
    val st = s.optJSONObject("status")
    val dist = if (st != null && cur != null && st.optString("alarmId") == cur.id && st.has("distance")) st.optDouble("distance") else null
    View(
      cur, q.getOrNull(1)?.let { alarms[it] }, q.size,
      if (s.has("radiusOverride") && !s.isNull("radiusOverride")) s.optDouble("radiusOverride") else (cur?.radius ?: 0.0),
      dist, st?.optString("source", "") ?: "", s.optBoolean("triggered"),
    )
  }

  /** JSON for the app UI. */
  fun stateJson(ctx: Context): String = synchronized(lock) {
    val s = state(ctx)
    val out = JSONObject()
    out.put("active", s.optBoolean("active") && queueOf(s).isNotEmpty())
    out.put("queue", s.optJSONArray("queue") ?: JSONArray())
    out.put("triggered", s.optBoolean("triggered"))
    out.put("radiusOverride", if (s.has("radiusOverride")) s.opt("radiusOverride") else JSONObject.NULL)
    out.put("status", s.optJSONObject("status") ?: JSONObject())
    out.put("running", EngineService.instance != null)
    out.toString()
  }

  // ---------------- commands from the app ----------------
  fun start(ctx: Context, config: JSONObject) {
    synchronized(lock) {
      val s = state(ctx)
      s.put("alarms", config.optJSONArray("alarms") ?: JSONArray())
      s.put("settings", config.optJSONObject("settings") ?: JSONObject())
      s.put("queue", config.optJSONArray("queue") ?: JSONArray())
      s.put("active", true)
      s.put("triggered", false)
      s.put("radiusOverride", JSONObject.NULL)
      s.put("status", JSONObject())
      s.put("startedAt", System.currentTimeMillis())
      persist(ctx)
    }
    Ringer.stop(ctx)
  }

  /** Alarms / settings changed in the app, and optionally a new queue order. */
  fun update(ctx: Context, config: JSONObject) {
    var currentChanged = false
    synchronized(lock) {
      val s = state(ctx)
      config.optJSONArray("alarms")?.let { s.put("alarms", it) }
      config.optJSONObject("settings")?.let { s.put("settings", it) }
      config.optJSONArray("queue")?.let { nq ->
        val old = queueOf(s).getOrNull(0)
        s.put("queue", nq)
        val now = if (nq.length() > 0) nq.optString(0) else null
        if (old != now) {
          currentChanged = true
          s.put("triggered", false)
          s.put("radiusOverride", JSONObject.NULL)
          s.put("status", JSONObject())
        }
      }
      persist(ctx)
    }
    if (currentChanged) Ringer.stop(ctx)
    if (!isActive(ctx)) { stopAll(ctx); return }
    EngineService.instance?.onConfigChanged(checkNow = currentChanged)
  }

  /** Finish the current alarm and move to the next one. */
  fun next(ctx: Context) {
    Ringer.stop(ctx)
    var empty = false
    synchronized(lock) {
      val s = state(ctx)
      val q = queueOf(s)
      if (q.isNotEmpty()) q.removeAt(0)
      s.put("queue", JSONArray(q))
      s.put("triggered", false)
      s.put("radiusOverride", JSONObject.NULL)
      s.put("status", JSONObject())
      empty = q.isEmpty()
      persist(ctx)
    }
    if (empty) stopAll(ctx) else EngineService.instance?.onConfigChanged(checkNow = true)
  }

  fun snooze(ctx: Context, factor: Double) {
    Ringer.stop(ctx)
    synchronized(lock) {
      val s = state(ctx)
      val alarms = alarmsOf(s).associateBy { it.id }
      val cur = queueOf(s).getOrNull(0)?.let { alarms[it] } ?: return
      val base = if (s.has("radiusOverride") && !s.isNull("radiusOverride")) s.optDouble("radiusOverride") else cur.radius
      s.put("radiusOverride", max(50.0, Math.round(base * factor).toDouble()))
      s.put("triggered", false)
      persist(ctx)
    }
    EngineService.instance?.onConfigChanged(checkNow = false)
  }

  fun stopAll(ctx: Context) {
    Ringer.stop(ctx)
    synchronized(lock) {
      val s = state(ctx)
      s.put("active", false)
      s.put("queue", JSONArray())
      s.put("triggered", false)
      s.put("radiusOverride", JSONObject.NULL)
      persist(ctx)
    }
    EngineService.instance?.shutdown()
  }

  // ---------------- location processing (service worker thread) ----------------
  data class Ring(val name: String, val distance: Double, val nextName: String?)

  /**
   * Handles one GPS fix. Network (road distance) happens outside the lock so
   * Stop / Next from the UI never waits on it. Returns non-null when the alarm must ring.
   */
  fun onLocation(ctx: Context, lat: Double, lng: Double, accuracy: Float): Ring? {
    // 1. snapshot
    var curOrNull: Alarm? = null
    var deleted = false
    var prev = JSONObject()
    var radius = 0.0
    synchronized(lock) {
      val s = state(ctx)
      if (!s.optBoolean("active")) return null
      val alarms = alarmsOf(s).associateBy { it.id }
      val q = queueOf(s)
      if (q.isEmpty()) return null
      val c = alarms[q[0]]
      if (c == null) {
        deleted = true // current alarm was deleted: move on (outside the lock)
      } else {
        curOrNull = c
        val st = s.optJSONObject("status")
        if (st != null && st.optString("alarmId") == c.id) prev = JSONObject(st.toString())
        radius = if (s.has("radiusOverride") && !s.isNull("radiusOverride")) s.optDouble("radiusOverride") else c.radius
      }
    }
    if (deleted) { next(ctx); return null }
    val cur = curOrNull ?: return null

    val now = System.currentTimeMillis()
    val direct = Geo.haversine(lat, lng, cur.lat, cur.lng)
    var distance = direct
    var source = "straight line"
    var road: Double? = null
    var ratio: Double? = if (prev.has("ratio")) prev.optDouble("ratio") else null
    var roadAt = prev.optLong("roadAt", 0L)
    var roadLat = prev.optDouble("roadLat", Double.NaN)
    var roadLng = prev.optDouble("roadLng", Double.NaN)
    var error: String? = null

    if (cur.road) {
      // Road >= straight line, so far away we refresh slowly, near the radius often.
      val near = direct <= radius * 2 + 500
      val maxAge = if (near) 15000L else 45000L
      val moved = if (roadLat.isNaN()) Double.MAX_VALUE else Geo.haversine(lat, lng, roadLat, roadLng)
      val stale = roadAt == 0L || now - roadAt > maxAge || moved > (if (near) 100.0 else 400.0)
      var fresh = false
      if (stale) {
        val r = Geo.roadDistance(lat, lng, cur.lat, cur.lng)
        if (r != null) {
          road = r; roadAt = now; roadLat = lat; roadLng = lng
          ratio = if (direct > 30) r / direct else 1.0
          fresh = true
        } else {
          error = "Road distance unavailable (no internet?) – estimating"
        }
      }
      if (!fresh) road = ratio?.let { direct * it }
      if (road != null) {
        distance = road
        source = if (fresh) "by road" else "by road (estimated)"
      } else {
        source = "straight line (no road data yet)"
      }
    }

    // 2. write back, decide
    synchronized(lock) {
      val s = state(ctx)
      val q = queueOf(s)
      if (!s.optBoolean("active") || q.isEmpty() || q[0] != cur.id) return null // changed meanwhile
      val st = JSONObject()
      st.put("alarmId", cur.id)
      st.put("lat", lat); st.put("lng", lng)
      st.put("accuracy", accuracy.toDouble())
      st.put("direct", direct)
      st.put("distance", distance)
      st.put("source", source)
      st.put("at", now)
      if (road != null) st.put("road", road)
      if (ratio != null) st.put("ratio", ratio)
      if (roadAt != 0L) { st.put("roadAt", roadAt); st.put("roadLat", roadLat); st.put("roadLng", roadLng) }
      if (error != null) st.put("error", error)
      val prevStart = if (prev.has("startDistance")) prev.optDouble("startDistance") else 0.0
      st.put("startDistance", max(prevStart, distance))
      s.put("status", st)

      var ring: Ring? = null
      if (!s.optBoolean("triggered") && distance <= radius) {
        s.put("triggered", true)
        val alarms = alarmsOf(s).associateBy { it.id }
        ring = Ring(cur.name, distance, q.getOrNull(1)?.let { alarms[it]?.name })
      }
      persist(ctx)
      return ring
    }
  }
}
