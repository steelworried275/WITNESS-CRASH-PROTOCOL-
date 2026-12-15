package witness.video

import android.content.Context
import android.media.MediaCodec
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.util.concurrent.Executors

internal object ClipStore {
  val writer = Executors.newSingleThreadExecutor()
  private val incidentPattern = Regex("[A-Za-z0-9_-]{1,64}")

  fun root(context: Context) = File(context.filesDir, "witness-clips")

  fun validateIncident(incidentId: String) {
    require(incidentPattern.matches(incidentId)) { "Identifiant d’incident invalide." }
  }

  fun file(context: Context, incidentId: String, facing: String): File {
    validateIncident(incidentId)
    return File(File(root(context), incidentId), "$facing.mp4")
  }

  fun write(
    destination: File,
    format: MediaFormat,
    orientation: Int,
    frames: List<VideoFrame>
  ) {
    require(frames.size >= 2) { "Le tampon vidéo est encore trop court." }
    if (destination.isFile) return
    val directory = checkNotNull(destination.parentFile)
    check(directory.isDirectory || directory.mkdirs()) { "Stockage vidéo indisponible." }
    val temporary = File(directory, ".${destination.name}.part")
    try {
      val muxer = MediaMuxer(temporary.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      try {
        muxer.setOrientationHint(orientation)
        val track = muxer.addTrack(format)
        muxer.start()
        val firstTimeUs = frames.first().timeUs
        val info = MediaCodec.BufferInfo()
        for (frame in frames) {
          val flags = if (frame.keyFrame) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
          info.set(0, frame.bytes.size, frame.timeUs - firstTimeUs, flags)
          muxer.writeSampleData(track, ByteBuffer.wrap(frame.bytes), info)
        }
        muxer.stop()
      } finally {
        muxer.release()
      }
      RandomAccessFile(temporary, "rw").use { it.fd.sync() }
      check(temporary.renameTo(destination)) { "Impossible de finaliser le clip." }
    } finally {
      if (temporary.exists()) temporary.delete()
    }
  }
}
