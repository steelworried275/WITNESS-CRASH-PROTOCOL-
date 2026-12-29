package witness.video

import android.graphics.Bitmap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * F08 : détection des visages et des yeux sur l'image de la caméra avant, sur le téléphone (ML Kit),
 * sans internet. Les images ne sont ni gardées ni envoyées : seuls des chiffres en sortent.
 */
internal object CabinWatcher {
  private val detector by lazy {
    FaceDetection.getClient(
      FaceDetectorOptions.Builder()
        .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
        .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
        .setMinFaceSize(0.12f)
        .build()
    )
  }

  /** L'aperçu peut être tourné selon le téléphone : on cherche l'orientation où des visages apparaissent. */
  private val rotations = intArrayOf(0, 270, 90, 180)

  private fun detect(bitmap: Bitmap, rotation: Int): List<Face> =
    Tasks.await(detector.process(InputImage.fromBitmap(bitmap, rotation)), 3, TimeUnit.SECONDS)

  /** Analyse une suite d'images ; renvoie { width, frames: [[{x, y, size, leftEye, rightEye, yaw, roll}]] } en JSON. */
  fun analyze(images: List<Bitmap>): String {
    var rotation: Int? = null
    var width = images.firstOrNull()?.width ?: 0
    val frames = JSONArray()
    for (image in images) {
      var faces = emptyList<Face>()
      val order = rotation?.let { intArrayOf(it) + rotations.filter { other -> other != it } } ?: rotations
      for (candidate in order) {
        faces = runCatching { detect(image, candidate) }.getOrDefault(emptyList())
        if (faces.isNotEmpty()) {
          rotation = candidate
          break
        }
      }
      if (rotation == 90 || rotation == 270) width = image.height else width = image.width
      val list = JSONArray()
      for (face in faces) {
        val box = face.boundingBox
        list.put(JSONObject().apply {
          put("x", box.exactCenterX().toDouble())
          put("y", box.exactCenterY().toDouble())
          put("size", maxOf(box.width(), box.height()).toDouble())
          face.leftEyeOpenProbability?.let { put("leftEye", it.toDouble()) }
          face.rightEyeOpenProbability?.let { put("rightEye", it.toDouble()) }
          put("yaw", face.headEulerAngleY.toDouble())
          put("roll", face.headEulerAngleZ.toDouble())
        })
      }
      frames.put(list)
      image.recycle()
    }
    return JSONObject().put("width", width).put("frames", frames).toString()
  }
}
