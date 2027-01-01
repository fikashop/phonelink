package expo.modules.adminscreen

import android.media.MediaCodec
import android.media.MediaFormat
import android.view.Surface
import java.nio.ByteBuffer

/**
 * MediaCodec H.264 decoder rendering to whichever TextureView surface is
 * currently attached (inline mirror box or fullscreen modal). Handles the
 * surface churn when the fullscreen modal opens/closes by reconfiguring
 * the codec onto the newly attached surface and waiting for the next
 * keyframe (the agent encoder emits I-frames every 1 second, or on demand).
 */
class H264Decoder {
  private val lock = Any()
  private val surfaces = LinkedHashSet<Surface>()
  private var activeSurface: Surface? = null
  private var codec: MediaCodec? = null
  private var generation = 0
  private var drainThread: Thread? = null

  private var sps: ByteArray? = null
  private var pps: ByteArray? = null
  private var width = 0
  private var height = 0
  private var waitingKey = true
  private var firstFrameNotified = false

  @Volatile var onFirstFrame: (() -> Unit)? = null
  @Volatile var onError: ((String) -> Unit)? = null
  val frameSizeListeners = mutableSetOf<(Int, Int) -> Unit>()

  fun attachSurface(surface: Surface) {
    synchronized(lock) {
      surfaces.add(surface)
      activeSurface = surface
      tryConfigureLocked()
    }
  }

  fun detachSurface(surface: Surface) {
    synchronized(lock) {
      val wasActive = activeSurface === surface
      surfaces.remove(surface)
      if (wasActive) {
        // Stop the codec before releasing its output surface, otherwise
        // MediaCodec can fault natively during teardown.
        releaseCodecLocked()
        activeSurface = surfaces.lastOrNull()
        try { surface.release() } catch (_: Exception) { /* already gone */ }
        if (activeSurface != null) tryConfigureLocked()
      } else {
        try { surface.release() } catch (_: Exception) { /* already gone */ }
      }
    }
  }

  fun setConfig(newSps: ByteArray?, newPps: ByteArray?, w: Int, h: Int) {
    synchronized(lock) {
      if (newSps != null) sps = newSps
      if (newPps != null) pps = newPps
      if (w > 0) width = w
      if (h > 0) height = h
      tryConfigureLocked()
    }
  }

  fun feed(accessUnit: ByteArray, isKey: Boolean, w: Int, h: Int) {
    try {
      synchronized(lock) {
        if (w > 0 && (w != width || h != height)) {
          width = w
          height = h
        }
        val (foundSps, foundPps) = extractSpsPps(accessUnit)
        if (foundSps != null) sps = foundSps
        if (foundPps != null) pps = foundPps
        if (codec == null) tryConfigureLocked()
        val dec = codec ?: return
        if (waitingKey && !isKey) return
        val idx = dec.dequeueInputBuffer(10_000)
        if (idx < 0) return
        val input = dec.getInputBuffer(idx) ?: return
        if (accessUnit.size > input.capacity()) return // oversized AU: drop, next keyframe recovers
        input.clear()
        input.put(accessUnit)
        dec.queueInputBuffer(idx, 0, accessUnit.size, System.nanoTime() / 1000, 0)
        if (isKey) waitingKey = false
      }
    } catch (e: Exception) {
      onError?.invoke(e.message ?: "decode failed")
      synchronized(lock) { releaseCodecLocked() }
    }
  }

  fun release() {
    synchronized(lock) {
      surfaces.clear()
      activeSurface = null
      sps = null
      pps = null
      width = 0
      height = 0
      releaseCodecLocked()
    }
  }

