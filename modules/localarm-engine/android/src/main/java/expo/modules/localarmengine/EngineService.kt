package expo.modules.localarmengine

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority

/**
 * Foreground service that does all the work natively, independent of the
 * JavaScript side: GPS updates, distance checks, road distance, ringing,
 * and the "Now / Next" notification with its buttons.
 */
class EngineService : Service() {
  companion object {
    const val ACTION_START = "localarm.START"
    const val ACTION_NEXT = "localarm.NEXT"
    const val ACTION_STOP_ALL = "localarm.STOP_ALL"
    const val ACTION_SNOOZE = "localarm.SNOOZE"
    const val TRACK_CHANNEL = "localarm_track_v2"
    const val TRACK_NOTIFICATION_ID = 4241

    @Volatile var instance: EngineService? = null
      private set

    fun start(ctx: Context) {
      val i = Intent(ctx, EngineService::class.java).setAction(ACTION_START)
      ContextCompat.startForegroundService(ctx, i)
    }
  }

  private lateinit var fused: FusedLocationProviderClient
  private lateinit var worker: HandlerThread
  private lateinit var workHandler: Handler
  private val main = Handler(Looper.getMainLooper())
  private var inForeground = false
  private var updatesOn = false
  private var highAccuracy = true
  private var lastNotify = 0L

  private val callback = object : LocationCallback() {
    override fun onLocationResult(result: LocationResult) {
      result.lastLocation?.let { handle(it) }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    fused = LocationServices.getFusedLocationProviderClient(this)
    worker = HandlerThread("LocalarmEngine").also { it.start() }
    workHandler = Handler(worker.looper)
    ensureChannels()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Must go foreground straight away whenever we were started.
    goForeground()
    when (intent?.action) {
      ACTION_NEXT -> workHandler.post { Engine.next(this) }
      ACTION_STOP_ALL -> workHandler.post { Engine.stopAll(this) }
      ACTION_SNOOZE -> workHandler.post { Engine.snooze(this, Engine.settings(this).snoozeFactor) }
      else -> {} // START, or restarted by the system after being killed
    }
    if (!Engine.isActive(this)) {
      shutdown()
      return START_NOT_STICKY
    } else {
      startUpdates(force = intent?.action == ACTION_START)
      if (intent?.action == ACTION_START) checkNow()
    }
    return START_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // App swiped away from recents: keep running while a trip is active.
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    stopUpdates()
    instance = null
    try { worker.quitSafely() } catch (_: Exception) {}
    super.onDestroy()
  }

  // ---------------- called by Engine ----------------
  fun onConfigChanged(checkNow: Boolean) {
    main.post {
      val want = Engine.settings(this).highAccuracy
      if (want != highAccuracy) startUpdates(force = true)
      refreshNotification(force = true)
      if (checkNow) checkNow()
    }
  }

  fun shutdown() {
    main.post {
      stopUpdates()
      try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
      inForeground = false
      stopSelf()
    }
  }

  // ---------------- location ----------------
  @SuppressLint("MissingPermission")
  private fun startUpdates(force: Boolean) {
    if (updatesOn && !force) return
    stopUpdates()
    highAccuracy = Engine.settings(this).highAccuracy
    val interval = if (highAccuracy) 5000L else 15000L
    val req = LocationRequest.Builder(
      if (highAccuracy) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY,
      interval,
    )
      .setMinUpdateIntervalMillis(interval / 2)
      .setMaxUpdateDelayMillis(interval) // no batching: deliver each fix right away
      .setWaitForAccurateLocation(false)
      .build()
    try {
      fused.requestLocationUpdates(req, callback, worker.looper)
      updatesOn = true
    } catch (e: SecurityException) {
      updatesOn = false
    }
  }

  private fun stopUpdates() {
    if (!updatesOn) return
    try { fused.removeLocationUpdates(callback) } catch (_: Exception) {}
    updatesOn = false
  }

  @SuppressLint("MissingPermission")
  private fun checkNow() {
    try {
      val req = CurrentLocationRequest.Builder()
        .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
        .setMaxUpdateAgeMillis(10_000)
        .build()
      fused.getCurrentLocation(req, null).addOnSuccessListener { loc -> loc?.let { handle(it) } }
    } catch (_: Exception) {}
  }

  private fun handle(loc: Location) {
    workHandler.post {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Localarm:fix")
      try {
        wl.acquire(30_000L)
        val ring = Engine.onLocation(this, loc.latitude, loc.longitude, loc.accuracy)
        if (ring != null) {
          main.post { Ringer.start(this, ring) }
          refreshNotification(force = true)
        } else {
          refreshNotification(force = false)
        }
      } catch (_: Exception) {
      } finally {
        try { if (wl.isHeld) wl.release() } catch (_: Exception) {}
      }
    }
  }

  // ---------------- notification ----------------
  private fun ensureChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(TRACK_CHANNEL) == null) {
      nm.createNotificationChannel(
        NotificationChannel(TRACK_CHANNEL, "Trip tracking", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Shows the current and next alarm while a trip is running"
          setShowBadge(false)
        }
      )
    }
    Ringer.ensureChannel(this)
  }

  private fun pending(action: String, code: Int): PendingIntent {
    val i = Intent(this, EngineService::class.java).setAction(action)
    return PendingIntent.getService(this, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun buildNotification(): android.app.Notification {
    val v = Engine.view(this)
    val title = if (v.current != null) {
      "Now: ${v.current.name}" + (v.distance?.let { " · ${Geo.format(it)} to go" } ?: "")
    } else "Localarm"
    val mode = if (v.current?.road == true) "by road" else "straight line"
    val body = "Rings at ${Geo.format(v.radius)} ($mode)" +
      (v.next?.let { "  •  Next: ${it.name}" } ?: "  •  Last stop") +
      (if (v.remainingCount > 2) " (+${v.remainingCount - 2} more)" else "")
    val b = NotificationCompat.Builder(this, TRACK_CHANNEL)
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setColor(0xFF0E7C66.toInt())
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .addAction(0, if (v.next != null) "Skip to next" else "Finish", pending(ACTION_NEXT, 31))
      .addAction(0, "Stop all", pending(ACTION_STOP_ALL, 32))
    Ringer.openAppIntent(this, 12)?.let { b.setContentIntent(it) }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      b.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
    }
    return b.build()
  }

  private fun goForeground() {
    val n = buildNotification()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(TRACK_NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      } else {
        startForeground(TRACK_NOTIFICATION_ID, n)
      }
      inForeground = true
    } catch (e: Exception) {
      // e.g. location permission revoked: can't run a location service
      inForeground = false
      stopSelf()
    }
  }

  private fun refreshNotification(force: Boolean) {
    val now = System.currentTimeMillis()
    if (!force && now - lastNotify < 4000) return
    lastNotify = now
    if (!inForeground) return
    try {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.notify(TRACK_NOTIFICATION_ID, buildNotification())
    } catch (_: SecurityException) {}
  }
}
