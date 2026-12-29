package witness.emergency

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.telecom.TelecomManager
import android.telephony.SmsManager
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Alerte depuis le téléphone lui-même, sans internet :
 * SMS aux contacts depuis la carte SIM, appel d'un contact sur haut-parleur,
 * et écran d'incident affiché par-dessus l'écran de verrouillage.
 */
class WitnessEmergencyModule : Module() {
  private val context get() = checkNotNull(appContext.reactContext)
  private var wakeLock: PowerManager.WakeLock? = null

  private fun granted(permission: String) =
    context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  override fun definition() = ModuleDefinition {
    Name("WitnessEmergency")

    Function("canSendSms") {
      granted(Manifest.permission.SEND_SMS) &&
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING)
    }

    Function("canCall") { granted(Manifest.permission.CALL_PHONE) }

    /** Envoie un SMS (découpé si besoin) ; la promesse se résout quand le réseau l'a accepté. */
    AsyncFunction("sendSms") { number: String, text: String, promise: Promise ->
      if (!granted(Manifest.permission.SEND_SMS)) {
        promise.reject("ERR_SMS_PERMISSION", "Autorisation d’envoyer des SMS refusée.", null)
        return@AsyncFunction
      }
      try {
        val sms = if (Build.VERSION.SDK_INT >= 31) context.getSystemService(SmsManager::class.java)
          else @Suppress("DEPRECATION") SmsManager.getDefault()
        val parts = sms.divideMessage(text)
        val action = "witness.emergency.SMS_SENT." + UUID.randomUUID()
        val remaining = AtomicInteger(parts.size)
        val done = AtomicBoolean(false)
        val receiver = object : BroadcastReceiver() {
          override fun onReceive(ctx: Context, intent: Intent) {
            if (resultCode != Activity.RESULT_OK) {
              if (done.compareAndSet(false, true)) {
                runCatching { context.unregisterReceiver(this) }
                promise.reject("ERR_SMS_FAILED", "SMS non envoyé (code $resultCode) : pas de réseau ?", null)
              }
            } else if (remaining.decrementAndGet() == 0 && done.compareAndSet(false, true)) {
              runCatching { context.unregisterReceiver(this) }
              promise.resolve(null)
            }
          }
        }
        if (Build.VERSION.SDK_INT >= 33) {
          context.registerReceiver(receiver, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
        } else {
          @Suppress("UnspecifiedRegisterReceiverFlag")
          context.registerReceiver(receiver, IntentFilter(action))
        }
        val sent = ArrayList(parts.indices.map { index ->
          PendingIntent.getBroadcast(
            context, index, Intent(action).setPackage(context.packageName),
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
          )
        })
        sms.sendMultipartTextMessage(number, null, parts, sent, null)
      } catch (error: Exception) {
        promise.reject("ERR_SMS_FAILED", error.message ?: "SMS non envoyé.", error)
      }
    }

    /**
     * Appelle un numéro directement, haut-parleur activé.
     * Android ne laisse pas une application appeler seule un numéro d'urgence : il ouvre alors le clavier.
     */
    Function("placeCall") { number: String ->
      if (!granted(Manifest.permission.CALL_PHONE)) return@Function false
      val telecom = context.getSystemService(TelecomManager::class.java) ?: return@Function false
      val extras = Bundle().apply { putBoolean(TelecomManager.EXTRA_START_CALL_WITH_SPEAKERPHONE, true) }
      return@Function runCatching {
        telecom.placeCall(Uri.fromParts("tel", number, null), extras)
        true
      }.getOrDefault(false)
    }

    /** Écran d'incident visible sans déverrouiller, écran allumé ; désactivé à la fin de l'incident. */
    Function("setIncidentScreen") { active: Boolean ->
      val activity = appContext.currentActivity
      activity?.runOnUiThread {
        if (Build.VERSION.SDK_INT >= 27) {
          activity.setShowWhenLocked(active)
          activity.setTurnScreenOn(active)
        } else {
          @Suppress("DEPRECATION")
          val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
          if (active) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
        }
        if (active) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
      if (active) {
        // Rallume l'écran s'il s'était éteint (2 minutes au plus).
        val power = context.getSystemService(PowerManager::class.java)
        if (wakeLock?.isHeld != true) {
          @Suppress("DEPRECATION")
          wakeLock = power?.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "witness:incident",
          )?.apply { acquire(120_000L) }
        }
      } else {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
      }
    }
  }
}
