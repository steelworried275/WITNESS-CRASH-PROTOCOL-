package witness.video

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

class WitnessVideoModule : Module() {
  private val context get() = checkNotNull(appContext.reactContext)
  private val uploads get() = context.getSharedPreferences("witness-video-uploads", 0)

  override fun definition() = ModuleDefinition {
    Name("WitnessVideo")

    Function("newIncidentId") { UUID.randomUUID().toString() }

    AsyncFunction("getUploadStates") {
      uploads.all.mapNotNull { (id, value) -> (value as? String)?.let { id to it } }.toMap()
    }

    AsyncFunction("saveUploadState") { id: String, value: String ->
      check(uploads.edit().putString(id, value).commit()) { "File d’envoi indisponible." }
    }

    View(DashcamView::class) {
      Events("onStatus")

      AsyncFunction("startRear") { view: DashcamView, promise: Promise ->
        view.startRear(promise)
      }
      AsyncFunction("stop") { view: DashcamView, promise: Promise ->
        view.stop(promise)
      }
      AsyncFunction("preserveRear") { view: DashcamView, incidentId: String, promise: Promise ->
        view.preserveRear(incidentId, promise)
      }
      AsyncFunction("observeCabin") { view: DashcamView, samples: Int, intervalMs: Int, promise: Promise ->
        view.observeCabin(samples, intervalMs.toLong(), promise)
      }
      AsyncFunction("captureFront") {
        view: DashcamView, incidentId: String, severity: String, consent: Boolean, promise: Promise ->
        view.captureFront(incidentId, severity, consent, promise)
      }
    }
  }
}
