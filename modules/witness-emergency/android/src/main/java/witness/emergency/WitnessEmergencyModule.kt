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
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.telecom.TelecomManager
import android.telephony.PhoneNumberUtils
import android.telephony.SmsManager
import android.telephony.TelephonyManager
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

/**
 * Alerte depuis le téléphone lui-même, sans internet :
 * SMS aux contacts depuis la carte SIM, appel d'un contact sur haut-parleur,
 * et écran d'incident affiché par-dessus l'écran de verrouillage.
 */
class WitnessEmergencyModule : Module() {
  private val context get() = checkNotNull(appContext.reactContext)
  private val handler = Handler(Looper.getMainLooper())
  private var wakeLock: PowerManager.WakeLock? = null

  private fun granted(permission: String) =
    context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  private fun smsAvailable(): Boolean {
    val feature = if (Build.VERSION.SDK_INT >= 33) PackageManager.FEATURE_TELEPHONY_MESSAGING
      else PackageManager.FEATURE_TELEPHONY
    return granted(Manifest.permission.SEND_SMS) && context.packageManager.hasSystemFeature(feature)
  }

  @Suppress("DEPRECATION")
  private fun emergencyNumber(number: String): Boolean = runCatching {
    if (Build.VERSION.SDK_INT >= 29) {
      context.getSystemService(TelephonyManager::class.java)?.isEmergencyNumber(number) ?: true
    } else {
      PhoneNumberUtils.isLocalEmergencyNumber(context, number)
    }
  }.getOrDefault(true)

  override fun definition() = ModuleDefinition {
    Name("WitnessEmergency")

    Function("canSendSms") { smsAvailable() }

    Function("canCall") { granted(Manifest.permission.CALL_PHONE) }

    /** Attend le résultat d'envoi de chaque segment. L'opérateur peut encore refuser la livraison. */
    AsyncFunction("sendSms") { number: String, text: String, promise: Promise ->
      if (!smsAvailable()) {
        promise.reject("ERR_SMS_UNAVAILABLE", "Envoi de SMS indisponible sur ce téléphone.", null)
        return@AsyncFunction
      }
      val smsContext = context.applicationContext
      var receiver: BroadcastReceiver? = null
      var timeout: Runnable? = null
      var finished = false
      fun finish(status: String?, failure: Throwable? = null) {
        if (finished) return
        finished = true
        timeout?.let { handler.removeCallbacks(it) }
        receiver?.let { runCatching { smsContext.unregisterReceiver(it) } }
        if (status != null) promise.resolve(status)
        else promise.reject("ERR_SMS_FAILED", failure?.message ?: "Le réseau a refusé le SMS.", failure)
      }
      try {
        val sms = if (Build.VERSION.SDK_INT >= 31) checkNotNull(smsContext.getSystemService(SmsManager::class.java))
          else @Suppress("DEPRECATION") SmsManager.getDefault()
        val parts = sms.divideMessage(text)
        val action = "witness.emergency.SMS_SENT." + UUID.randomUUID()
        var remaining = parts.size
        var accepted = 0
        val callback = object : BroadcastReceiver() {
          override fun onReceive(ctx: Context, intent: Intent) {
            if (resultCode == Activity.RESULT_OK) accepted++
            if (--remaining == 0) {
              finish(when (accepted) {
                parts.size -> "sent"
                0 -> null
                else -> "unknown"
              })
            }
          }
        }
        if (Build.VERSION.SDK_INT >= 33) {
          smsContext.registerReceiver(callback, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
        } else {
          @Suppress("UnspecifiedRegisterReceiverFlag")
          smsContext.registerReceiver(callback, IntentFilter(action))
        }
        receiver = callback
        timeout = Runnable { finish("unknown") }.also { handler.postDelayed(it, 30_000L) }
        val sent = ArrayList(parts.indices.map { index ->
          PendingIntent.getBroadcast(
            smsContext, index, Intent(action).setPackage(smsContext.packageName),
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
          )
        })
        sms.sendMultipartTextMessage(number, null, parts, sent, null)
      } catch (error: Exception) {
        finish(null, error)
      }
    }.runOnQueue(Queues.MAIN)

    /**
     * Appelle un numéro directement, haut-parleur activé.
     * Android ne laisse pas une application appeler seule un numéro d'urgence : il ouvre alors le clavier.
     */
    Function("placeCall") { number: String, allowDialer: Boolean ->
      val address = Uri.fromParts("tel", number, null)
      val telecom = context.getSystemService(TelecomManager::class.java)
      if (telecom != null && granted(Manifest.permission.CALL_PHONE) && !emergencyNumber(number)) {
        val extras = Bundle().apply { putBoolean(TelecomManager.EXTRA_START_CALL_WITH_SPEAKERPHONE, true) }
        if (runCatching { telecom.placeCall(address, extras) }.isSuccess) return@Function "requested"
      }
      if (allowDialer && runCatching {
        context.startActivity(Intent(Intent.ACTION_DIAL, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }.isSuccess) return@Function "dialer"
      "failed"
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
