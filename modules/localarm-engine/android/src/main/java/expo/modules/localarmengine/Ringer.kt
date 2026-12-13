package expo.modules.localarmengine

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat

/**
 * Rings like an alarm clock: looping sound on the ALARM stream (not media, so
 * Maps navigation or music can't silence it), vibration, and a full-screen
 * high-priority notification with Stop / Next / Snooze buttons.
 */
object Ringer {
  const val RING_CHANNEL = "localarm_ring_v2"
  const val RING_NOTIFICATION_ID = 4242

  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var focusRequest: AudioFocusRequest? = null
  private val main = Handler(Looper.getMainLooper())
  private var autoStop: Runnable? = null
  private var restartCheck: Runnable? = null
  @Volatile var ringing = false
    private set

  fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(RING_CHANNEL) != null) return
    val ch = NotificationChannel(RING_CHANNEL, "Arrival alarm", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Rings when you are near your destination"
      setSound(null, null) // the sound is played by MediaPlayer on the alarm stream
      enableVibration(false) // vibration handled here, can be turned off in settings
      setBypassDnd(true)
      lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
    }
    nm.createNotificationChannel(ch)
  }

  private fun soundUri(ctx: Context, key: String): Uri {
    val name = when (key) { "siren" -> "siren"; "chime" -> "chime"; else -> "alarm" }
    val id = ctx.resources.getIdentifier(name, "raw", ctx.packageName)
    return if (id != 0) Uri.parse("android.resource://${ctx.packageName}/$id")
    else RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
  }

  fun start(ctx: Context, ring: Engine.Ring) {
    val app = ctx.applicationContext
    stopSoundOnly(app)
    ringing = true
    val settings = Engine.settings(app)

    // Keep the CPU awake while ringing (released on stop, or after 15 min max).
    try {
      val pm = app.getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Localarm:ring").apply {
        setReferenceCounted(false); acquire(15 * 60 * 1000L)
      }
    } catch (_: Exception) {}

    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

    // Ask for audio focus so navigation voice / music ducks, but ring even if refused (e.g. during a call).
    try {
      val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attrs)
          .setOnAudioFocusChangeListener { }
          .build()
        am.requestAudioFocus(focusRequest!!)
      } else {
        @Suppress("DEPRECATION")
        am.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
      }
    } catch (_: Exception) {}

    playSound(app, settings, attrs)

    if (settings.vibrate) {
      try {
        @Suppress("DEPRECATION")
        val v = app.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        val pattern = longArrayOf(0, 800, 400, 800, 400)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          v.vibrate(VibrationEffect.createWaveform(pattern, 1), attrs)
        } else {
          @Suppress("DEPRECATION")
          v.vibrate(pattern, 1)
        }
        vibrator = v
      } catch (_: Exception) {}
    }

    postNotification(app, ring)

    // Some phones pause alarm audio for a call and don't resume it: re-check every 5 s.
    restartCheck = object : Runnable {
      override fun run() {
        if (!ringing) return
        try {
          val p = player
          if (p == null || !p.isPlaying) playSound(app, Engine.settings(app), attrs)
        } catch (_: Exception) {}
        main.postDelayed(this, 5000)
      }
    }.also { main.postDelayed(it, 5000) }

    if (settings.autoStopMin > 0) {
      autoStop = Runnable { Engine.next(app) }.also { main.postDelayed(it, settings.autoStopMin * 60_000L) }
    }
  }

  private fun playSound(app: Context, settings: Engine.Settings, attrs: AudioAttributes) {
    try { player?.release() } catch (_: Exception) {}
    player = null
    try {
      val mp = MediaPlayer()
      mp.setAudioAttributes(attrs)
      mp.setDataSource(app, soundUri(app, settings.sound))
      mp.isLooping = true
      val v = settings.volume.toFloat().coerceIn(0.05f, 1f)
      mp.setVolume(v, v)
      mp.prepare()
      mp.start()
      player = mp
    } catch (_: Exception) {
      // Fallback: system default alarm tone
      try {
        val mp = MediaPlayer()
        mp.setAudioAttributes(attrs)
        mp.setDataSource(app, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
        mp.isLooping = true
        mp.prepare(); mp.start()
        player = mp
      } catch (_: Exception) {}
    }
  }

  private fun pending(ctx: Context, action: String, code: Int): PendingIntent {
    val i = Intent(ctx, EngineService::class.java).setAction(action)
    return PendingIntent.getService(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun openAppIntent(ctx: Context, code: Int): PendingIntent? {
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    return PendingIntent.getActivity(ctx, code, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun postNotification(ctx: Context, ring: Engine.Ring) {
    ensureChannel(ctx)
    val open = openAppIntent(ctx, 11)
    val text = "${Geo.format(ring.distance)} to go" + (ring.nextName?.let { "\nNext: $it" } ?: "")
    val b = NotificationCompat.Builder(ctx, RING_CHANNEL)
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("Wake up! ${ring.name}")
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setColor(0xFFB3261E.toInt())
      .addAction(0, if (ring.nextName != null) "Stop · go to next" else "Stop", pending(ctx, EngineService.ACTION_NEXT, 21))
      .addAction(0, "Snooze", pending(ctx, EngineService.ACTION_SNOOZE, 22))
    if (ring.nextName != null) b.addAction(0, "Stop all", pending(ctx, EngineService.ACTION_STOP_ALL, 23))
    if (open != null) {
      b.setContentIntent(open)
      b.setFullScreenIntent(open, true) // shows over the lock screen
    }
    try {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.notify(RING_NOTIFICATION_ID, b.build())
    } catch (_: SecurityException) {}
  }

  private fun stopSoundOnly(ctx: Context) {
    restartCheck?.let { main.removeCallbacks(it) }; restartCheck = null
    autoStop?.let { main.removeCallbacks(it) }; autoStop = null
    try { player?.stop() } catch (_: Exception) {}
    try { player?.release() } catch (_: Exception) {}
    player = null
    try { vibrator?.cancel() } catch (_: Exception) {}
    vibrator = null
  }

  fun stop(ctx: Context) {
    val app = ctx.applicationContext
    ringing = false
    stopSoundOnly(app)
    try {
      val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        focusRequest?.let { am.abandonAudioFocusRequest(it) }
      } else {
        @Suppress("DEPRECATION")
        am.abandonAudioFocus(null)
      }
    } catch (_: Exception) {}
    focusRequest = null
    try {
      val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.cancel(RING_NOTIFICATION_ID)
    } catch (_: Exception) {}
    try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) {}
    wakeLock = null
  }
}
