package witness.video

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Size
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.max

class DashcamView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private class Capture(
    val front: Boolean,
    val promise: Promise,
    val destination: File?,
    val orientation: Int
  ) {
    val buffer = VideoBuffer(if (front) FRONT_DURATION_US + 1_000_000L else WINDOW_US)
    var format: MediaFormat? = null
    var camera: CameraDevice? = null
    var session: CameraCaptureSession? = null
    var codec: MediaCodec? = null
    var input: Surface? = null
    var preview: Surface? = null
    var ready = false
    var lastStatusAt = 0L
  }

  private companion object {
    val worker = Handler(HandlerThread("WitnessCamera").apply { start() }.looper)
    const val FPS = 24
    const val BIT_RATE = 1_500_000
  }

  private val preview = TextureView(context)
  private val onStatus by EventDispatcher<Map<String, Any>>()
  private val cameras = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
  private var texture: SurfaceTexture? = null
  @Volatile private var capture: Capture? = null
  private var saving = false
  private var previewSize: Size? = null
  override val shouldUseAndroidLayout = true

  init {
    addView(preview, MATCH_PARENT, MATCH_PARENT)
    preview.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
      override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
        worker.post { texture = surface }
      }

      override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
        updatePreviewTransform()
      }

      override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

      override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
        worker.post {
          if (texture === surface) {
            interruptCapture()
            texture = null
          }
          surface.release()
        }
        return false
      }
    }
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    preview.layout(0, 0, right - left, bottom - top)
    updatePreviewTransform()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility != View.VISIBLE) worker.post { interruptCapture() }
  }

  fun startRear(promise: Promise) {
    if (windowVisibility != View.VISIBLE) {
      reject(promise, "Ouvrez l’écran caméra pour enregistrer.")
      return
    }
    val rotation = displayDegrees()
    worker.post {
      if (capture != null) {
        reject(promise, "Une session caméra est déjà active.")
      } else {
        startCapture(front = false, rotation, null, promise)
      }
    }
  }

  fun stop(promise: Promise) {
    worker.post {
      interruptCapture()
      promise.resolve(null)
    }
  }

  fun preserveRear(incidentId: String, promise: Promise) {
    worker.post {
      try {
        val destination = ClipStore.file(context, incidentId, "rear")
        if (destination.isFile) {
          promise.resolve(incidentId)
          return@post
        }
        val source = checkNotNull(capture) { "Démarrez d’abord la caméra arrière." }
        check(!source.front) { "La caméra arrière est indisponible." }
        check(!saving) { "Un clip est déjà en cours de sauvegarde." }
        save(source, destination, incidentId, promise)
      } catch (failure: Exception) {
        reject(promise, failure.message ?: "Impossible de conserver le clip arrière.")
      }
    }
  }

  fun captureFront(incidentId: String, severity: String, consent: Boolean, promise: Promise) {
    if (windowVisibility != View.VISIBLE) {
      reject(promise, "Ouvrez l’écran caméra pour enregistrer.")
      return
    }
    val rotation = displayDegrees()
    worker.post {
      try {
        require(severity == "severe" && consent) { "La caméra avant exige un incident grave et le consentement." }
        check(ClipStore.file(context, incidentId, "rear").isFile) { "Sauvegardez d’abord le clip arrière." }
        val destination = ClipStore.file(context, incidentId, "front")
        if (destination.isFile) {
          promise.resolve(incidentId)
          return@post
        }
        check(capture?.front != true && !saving) { "Une capture ou une sauvegarde est déjà en cours." }
        capture?.let(::closeCapture)
        startCapture(front = true, rotation, destination, promise)
      } catch (failure: Exception) {
        reject(promise, failure.message ?: "Impossible de lancer la caméra avant.")
      }
    }
  }

  /** Image actuelle de l'aperçu, en petit (lue sur le fil de l'interface). */
  private fun snapshot(): Bitmap? {
    var image: Bitmap? = null
    val done = CountDownLatch(1)
    post {
      try {
        if (preview.isAvailable && preview.width > 0) {
          val width = 480
          val height = max(1, width * preview.height / preview.width)
          image = preview.getBitmap(width, height)
        }
      } finally {
        done.countDown()
      }
    }
    done.await(1, TimeUnit.SECONDS)
    return image
  }

  /**
   * F08 : pendant l'enregistrement de l'habitacle, analyse `samples` images espacées de `intervalMs`
   * (visages, yeux, mouvement). Attend jusqu'à 5 s que la caméra avant soit prête.
   */
  fun observeCabin(samples: Int, intervalMs: Long, promise: Promise) {
    Thread {
      try {
        val deadline = SystemClock.uptimeMillis() + 5_000
        while (SystemClock.uptimeMillis() < deadline && capture?.let { it.front && it.ready } != true) {
          Thread.sleep(100)
        }
        check(capture?.front == true) { "Caméra avant non démarrée." }
        Thread.sleep(500) // laisse l'exposition se régler
        val images = ArrayList<Bitmap>()
        repeat(samples.coerceIn(2, 10)) { index ->
          if (index > 0) Thread.sleep(intervalMs.coerceIn(200L, 2_000L))
          snapshot()?.let(images::add)
        }
        check(images.size >= 2) { "Aperçu caméra indisponible." }
        promise.resolve(CabinWatcher.analyze(images))
      } catch (failure: Exception) {
        promise.reject("ERR_CABIN", failure.message ?: "Analyse de l’habitacle impossible.", failure)
      }
    }.apply { name = "WitnessCabin" }.start()
  }

  @SuppressLint("MissingPermission")
  private fun startCapture(front: Boolean, rotation: Int, destination: File?, promise: Promise) {
    val surfaceTexture = texture
    if (surfaceTexture == null) {
      status("idle")
      reject(promise, "Attendez que l’aperçu caméra soit prêt.")
      return
    }
    try {
      val facing = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
      val id = cameras.cameraIdList.firstOrNull {
        cameras.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == facing
      } ?: error(if (front) "Caméra avant indisponible." else "Caméra arrière indisponible.")
      val characteristics = cameras.getCameraCharacteristics(id)
      val sensor = characteristics.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
      val orientation = (sensor + (if (front) rotation else -rotation) + 360) % 360
      val source = Capture(front, promise, destination, orientation)
      capture = source
      status(if (front) "starting-front" else "starting-rear")
      startEncoder(source, characteristics, surfaceTexture)
      cameras.openCamera(id, object : CameraDevice.StateCallback() {
        override fun onOpened(camera: CameraDevice) {
          if (capture !== source) {
            camera.close()
            return
          }
          source.camera = camera
          openSession(source, camera)
        }

        override fun onDisconnected(camera: CameraDevice) {
          camera.close()
          fail(source, "La caméra a été déconnectée.")
        }

        override fun onError(camera: CameraDevice, error: Int) {
          camera.close()
          fail(source, "Erreur caméra Android ($error).")
        }
      }, worker)
      worker.postDelayed({
        if (capture === source && !source.ready) fail(source, "La caméra ne fournit aucune image.")
      }, 10_000L)
      if (front) {
        worker.postDelayed({
          if (capture === source) fail(source, "La capture avant a été interrompue.")
        }, 40_000L)
      }
    } catch (failure: Exception) {
      val message = failure.message ?: "La caméra n’a pas pu démarrer."
      val source = capture
      if (source != null) {
        fail(source, message)
      } else {
        status("idle")
        reject(promise, message)
      }
    }
  }

  private fun startEncoder(
    source: Capture,
    characteristics: CameraCharacteristics,
    surfaceTexture: SurfaceTexture
  ) {
    val streams = checkNotNull(characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP))
    val sizes = streams.getOutputSizes(MediaCodec::class.java).orEmpty().toSet()
      .intersect(streams.getOutputSizes(SurfaceTexture::class.java).orEmpty().toSet())
    val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS)
    var choice: Triple<Size, MediaFormat, String>? = null
    for (size in sizes.filter { it.width <= 1280 && it.height <= 720 }
      .sortedByDescending { it.width * it.height }) {
      val format = MediaFormat.createVideoFormat("video/avc", size.width, size.height).apply {
        setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
        setInteger(MediaFormat.KEY_FRAME_RATE, FPS)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        // Keep output in presentation order so a retained key frame can start the MP4.
        if (android.os.Build.VERSION.SDK_INT >= 29) setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
      }
      val encoder = codecs.findEncoderForFormat(format) ?: continue
      choice = Triple(size, format, encoder)
      break
    }
    val (size, format, encoder) = checkNotNull(choice) { "Aucun encodeur vidéo H.264 compatible." }
    surfaceTexture.setDefaultBufferSize(size.width, size.height)
    source.preview = Surface(surfaceTexture)
    post {
      previewSize = if (source.orientation % 180 == 0) size else Size(size.height, size.width)
      updatePreviewTransform()
    }
    val codec = MediaCodec.createByCodecName(encoder)
    source.codec = codec
    codec.setCallback(object : MediaCodec.Callback() {
      override fun onInputBufferAvailable(codec: MediaCodec, index: Int) = Unit

      override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
        if (capture !== source) return
        try {
          val frame = readFrame(codec, index, info)
          if (frame != null) onFrame(source, frame)
        } catch (failure: Exception) {
          fail(source, failure.message ?: "Erreur d’encodage vidéo.")
        }
      }

      override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {
        if (capture === source) source.format = format
      }

      override fun onError(codec: MediaCodec, error: MediaCodec.CodecException) {
        fail(source, "L’encodeur vidéo s’est arrêté.")
      }
    }, worker)
    codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    source.input = codec.createInputSurface()
    codec.start()
  }

  @Suppress("DEPRECATION")
  private fun openSession(source: Capture, camera: CameraDevice) {
    try {
      val targets = listOf(checkNotNull(source.preview), checkNotNull(source.input))
      val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
        targets.forEach(::addTarget)
      }.build()
      camera.createCaptureSession(targets, object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(session: CameraCaptureSession) {
          if (capture !== source) {
            session.close()
            return
          }
          source.session = session
          try {
            session.setRepeatingRequest(request, null, worker)
          } catch (failure: Exception) {
            fail(source, failure.message ?: "Impossible de démarrer l’enregistrement.")
          }
        }

        override fun onConfigureFailed(session: CameraCaptureSession) {
          session.close()
          fail(source, "Aperçu et encodage simultanés indisponibles sur cette caméra.")
        }
      }, worker)
    } catch (failure: Exception) {
      fail(source, failure.message ?: "Impossible de configurer la caméra.")
    }
  }

  private fun readFrame(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo): VideoFrame? {
    try {
      if (info.size == 0 || info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) return null
      val data = codec.getOutputBuffer(index) ?: return null
      data.position(info.offset)
      data.limit(info.offset + info.size)
      val bytes = ByteArray(info.size)
      data.get(bytes)
      return VideoFrame(bytes, info.presentationTimeUs, info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0)
    } finally {
      codec.releaseOutputBuffer(index, false)
    }
  }

  private fun onFrame(source: Capture, frame: VideoFrame) {
    val firstTime = source.buffer.firstTimeUs
    if (source.front && firstTime != null && frame.timeUs - firstTime >= FRONT_DURATION_US) {
      val destination = checkNotNull(source.destination)
      save(source, destination, checkNotNull(destination.parentFile).name, source.promise)
      closeCapture(source)
      status("idle")
      return
    }
    source.buffer.add(frame)
    if (source.buffer.firstTimeUs == null || source.format == null) return
    val now = SystemClock.elapsedRealtime()
    if (!source.ready || now - source.lastStatusAt >= 500L) {
      if (!source.ready && !source.front) source.promise.resolve(null)
      source.ready = true
      source.lastStatusAt = now
      status(if (source.front) "front" else "rear", source.buffer.durationUs() / 1000)
    }
  }

  private fun save(source: Capture, destination: File, incidentId: String, promise: Promise) {
    val frames = source.buffer.snapshot()
    val format = checkNotNull(source.format) { "Le tampon vidéo est en cours d’initialisation." }
    require(frames.size >= 2) { "Attendez que le tampon contienne quelques images." }
    saving = true
    ClipStore.writer.execute {
      val result = runCatching { ClipStore.write(destination, format, source.orientation, frames) }
      worker.post {
        saving = false
        result.fold(
          onSuccess = { promise.resolve(incidentId) },
          onFailure = { reject(promise, it.message ?: "Impossible d’écrire le clip vidéo.") }
        )
      }
    }
  }

  private fun fail(source: Capture, message: String) {
    if (capture !== source) return
    closeCapture(source)
    if (!source.ready || source.front) reject(source.promise, message)
    status("error", message = message)
  }

  private fun interruptCapture() {
    val source = capture ?: return
    closeCapture(source)
    if (!source.ready || source.front) reject(source.promise, "Capture interrompue.")
    status("idle")
  }

  private fun closeCapture(source: Capture) {
    capture = null
    runCatching { source.session?.close() }
    runCatching { source.camera?.close() }
    runCatching { source.codec?.stop() }
    runCatching { source.codec?.release() }
    source.input?.release()
    source.preview?.release()
  }

  private fun status(phase: String, milliseconds: Long = 0, message: String = "") {
    post { onStatus(mapOf("phase" to phase, "milliseconds" to milliseconds.toDouble(), "message" to message)) }
  }

  private fun reject(promise: Promise, message: String) {
    promise.reject("ERR_WITNESS_CAMERA", message, null)
  }

  private fun displayDegrees() = when (display?.rotation) {
    Surface.ROTATION_90 -> 90
    Surface.ROTATION_180 -> 180
    Surface.ROTATION_270 -> 270
    else -> 0
  }

  private fun updatePreviewTransform() {
    val size = previewSize ?: return
    if (width <= 0 || height <= 0) return
    val scale = max(width.toFloat() / size.width, height.toFloat() / size.height)
    preview.setTransform(Matrix().apply {
      setScale(size.width * scale / width, size.height * scale / height, width / 2f, height / 2f)
    })
  }
}
