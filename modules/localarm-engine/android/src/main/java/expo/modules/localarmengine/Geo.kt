package expo.modules.localarmengine

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

object Geo {
  private const val UA = "Localarm/1.0 (github.com/sureshmagnolia/localarm)"

  fun haversine(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
    val r = 6371000.0
    val dLat = Math.toRadians(lat2 - lat1)
    val dLng = Math.toRadians(lng2 - lng1)
    val a = sin(dLat / 2) * sin(dLat / 2) +
      cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2) * sin(dLng / 2)
    return 2 * r * asin(sqrt(a))
  }

  /** Driving distance in metres from OSRM, or null on any failure. Blocking; call off the main thread. */
  fun roadDistance(fromLat: Double, fromLng: Double, toLat: Double, toLng: Double): Double? {
    var conn: HttpURLConnection? = null
    return try {
      val url = URL(
        "https://router.project-osrm.org/route/v1/driving/" +
          "$fromLng,$fromLat;$toLng,$toLat?overview=false"
      )
      conn = (url.openConnection() as HttpURLConnection).apply {
        connectTimeout = 8000
        readTimeout = 8000
        setRequestProperty("User-Agent", UA)
      }
      if (conn.responseCode != 200) return null
      val body = conn.inputStream.bufferedReader().use { it.readText() }
      val routes = JSONObject(body).optJSONArray("routes") ?: return null
      if (routes.length() == 0) return null
      routes.getJSONObject(0).getDouble("distance")
    } catch (e: Exception) {
      null
    } finally {
      conn?.disconnect()
    }
  }

  fun format(m: Double?): String {
    if (m == null || m.isNaN()) return "—"
    if (m < 1000) return "${m.roundToInt()} m"
    return if (m < 10000) String.format("%.2f km", m / 1000) else String.format("%.1f km", m / 1000)
  }
}