  private fun tryConfigureLocked() {
    val surface = activeSurface ?: return
    val spsBytes = sps ?: return
    val ppsBytes = pps ?: return
    if (width <= 0 || height <= 0) return
    val current = codec
    if (current != null && configuredWidth == width && configuredHeight == height && configuredSurface === surface) {
      return
    }
    releaseCodecLocked()
    try {
      val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
      format.setByteBuffer("csd-0", ByteBuffer.wrap(spsBytes))
      format.setByteBuffer("csd-1", ByteBuffer.wrap(ppsBytes))
      val decoder = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
      decoder.configure(format, surface, null, 0)
      decoder.start()
      codec = decoder
      configuredWidth = width
      configuredHeight = height
      configuredSurface = surface
      waitingKey = true
      firstFrameNotified = false
      generation++
      val gen = generation
      frameSizeListeners.toList().forEach { it(width, height) }
      val thread = Thread({ drainLoop(decoder, gen) }, "AdminH264Drain")
      thread.isDaemon = true
      drainThread = thread
      thread.start()
    } catch (e: Exception) {
      onError?.invoke(e.message ?: "decoder configure failed")
      releaseCodecLocked()
    }
  }

  private fun drainLoop(decoder: MediaCodec, gen: Int) {
    val info = MediaCodec.BufferInfo()
    while (true) {
      synchronized(lock) {
        if (gen != generation || codec !== decoder) return
      }
      try {
        val outIdx = decoder.dequeueOutputBuffer(info, 10_000)
        if (outIdx >= 0) {
          decoder.releaseOutputBuffer(outIdx, true)
          if (!firstFrameNotified) {
            firstFrameNotified = true
            onFirstFrame?.invoke()
          }
        } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          val format = decoder.outputFormat
          val w = format.getInteger(MediaFormat.KEY_WIDTH)
          val h = format.getInteger(MediaFormat.KEY_HEIGHT)
          if (w > 0 && h > 0) {
            synchronized(lock) { width = w; height = h }
            frameSizeListeners.toList().forEach { it(w, h) }
          }
        }
      } catch (_: Exception) {
        return
      }
    }
  }

  private fun releaseCodecLocked() {
    generation++
    try { drainThread?.interrupt() } catch (_: Exception) { /* ignore */ }
    drainThread = null
    try { codec?.stop() } catch (_: Exception) { /* ignore */ }
    try { codec?.release() } catch (_: Exception) { /* ignore */ }
    codec = null
    configuredSurface = null
    configuredWidth = 0
    configuredHeight = 0
    waitingKey = true
    firstFrameNotified = false
  }

  private var configuredWidth = 0
  private var configuredHeight = 0
  private var configuredSurface: Surface? = null

  companion object {
    fun extractSpsPps(bytes: ByteArray): Pair<ByteArray?, ByteArray?> {
      var sps: ByteArray? = null
      var pps: ByteArray? = null
      for ((type, data) in parseNals(bytes)) {
        if (type == 7 && sps == null) sps = data
        if (type == 8 && pps == null) pps = data
      }
      return sps to pps
    }

    fun parseNals(bytes: ByteArray): List<Pair<Int, ByteArray>> {
      val starts = mutableListOf<Pair<Int, Int>>() // index to header length
      var i = 0
      while (i + 3 < bytes.size) {
        if (bytes[i] == 0.toByte() && bytes[i + 1] == 0.toByte() && bytes[i + 2] == 0.toByte() && bytes[i + 3] == 1.toByte()) {
          starts.add(i to 4)
          i += 4
        } else if (bytes[i] == 0.toByte() && bytes[i + 1] == 0.toByte() && bytes[i + 2] == 1.toByte()) {
          starts.add(i to 3)
          i += 3
        } else {
          i += 1
        }
      }
      val units = mutableListOf<Pair<Int, ByteArray>>()
      for (s in starts.indices) {
        val (index, headerLen) = starts[s]
        val end = if (s + 1 < starts.size) starts[s + 1].first else bytes.size
        val from = index + headerLen
        if (end > from) {
          val data = bytes.copyOfRange(from, end)
          units.add((data[0].toInt() and 0x1F) to data)
        }
      }
      return units
    }
  }
}
