package expo.modules.localarmengine

import android.app.Activity
import android.content.Context
import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class LocalarmEngineModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("LocalarmEngine")

    /** config: {"alarms":[...], "queue":[ids], "settings":{...}} */
    Function("start") { config: String ->
      Engine.start(context, JSONObject(config))
      EngineService.start(context)
      true
    }

    /** Partial config: any of alarms / settings / queue. */
    Function("update") { config: String ->
      if (Engine.isActive(context)) Engine.update(context, JSONObject(config))
      true
    }

    Function("next") { Engine.next(context); true }
    Function("stopAll") { Engine.stopAll(context); true }
    Function("snooze") { factor: Double -> Engine.snooze(context, factor); true }
    Function("getState") { Engine.stateJson(context) }
    Function("isRinging") { Ringer.ringing }

    /** Let the ringing screen show over the lock screen and wake the display. */
    Function("setLockScreenMode") { on: Boolean ->
      val activity: Activity? = appContext.currentActivity
      activity?.runOnUiThread {
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(on)
            activity.setTurnScreenOn(on)
          } else {
            @Suppress("DEPRECATION")
            val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            if (on) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
          }
          if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } catch (_: Exception) {}
      }
      true
    }
  }
}
