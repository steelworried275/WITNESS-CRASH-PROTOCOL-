package witness.video

internal const val WINDOW_US = 60_000_000L
internal const val FRONT_DURATION_US = 25_000_000L
private const val MAX_BUFFER_BYTES = 32 * 1024 * 1024

internal data class VideoFrame(val bytes: ByteArray, val timeUs: Long, val keyFrame: Boolean)

/** A GOP begins with a frame that can be decoded without any earlier data. */
internal class VideoBuffer(private val windowUs: Long) {
  private data class Gop(val startUs: Long, val frames: MutableList<VideoFrame>, var bytes: Int)

  private val groups = ArrayDeque<Gop>()
  private var bytes = 0
  private var lastTimeUs = Long.MIN_VALUE
  val firstTimeUs get() = groups.firstOrNull()?.startUs

  fun add(frame: VideoFrame) {
    if (frame.timeUs <= lastTimeUs || (groups.isEmpty() && !frame.keyFrame)) return
    if (frame.keyFrame) groups.addLast(Gop(frame.timeUs, mutableListOf(), 0))
    val group = groups.last()
    group.frames.add(frame)
    group.bytes += frame.bytes.size
    bytes += frame.bytes.size
    lastTimeUs = frame.timeUs

    val cutoff = frame.timeUs - windowUs
    while (groups.size > 1 && groups[1].startUs <= cutoff) removeFirst()
    while (bytes > MAX_BUFFER_BYTES) removeFirst()
  }

  fun durationUs(): Long = firstTimeUs?.let { (lastTimeUs - it).coerceAtMost(windowUs) } ?: 0

  fun snapshot(): List<VideoFrame> {
    val cutoff = lastTimeUs - windowUs
    return groups.asSequence().dropWhile { it.startUs < cutoff }.flatMap { it.frames }.toList()
  }

  private fun removeFirst() {
    bytes -= groups.removeFirst().bytes
  }
}
