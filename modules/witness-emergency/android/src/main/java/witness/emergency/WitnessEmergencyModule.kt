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
import android.speech.tts.TextToSpeech
import android.telephony.SmsMessage
import android.telephony.SubscriptionManager
import android.telecom.TelecomManager
import android.telephony.SmsManager
import android.media.AudioAttributes
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale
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
  private val main = Handler(Looper.getMainLooper())
  private var speech: TextToSpeech? = null
  private var speechReady = false
  private var speechRun = 0

  /**
   * SMS manager of a SIM that can send: the default SMS SIM, otherwise the default SIM.
   * Avoids failures on dual-SIM phones set to "ask every time".
   */
  private fun smsManager(): SmsManager {
    var subscription = SubscriptionManager.getDefaultSmsSubscriptionId()
    if (subscription == SubscriptionManager.INVALID_SUBSCRIPTION_ID) {
      subscription = SubscriptionManager.getDefaultSubscriptionId()
    }
    return if (Build.VERSION.SDK_INT >= 31) {
      val base = context.getSystemService(SmsManager::class.java)
      if (subscription != SubscriptionManager.INVALID_SUBSCRIPTION_ID) base.createForSubscriptionId(subscription) else base
    } else {
      @Suppress("DEPRECATION")
      if (subscription != SubscriptionManager.INVALID_SUBSCRIPTION_ID) SmsManager.getSmsManagerForSubscriptionId(subscription)
      else SmsManager.getDefault()
    }
  }

  private fun register(receiver: BroadcastReceiver, action: String) {
    if (Build.VERSION.SDK_INT >= 33) {
      context.registerReceiver(receiver, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("UnspecifiedRegisterReceiverFlag")
      context.registerReceiver(receiver, IntentFilter(action))
    }
  }

  private fun speakOnce(text: String) {
    speech?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "witness-call")
  }

  private fun granted(permission: String) =
    context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  override fun definition() = ModuleDefinition {
    Name("WitnessEmergency")

    /** Delivery reports: { id, status: "delivered" | "failed" } once the recipient's phone got the SMS. */
    Events("onSmsDelivery")

    Function("canSendSms") {
      granted(Manifest.permission.SEND_SMS) &&
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING)
    }

    Function("canCall") { granted(Manifest.permission.CALL_PHONE) }

    /**
     * Envoie un SMS (découpé si besoin) ; la promesse se résout quand le réseau l'a accepté.
     * L'accusé de réception arrive plus tard par l'événement onSmsDelivery (même id).
     */
    AsyncFunction("sendSms") { number: String, text: String, id: String, promise: Promise ->
      if (!granted(Manifest.permission.SEND_SMS)) {
        promise.reject("ERR_SMS_PERMISSION", "Autorisation d’envoyer des SMS refusée.", null)
        return@AsyncFunction
      }
      try {
        val sms = smsManager()
        val parts = sms.divideMessage(text)
        val action = "witness.emergency.SMS_SENT." + UUID.randomUUID()
        val deliveredAction = "witness.emergency.SMS_DELIVERED." + UUID.randomUUID()
        val remaining = AtomicInteger(parts.size)
        val delivered = AtomicInteger(parts.size)
        val done = AtomicBoolean(false)
        val reported = AtomicBoolean(false)
        val receiver = object : BroadcastReceiver() {
          override fun onReceive(ctx: Context, intent: Intent) {
            if (resultCode != Activity.RESULT_OK) {
              if (done.compareAndSet(false, true)) {
                runCatching { context.unregisterReceiver(this) }
                // Pas de réseau ou mode avion : un nouvel essai a du sens. Sinon (crédit épuisé,
                // refus de l'opérateur…), réessayer ne ferait que multiplier les messages de l'opérateur.
                when (resultCode) {
                  SmsManager.RESULT_ERROR_NO_SERVICE ->
                    promise.reject("ERR_SMS_NO_SERVICE", "SMS non envoyé (pas de réseau).", null)
                  SmsManager.RESULT_ERROR_RADIO_OFF ->
                    promise.reject("ERR_SMS_NO_SERVICE", "SMS non envoyé (mode avion).", null)
                  else ->
                    promise.reject("ERR_SMS_REFUSED", "SMS refusé par l’opérateur (crédit ?) : code $resultCode.", null)
                }
              }
            } else if (remaining.decrementAndGet() == 0 && done.compareAndSet(false, true)) {
              runCatching { context.unregisterReceiver(this) }
              promise.resolve(null)
            }
          }
        }
        val deliveryReceiver = object : BroadcastReceiver() {
          override fun onReceive(ctx: Context, intent: Intent) {
            val pdu = intent.getByteArrayExtra("pdu")
            val format = intent.getStringExtra("format")
            val status = pdu?.let { runCatching { SmsMessage.createFromPdu(it, format).status }.getOrNull() }
            // Statut GSM : 0x00–0x1F = remis ; 0x20–0x3F = en cours ; au-delà = échec définitif.
            if (status != null && status in 0x20..0x3F) return
            val ok = status == null || status < 0x20
            if (!ok || delivered.decrementAndGet() == 0) {
              if (reported.compareAndSet(false, true)) {
                runCatching { context.unregisterReceiver(this) }
                sendEvent("onSmsDelivery", mapOf("id" to id, "status" to if (ok) "delivered" else "failed"))
              }
            }
          }
        }
        register(receiver, action)
        register(deliveryReceiver, deliveredAction)
        // Sans accusé de réception après 15 minutes, on arrête d'écouter.
        main.postDelayed({ if (reported.compareAndSet(false, true)) runCatching { context.unregisterReceiver(deliveryReceiver) } }, 900_000L)
        val flags = PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
        val base = (System.nanoTime() and 0xFFFFFF).toInt() * 8
        val sent = ArrayList(parts.indices.map { index ->
          PendingIntent.getBroadcast(context, base + index, Intent(action).setPackage(context.packageName), flags)
        })
        val deliveries = ArrayList(parts.indices.map { index ->
          PendingIntent.getBroadcast(
            context, base + 4 + index, Intent(deliveredAction).setPackage(context.packageName),
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_MUTABLE,
          )
        })
        sms.sendMultipartTextMessage(number, null, parts, sent, deliveries)
      } catch (error: Exception) {
        promise.reject("ERR_SMS_FAILED", error.message ?: "SMS non envoyé.", error)
      }
    }

    /**
     * Message vocal pendant l'appel automatique, sur le haut-parleur : Android ne permet pas
     * à une application d'injecter du son dans un appel, le micro du téléphone le capte.
     */
    Function("speakDuringCall") { text: String, delayMs: Int, repeatMs: Int, times: Int ->
      val run = ++speechRun
      fun schedule(left: Int, wait: Long) {
        if (left <= 0) return
        main.postDelayed({
          if (run != speechRun) return@postDelayed
          if (speechReady) speakOnce(text)
          schedule(left - 1, repeatMs.toLong())
        }, wait)
      }
      if (speech == null) {
        speech = TextToSpeech(context) { status ->
          speechReady = status == TextToSpeech.SUCCESS
          if (speechReady) {
            speech?.setLanguage(Locale.FRANCE)
            speech?.setAudioAttributes(
              AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            )
          }
        }
      }
      schedule(times, delayMs.toLong())
    }

    Function("stopSpeaking") {
      speechRun++
      speech?.stop()
    }

    OnDestroy {
      speechRun++
      speech?.shutdown()
      speech = null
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
