package expo.modules.phonelink

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.ImageReader
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.util.Base64
import android.util.DisplayMetrics
import android.util.Log
import android.view.Surface
import android.view.WindowManager
import androidx.core.content.ContextCompat
import javax.crypto.spec.SecretKeySpec
import okio.ByteString.Companion.toByteString
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit

private fun websocketHost(raw: String): String {
  var host = raw.trim()
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.substring(1, host.length - 1)
  }
  if (!host.contains(":")) return host
  return "[${host.replace(Regex("%(?!25)"), "%25")}]"
}

/**
 * Captures the real display through MediaProjection and streams JPEG frames to
 * the PhoneLink relay at ws://<pc>:<port>/screen.
 *
 * Runs as a foreground service so capture continues while the app is in the
 * background. The Android 14+ requirement to start a mediaProjection foreground
 * service before creating a VirtualDisplay is handled here.
 */
class ScreenCaptureService : Service() {
  companion object {
    const val ACTION_STOP = "expo.modules.phonelink.STOP_SCREEN"
    const val EXTRA_RESULT_CODE = "resultCode"
    const val EXTRA_RESULT_DATA = "resultData"
    const val EXTRA_WS_URL = "wsUrl"
    const val EXTRA_HOST = "host"
    const val EXTRA_PORT = "port"
    const val EXTRA_WIDTH = "width"
    const val EXTRA_FPS = "fps"
    const val EXTRA_QUALITY = "quality"
    const val EXTRA_AUDIO = "audio"
    const val EXTRA_H264 = "h264"

    private const val CHANNEL_ID = "phonelink_screen"
    private const val NOTIFICATION_ID = 4201
    private const val RECONNECT_DELAY_MS = 3000L
    private const val MAX_QUEUED_BYTES = 2_000_000L
    private const val AUDIO_SAMPLE_RATE = 48000
    private const val AUDIO_CHANNELS = 2
    private const val AUDIO_CHUNK_MS = 20

    @Volatile var instance: ScreenCaptureService? = null
      private set

    @Volatile var running = false
      private set

    @Volatile var captureWidth = 0
      private set

    @Volatile var captureHeight = 0
      private set

    @Volatile var screenWidth = 0
      private set

    @Volatile var screenHeight = 0
      private set

    @Volatile var targetFps = 8
      private set

    @Volatile var jpegQuality = 70
      private set

    @Volatile var audioEnabled = false
      private set

    @Volatile var audioCodecName = "pcm16"

    fun audioStatus(): Map<String, Any?> = mapOf(
      "supported" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q),
      "enabled" to audioEnabled,
      "sampleRate" to AUDIO_SAMPLE_RATE,
      "channels" to AUDIO_CHANNELS,
      "encoding" to audioCodecName
    )
  }

  private var projection: MediaProjection? = null
  private var virtualDisplay: VirtualDisplay? = null
  private var imageReader: ImageReader? = null
  private var captureThread: HandlerThread? = null
  private var captureHandler: Handler? = null
  private var audioRecord: AudioRecord? = null
  private var audioThread: HandlerThread? = null
  private var audioHandler: Handler? = null
  private var audioSequence = 0L
  private var opusEncoder: MediaCodec? = null
  private var opusHead: ByteArray? = null

  // End-to-end encryption state (see ScreenCrypto). Set only after a browser
  // handshake (e2e_hello) completes; while set, frames/audio are NEVER sent
  // in plaintext. Cleared when the screen socket drops.
  @Volatile private var e2eKey: SecretKeySpec? = null
  @Volatile private var e2eSessionId: String? = null
  @Volatile private var e2ePeerPub: String? = null
  @Volatile private var e2eKeyPair: java.security.KeyPair? = null
  @Volatile private var e2eBinary = false
  private var frameSequence = 0L

  // Adaptive streaming + stats (see updateAdaptive / streamStats).
  @Volatile private var adaptiveFps = 0 // 0 = use targetFps
  @Volatile private var adaptiveQuality = 0 // 0 = use jpegQuality
  private var statFramesSent = 0L
  private var statFramesDropped = 0L
  private var statDupSkipped = 0L
  private var statBytesSent = 0L
  private var statEncodeMsTotal = 0L
  private var lastSentHash = 0L
  private var lastSentAtMs = 0L
  private var reusableBitmap: Bitmap? = null
  private val reusableOutput = ByteArrayOutputStream()

  // H.264 hardware encode path (Wave 2). When h264Mode is on, the virtual
  // display feeds a MediaCodec surface encoder instead of ImageReader/JPEG.
  // h264Requested is the session intent (from the start command);
  // h264Mode reflects whether the encoder actually started for the current
  // display, so one failed configure does not latch JPEG for the session.
  @Volatile private var h264Mode = false
  @Volatile private var h264Requested = false
  private var encoder: MediaCodec? = null
  private var encoderSurface: Surface? = null
  private var encoderThread: HandlerThread? = null
  private var encoderHandler: Handler? = null
  private var currentBitrate = 0

  private val audioRunnable = object : Runnable {
    override fun run() {
      val record = audioRecord
      if (shuttingDown || record == null || record.state != AudioRecord.STATE_INITIALIZED) return
      val buffer = ByteArray(audioChunkBytes())
      val read = try {
        record.read(buffer, 0, buffer.size, AudioRecord.READ_BLOCKING)
      } catch (_: Exception) {
        -1
      }
      if (read > 0) {
        val pcm = buffer.copyOf(read)
        if (opusEncoder != null) {
          val packets = encodePcmToOpus(pcm)
          if (packets.isNotEmpty()) {
            for (packet in packets) sendAudio(packet)
          } else if (opusEncoder == null) {
            sendAudio(pcm) // encoder died mid-chunk: PCM fallback for this chunk
          }
        } else {
          sendAudio(pcm)
        }
      }
      if (!shuttingDown) audioHandler?.post(this)
    }
  }

  private var socket: WebSocket? = null
  private var socketUrl = ""
  private var reconnectScheduled = false
  private var lastFrameAt = 0L
  private var shuttingDown = false

  private val httpClient = OkHttpClient.Builder()
    .connectTimeout(5, TimeUnit.SECONDS)
    .pingInterval(20, TimeUnit.SECONDS)
    .build()

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (running) return START_STICKY

    val explicitUrl = intent?.getStringExtra(EXTRA_WS_URL)?.takeIf { it.isNotBlank() }
    val resolvedUrl = if (explicitUrl != null) {
      explicitUrl
    } else {
      val host = intent?.getStringExtra(EXTRA_HOST)?.takeIf { it.isNotBlank() } ?: run {
        stopSelf()
        return START_NOT_STICKY
      }
      val port = intent.getIntExtra(EXTRA_PORT, 0)
      if (port <= 0) {
        stopSelf()
        return START_NOT_STICKY
      }
      "ws://${websocketHost(host)}:$port/screen"
    }
    val resultCode = intent!!.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
    val resultData = parcelableIntent(intent, EXTRA_RESULT_DATA) ?: run {
      stopSelf()
      return START_NOT_STICKY
    }
    if (resultCode != Activity.RESULT_OK) {
      stopSelf()
      return START_NOT_STICKY
    }

    targetFps = intent.getIntExtra(EXTRA_FPS, 8).coerceIn(1, 30)
    jpegQuality = intent.getIntExtra(EXTRA_QUALITY, 70).coerceIn(20, 95)
    val requestedWidth = intent.getIntExtra(EXTRA_WIDTH, 720)
    val wantAudio = intent.getBooleanExtra(EXTRA_AUDIO, false)
    h264Mode = intent.getBooleanExtra(EXTRA_H264, false)
    h264Requested = h264Mode

    createNotificationChannel()
    startInForeground()

    socketUrl = resolvedUrl
    openSocket()

    return try {
      startProjection(resultCode, resultData, requestedWidth)
      if (wantAudio) startAudio()
      running = true
      START_STICKY
    } catch (e: Exception) {
      cleanup()
      stopSelf()
      START_NOT_STICKY
    }
  }

  fun applyOptions(width: Int, fps: Int, quality: Int): Boolean {
    jpegQuality = quality.coerceIn(20, 95)
    targetFps = fps.coerceIn(1, 30)
    if (h264Mode) {
      updateEncoderBitrate()
      if (width <= 0 || width == captureWidth) return true
      return try {
        restartVirtualDisplay(width)
        true
      } catch (_: Exception) {
        false
      }
    }
    if (width <= 0 || width == captureWidth) return true
    return try {
      restartVirtualDisplay(width)
      true
    } catch (_: Exception) {
      false
    }
  }

  override fun onDestroy() {
    cleanup()
    super.onDestroy()
  }

  private fun startProjection(resultCode: Int, resultData: Intent, requestedWidth: Int) {
    val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    projection = manager.getMediaProjection(resultCode, resultData)

    val metrics = DisplayMetrics()
    @Suppress("DEPRECATION")
    val display = (getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
    @Suppress("DEPRECATION")
    display.getRealMetrics(metrics)
    screenWidth = metrics.widthPixels
    screenHeight = metrics.heightPixels

    var width = requestedWidth.coerceIn(240, maxOf(240, screenWidth))
    captureHeight = (screenHeight.toFloat() * width / screenWidth).toInt().coerceAtLeast(1)
    if (h264Mode) {
      // H.264 macroblocks require even dimensions.
      if (width % 2 == 1) width -= 1
      if (captureHeight % 2 == 1) captureHeight -= 1
    }
    captureWidth = width

    captureThread = HandlerThread("PhoneLinkScreen").also { it.start() }
    captureHandler = Handler(captureThread!!.looper)

    projection?.registerCallback(object : MediaProjection.Callback() {
      override fun onStop() {
        stopSelf()
      }
    }, captureHandler)

    createVirtualDisplay(width, captureHeight, metrics.densityDpi)
  }

  private fun createVirtualDisplay(width: Int, height: Int, densityDpi: Int) {
    var surface: Surface? = null
    if (h264Requested) {
      try {
        startEncoder(width, height)
        h264Mode = true
        surface = encoderSurface
      } catch (e: Exception) {
        Log.w("PhoneLink", "H264 encoder unavailable, falling back to JPEG", e)
        stopEncoder()
        // Active mode falls back for this display only; h264Requested
        // stays set so the next display restart retries the encoder.
        h264Mode = false
        surface = null
      }
    }
    if (surface == null) {
      val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
      imageReader = reader
      reader.setOnImageAvailableListener({ source -> handleFrame(source) }, captureHandler)
      surface = reader.surface
    }
    virtualDisplay = projection?.createVirtualDisplay(
      "PhoneLinkScreen",
      width,
      height,
      densityDpi,
      DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
      surface,
      null,
      captureHandler
    )
  }

  private fun restartVirtualDisplay(width: Int) {
    captureWidth = width.coerceIn(240, maxOf(240, screenWidth))
    captureHeight = (screenHeight.toFloat() * captureWidth / screenWidth).toInt().coerceAtLeast(1)
    if (h264Mode) {
      if (captureWidth % 2 == 1) captureWidth -= 1
      if (captureHeight % 2 == 1) captureHeight -= 1
    }
    virtualDisplay?.release()
    virtualDisplay = null
    stopEncoder()
    imageReader?.close()
    imageReader = null
    val metrics = resources.displayMetrics
    createVirtualDisplay(captureWidth, captureHeight, metrics.densityDpi)
  }

  private fun audioChunkBytes(): Int =
    AUDIO_SAMPLE_RATE * AUDIO_CHANNELS * 2 * AUDIO_CHUNK_MS / 1000

  private fun startAudio() {
    audioEnabled = false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      return
    }
    val source = projection ?: return

    try {
      val config = AudioPlaybackCaptureConfiguration.Builder(source)
        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
        .addMatchingUsage(AudioAttributes.USAGE_GAME)
        .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
        .build()
      val format = AudioFormat.Builder()
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setSampleRate(AUDIO_SAMPLE_RATE)
        .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
        .build()
      val minBuffer = AudioRecord.getMinBufferSize(
        AUDIO_SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_STEREO,
        AudioFormat.ENCODING_PCM_16BIT,
      )
      val record = AudioRecord.Builder()
        .setAudioFormat(format)
        .setAudioPlaybackCaptureConfig(config)
        .setBufferSizeInBytes(maxOf(minBuffer, audioChunkBytes() * 4))
        .build()
      if (record.state != AudioRecord.STATE_INITIALIZED) {
        record.release()
        return
      }

      audioRecord = record
      audioThread = HandlerThread("PhoneLinkAudio").also { it.start() }
      audioHandler = Handler(audioThread!!.looper)
      initOpusEncoder()
      record.startRecording()
      audioEnabled = true
      audioHandler?.post(audioRunnable)
    } catch (_: Exception) {
      audioEnabled = false
      cleanupAudio()
    }
  }

  // Some OMX Opus encoders (Samsung) return csd-0 as a multi-section blob
  // ("AOpusHEADR"... "OpusDLY"... "OpusPRL"...) with the standard 19-byte
  // OpusHead embedded. WebCodecs descriptions and stock Android decoders
  // require the bare 19-byte OpusHead, so extract/synthesize it here.
  private fun normalizeOpusHead(csd: ByteArray): ByteArray {
    val magic = "OpusHead".toByteArray(Charsets.US_ASCII)
    var idx = -1
    if (csd.size >= magic.size) {
      var i = 0
      while (i <= csd.size - magic.size && idx < 0) {
        var match = true
        for (j in magic.indices) {
          if (csd[i + j] != magic[j]) { match = false; break }
        }
        if (match) idx = i
        i += 1
      }
    }
    if (idx >= 0 && csd.size - idx >= 19) return csd.copyOfRange(idx, idx + 19)
    if (csd.size == 19) return csd
    val head = ByteArray(19)
    System.arraycopy(magic, 0, head, 0, magic.size)
    head[8] = 1
    head[9] = AUDIO_CHANNELS.toByte()
    head[12] = (AUDIO_SAMPLE_RATE and 0xFF).toByte()
    head[13] = ((AUDIO_SAMPLE_RATE shr 8) and 0xFF).toByte()
    head[14] = ((AUDIO_SAMPLE_RATE shr 16) and 0xFF).toByte()
    head[15] = ((AUDIO_SAMPLE_RATE shr 24) and 0xFF).toByte()
    return head
  }

  private fun initOpusEncoder() {
    try {
      val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
      val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, AUDIO_SAMPLE_RATE, AUDIO_CHANNELS).apply {
        setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
      }
      encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      encoder.start()
      opusEncoder = encoder
      try {
        val csd = encoder.outputFormat.getByteBuffer("csd-0")
        if (csd != null) {
          csd.rewind()
          opusHead = normalizeOpusHead(ByteArray(csd.remaining()).also { csd.get(it) })
        }
      } catch (_: Exception) {
        // OpusHead may only arrive via the first output buffer's format.
      }
      audioCodecName = "opus"
    } catch (_: Exception) {
      try { opusEncoder?.release() } catch (_: Exception) { /* ignore */ }
      opusEncoder = null
      opusHead = null
      audioCodecName = "pcm16"
    }
  }

  private fun encodePcmToOpus(pcm: ByteArray): List<ByteArray> {
    val enc = opusEncoder ?: return emptyList()
    val out = mutableListOf<ByteArray>()
    try {
      val inIdx = enc.dequeueInputBuffer(0)
      if (inIdx >= 0) {
        val buf = enc.getInputBuffer(inIdx)!!
        buf.clear()
        val n = minOf(pcm.size, buf.capacity())
        buf.put(pcm, 0, n)
        enc.queueInputBuffer(inIdx, 0, n, System.nanoTime() / 1000, 0)
      }
      val info = MediaCodec.BufferInfo()
      while (true) {
        val outIdx = enc.dequeueOutputBuffer(info, 0)
        if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          try {
            val csd = enc.outputFormat.getByteBuffer("csd-0")
            if (csd != null) {
              csd.rewind()
              opusHead = normalizeOpusHead(ByteArray(csd.remaining()).also { csd.get(it) })
            }
          } catch (_: Exception) { /* ignore */ }
          continue
        }
        if (outIdx < 0) break
        val ob = enc.getOutputBuffer(outIdx)
        if (ob != null && info.size > 0 && (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
          val bytes = ByteArray(info.size)
          ob.position(info.offset)
          ob.get(bytes)
          out.add(bytes)
        }
        enc.releaseOutputBuffer(outIdx, false)
      }
    } catch (_: Exception) {
      // Encoder died mid-stream: fall back to raw PCM from the next chunk.
      try { opusEncoder?.stop() } catch (_: Exception) { /* ignore */ }
      try { opusEncoder?.release() } catch (_: Exception) { /* ignore */ }
      opusEncoder = null
      opusHead = null
      audioCodecName = "pcm16"
    }
    return out
  }

  private fun clearE2E() {
    e2eKey = null
    e2eSessionId = null
    e2ePeerPub = null
    e2eKeyPair = null
    e2eBinary = false
  }

  fun streamStats(): Map<String, Any?> = mapOf(
    "framesSent" to statFramesSent,
    "framesDropped" to statFramesDropped,
    "dupSkipped" to statDupSkipped,
    "bytesSent" to statBytesSent,
    "encodeMsAvg" to if (statFramesSent > 0) statEncodeMsTotal / statFramesSent else 0L,
    "fps" to (adaptiveFps.takeIf { it > 0 } ?: targetFps),
    "quality" to (adaptiveQuality.takeIf { it > 0 } ?: jpegQuality),
    "queueBytes" to (socket?.queueSize() ?: 0L),
    "h264" to h264Mode,
  )

  /** Local adaptive loop: step quality/fps down under socket pressure, back up when clear. */
  private fun updateAdaptive(queueBytes: Long) {
    when {
      queueBytes > 1_000_000L -> { adaptiveFps = minOf(targetFps, 10); adaptiveQuality = minOf(jpegQuality, 45) }
      queueBytes > 512_000L -> { adaptiveFps = minOf(targetFps, 15); adaptiveQuality = minOf(jpegQuality, 55) }
      queueBytes > 128_000L -> { adaptiveFps = targetFps; adaptiveQuality = minOf(jpegQuality, 62) }
      else -> { adaptiveFps = 0; adaptiveQuality = 0 }
    }
    if (h264Mode) updateEncoderBitrate()
  }

  private fun baseBitrate(): Int {
    val px = maxOf(1, captureWidth) * maxOf(1, captureHeight)
    // scrcpy-style headroom: the old 3 Mbps cap starved 720p+ streams.
    return (px.toDouble() * targetFps.coerceAtLeast(1) * 0.18).toInt().coerceIn(400_000, 8_000_000)
  }

  private var lastBitrateFactor = -1.0

  private fun updateEncoderBitrate() {
    val enc = encoder ?: return
    val factor = when (adaptiveQuality.takeIf { it > 0 } ?: jpegQuality) {
      45 -> 0.45
      55 -> 0.65
      62 -> 0.85
      else -> 1.0
    }
    // MediaCodec.setParameters can stall the encoder pipeline (~100ms on
    // some SoCs). The adaptive tier flaps around the 128KB queue threshold
    // during motion, which previously called it on nearly every frame and
    // capped output at ~7fps regardless of target. Only re-apply when the
    // tier actually changes, with a wider hysteresis band.
    if (factor == lastBitrateFactor) return
    lastBitrateFactor = factor
    val target = (baseBitrate() * factor).toInt().coerceAtLeast(200_000)
    if (currentBitrate > 0 && kotlin.math.abs(target - currentBitrate) < currentBitrate * 0.25) return
    try {
      val params = android.os.Bundle()
      params.putInt(MediaFormat.KEY_BIT_RATE, target)
      enc.setParameters(params)
      currentBitrate = target
    } catch (_: Exception) {
      lastBitrateFactor = -1.0
      // Some encoders reject runtime bitrate changes; initial bitrate stands.
    }
  }

  private var pendingH264Config: ByteArray? = null

  private fun sendH264Config(configBytes: ByteArray) {
    // Always retain the latest config: a later E2E session needs it resent
    // on handshake (the original emission went to the previous viewer).
    pendingH264Config = configBytes
    val current = socket ?: return
    val key = e2eKey
    val sid = e2eSessionId
    if (key == null || sid == null) {
      return
    }
    try {
      val enc = ScreenCrypto.encrypt(key, ScreenCrypto.aad("h264cfg", sid, 0L), configBytes)
      val header = JSONObject()
        .put("sessionId", sid)
        .put("seq", 0)
        .put("enc", "aes-gcm-p256")
        .put("h264", true)
        .put("config", true)
        .put("width", captureWidth)
        .put("height", captureHeight)
        .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
      val packet = binaryPacket(3, header, enc.data)
      current.send(packet.toByteString())
      statBytesSent += packet.size
    } catch (_: Exception) {
      // Config will be in-band on the next keyframe; browser can recover.
    }
  }

  /**
   * Force the next encoder output to be a keyframe and resend SPS/PPS so a
   * (re)joining or stalled receiver can resync immediately instead of
   * waiting out the GOP. Safe to call from any thread while running.
   */
  fun requestKeyframe() {
    val enc = encoder ?: return
    try {
      val params = android.os.Bundle().apply {
        putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
      }
      enc.setParameters(params)
    } catch (_: Exception) { /* best effort — next GOP keyframe still resyncs */ }
    pendingH264Config?.let { sendH264Config(it) }
  }

  private fun sendH264Frame(bytes: ByteArray, isKey: Boolean, ptsUs: Long) {
    val current = socket ?: return
    if (current.queueSize() > MAX_QUEUED_BYTES) { statFramesDropped++; return }
    // Backlog shedding (scrcpy-style): under queue pressure drop delta
    // frames instead of letting latency grow; keyframes always go through
    // so the receiver resyncs at the next keyframe (<=1s away).
    if (!isKey && current.queueSize() > 512_000L) { statFramesDropped++; return }
    val key = e2eKey
    val sid = e2eSessionId
    if (key == null || sid == null) {
      // Never send plaintext video; wait for the negotiated session.
      statFramesDropped++
      return
    }
    val seq = frameSequence++
    try {
      val enc = ScreenCrypto.encrypt(key, ScreenCrypto.aad("frame", sid, seq), bytes)
      if (e2eBinary) {
        val header = JSONObject()
          .put("sessionId", sid)
          .put("seq", seq)
          .put("enc", "aes-gcm-p256")
          .put("h264", true)
          .put("key", isKey)
          .put("pts", ptsUs)
          .put("width", captureWidth)
          .put("height", captureHeight)
          .put("at", System.currentTimeMillis())
          .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
        val packet = binaryPacket(1, header, enc.data)
        current.send(packet.toByteString())
        statBytesSent += packet.size
      } else {
        val payload = JSONObject()
          .put("t", "frame_enc")
          .put("sessionId", sid)
          .put("seq", seq)
          .put("enc", "aes-gcm-p256")
          .put("h264", true)
          .put("key", isKey)
          .put("pts", ptsUs)
          .put("width", captureWidth)
          .put("height", captureHeight)
          .put("at", System.currentTimeMillis())
          .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
          .put("data", Base64.encodeToString(enc.data, Base64.NO_WRAP))
          .toString()
        statBytesSent += payload.length
        current.send(payload)
      }
      statFramesSent++
    } catch (_: Exception) {
      statFramesDropped++
    }
    updateAdaptive(current.queueSize())
  }

  private fun startEncoder(width: Int, height: Int) {
    val bitrate = baseBitrate()
    val fps = targetFps.coerceAtLeast(1)
    // Repeat the previous frame when the surface is static (scrcpy parity):
    // without this the encoder only emits on pixel changes, so achieved
    // fps collapses to the content-change rate regardless of target fps.
    // Interval follows the target fps exactly (repeats are near-free for
    // the encoder: mostly skipped macroblocks), so 30fps targets actually
    // emit 30fps and 2fps targets stay cheap.
    val repeatAfterUs = maxOf(5_000L, 1_000_000L / fps)

    fun buildFormat(profile: Int, level: Int): MediaFormat =
      MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
        setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        setInteger(MediaFormat.KEY_FRAME_RATE, fps)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR)
        setInteger(MediaFormat.KEY_PROFILE, profile)
        setInteger(MediaFormat.KEY_LEVEL, level)
        // Realtime/low-latency encoder mode where the codec honours it
        // (ignored harmlessly where unsupported).
        try { setInteger(MediaFormat.KEY_LATENCY, 0) } catch (_: Exception) { /* ignore */ }
        // Prepend SPS/PPS to every sync frame so a receiver joining or
        // resyncing mid-stream can configure its decoder from the IDR alone.
        try { setInteger("prepend-header-to-sync-frames", 1) } catch (_: Exception) { /* ignore */ }
        setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, repeatAfterUs)
      }

    // Prefer High profile; fall back to the previous Baseline L3.1 config
    // on encoders that reject it. Large frames (e.g. 1080x2220 phones at
    // "1080p" width) exceed L4.1 macroblock limits, so try L5.1 first
    // there. Any failure here propagates to createVirtualDisplay's JPEG
    // fallback for this display only.
    val high41 = MediaCodecInfo.CodecProfileLevel.AVCProfileHigh to MediaCodecInfo.CodecProfileLevel.AVCLevel41
    val high51 = MediaCodecInfo.CodecProfileLevel.AVCProfileHigh to MediaCodecInfo.CodecProfileLevel.AVCLevel51
    val baseline31 = MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline to MediaCodecInfo.CodecProfileLevel.AVCLevel31
    val attempts = if (width.toLong() * height.toLong() > 1920L * 1080L) {
      listOf(high51, high41, baseline31)
    } else {
      listOf(high41, high51, baseline31)
    }
    var lastError: Exception? = null
    var codec: MediaCodec? = null
    for ((profile, level) in attempts) {
      var candidate: MediaCodec? = null
      try {
        candidate = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        candidate.configure(buildFormat(profile, level), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec = candidate
        break
      } catch (e: Exception) {
        lastError = e
        try { candidate?.release() } catch (_: Exception) { /* ignore */ }
      }
    }
    val started = codec ?: throw (lastError ?: IllegalStateException("no H.264 encoder available"))
    encoderSurface = started.createInputSurface()
    encoder = started
    currentBitrate = bitrate
    lastBitrateFactor = 1.0
    encoderThread = HandlerThread("PhoneLinkH264").also { it.start() }
    encoderHandler = Handler(encoderThread!!.looper)
    // Async callback mode: output buffers are delivered the moment the
    // encoder produces them, instead of a 10ms dequeue polling loop that
    // adds up to a frame of latency. Surface input needs no input buffers.
    started.setCallback(object : MediaCodec.Callback() {
      override fun onInputBufferAvailable(codec: MediaCodec, index: Int) {
        // Surface-fed encoder: nothing to queue manually.
      }

      override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {
        // SPS/PPS arrives as a BUFFER_FLAG_CODEC_CONFIG output buffer.
      }

      override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
        // Transient: wedged frames surface as gaps; the next keyframe (<=1s)
        // resyncs receivers. Avoid killing the stream on a single error.
      }

      override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
        if (shuttingDown) {
          try { codec.releaseOutputBuffer(index, false) } catch (_: Exception) { /* ignore */ }
          return
        }
        try {
          val outBuf = codec.getOutputBuffer(index)
          if (outBuf != null && info.size > 0) {
            val bytes = ByteArray(info.size)
            outBuf.position(info.offset)
            outBuf.get(bytes)
            val flags = info.flags
            if (flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
              sendH264Config(bytes)
            } else {
              val encodeStart = SystemClock.elapsedRealtime()
              sendH264Frame(bytes, flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0, info.presentationTimeUs)
              statEncodeMsTotal += SystemClock.elapsedRealtime() - encodeStart
            }
          }
        } catch (_: Exception) {
          // Transient encoder errors: drop this buffer, stream continues.
        } finally {
          try { codec.releaseOutputBuffer(index, false) } catch (_: Exception) { /* ignore */ }
        }
      }
    }, encoderHandler)
    started.start()
  }

  private fun stopEncoder() {
    try { encoder?.stop() } catch (_: Exception) { /* ignore */ }
    try { encoder?.release() } catch (_: Exception) { /* ignore */ }
    encoder = null
    try { encoderSurface?.release() } catch (_: Exception) { /* ignore */ }
    encoderSurface = null
    encoderThread?.quitSafely()
    encoderThread = null
    encoderHandler = null
    currentBitrate = 0
  }

  /** Binary v2 framing: [kind u8][headerLen u16be][header JSON][ciphertext]. */
  private fun binaryPacket(kind: Int, header: JSONObject, cipher: ByteArray): ByteArray {
    val headerBytes = header.toString().toByteArray(Charsets.UTF_8)
    require(headerBytes.size <= 0xFFFF)
    val out = ByteArray(3 + headerBytes.size + cipher.size)
    out[0] = kind.toByte()
    out[1] = (headerBytes.size ushr 8).toByte()
    out[2] = headerBytes.size.toByte()
    System.arraycopy(headerBytes, 0, out, 3, headerBytes.size)
    System.arraycopy(cipher, 0, out, 3 + headerBytes.size, cipher.size)
    return out
  }

  /**
   * Exact hash over every visible pixel byte (row-stride aware; buffer
   * padding excluded). Any single-pixel change flips the hash — the previous
   * ~1,024-byte strided sample could miss small changes entirely (touch
   * ripples, carets, small badges) and leave the mirror looking frozen.
   * Processed in 4-byte chunks so the cost stays a few ms at 720p, far
   * cheaper than the JPEG encode a skip saves.
   */
  private fun frameHash(plane: android.media.Image.Plane, width: Int, height: Int): Long {
    val buf = plane.buffer.duplicate()
    buf.rewind()
    var hash = -3750763034362895579L // FNV offset basis
    hash = hash xor (width.toLong() shl 32 or height.toLong())
    val pixelStride = plane.pixelStride
    if (pixelStride <= 0 || plane.rowStride <= 0) return hash
    val rowBytes = width * pixelStride
    val limit = buf.remaining()
    var rowStart = 0
    var row = 0
    while (row < height && rowStart + rowBytes <= limit) {
      val rowEnd = rowStart + rowBytes
      var i = rowStart
      while (i + 4 <= rowEnd) {
        hash = hash xor (buf.getInt(i).toLong() and 0xFFFF_FFFFL)
        hash *= 1099511628211L // FNV prime
        i += 4
      }
      while (i < rowEnd) {
        hash = hash xor (buf.get(i).toLong() and 0xFF)
        hash *= 1099511628211L
        i += 1
      }
      rowStart += plane.rowStride
      row += 1
    }
    return hash
  }

  private fun handleE2EHello(webSocket: WebSocket, msg: JSONObject) {
    val sessionId = msg.optString("sessionId").takeIf { it.isNotBlank() && it.length <= 128 } ?: return
    val peerPub = msg.optString("pub").takeIf { it.isNotBlank() && it.length <= 256 } ?: return
    val wantBinary = msg.optBoolean("bin", false)
    try {
      // Idempotent hello: a repeat of the current session+peer re-acks with
      // the EXISTING keypair instead of rotating the epoch under the viewer.
      val existingPair = e2eKeyPair
      if (e2eKey != null && e2eSessionId == sessionId && e2ePeerPub == peerPub && existingPair != null) {
        e2eBinary = wantBinary
        webSocket.send(
          JSONObject()
            .put("t", "e2e_ack")
            .put("sessionId", sessionId)
            .put("pub", ScreenCrypto.encodePublicKey(existingPair.public))
            .put("enc", "aes-gcm-p256")
            .toString()
        )
        pendingH264Config?.let { sendH264Config(it) }
        requestKeyframe()
        return
      }
      val keyPair = ScreenCrypto.generateKeyPair()
      val peer = ScreenCrypto.decodePublicKey(peerPub)
      val shared = ScreenCrypto.agree(keyPair.private, peer)
      val derived = ScreenCrypto.deriveKey(shared, sessionId)
      e2eKeyPair = keyPair
      e2ePeerPub = peerPub
      e2eBinary = wantBinary
      e2eKey = derived
      e2eSessionId = sessionId
      frameSequence = 0L
      lastSentHash = 0L
      lastSentAtMs = 0L
      pendingH264Config?.let { cfg ->
        sendH264Config(cfg)
      }
      webSocket.send(
        JSONObject()
          .put("t", "e2e_ack")
          .put("sessionId", sessionId)
          .put("pub", ScreenCrypto.encodePublicKey(keyPair.public))
          .put("enc", "aes-gcm-p256")
          .toString()
      )
      // Fresh session: force an IDR right away so the viewer renders within
      // a frame or two instead of waiting for the next GOP boundary.
      requestKeyframe()
    } catch (e: Exception) {
      Log.w("PhoneLink", "screen E2E handshake failed", e)
      clearE2E()
    }
  }

  private fun sendAudio(bytes: ByteArray) {
    val current = socket ?: return
    if (current.queueSize() > MAX_QUEUED_BYTES) { statFramesDropped++; return }
    val seq = audioSequence++
    val key = e2eKey
    val sid = e2eSessionId
    if (key != null && sid != null) {
      try {
        val enc = ScreenCrypto.encrypt(key, ScreenCrypto.aad("audio", sid, seq), bytes)
        if (e2eBinary) {
          val header = JSONObject()
            .put("sessionId", sid)
            .put("seq", seq)
            .put("enc", "aes-gcm-p256")
            .put("codec", audioCodecName)
            .put("sampleRate", AUDIO_SAMPLE_RATE)
            .put("channels", AUDIO_CHANNELS)
            .put("at", System.currentTimeMillis())
            .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
          if (audioCodecName == "opus") {
            opusHead?.let { header.put("opusHead", Base64.encodeToString(it, Base64.NO_WRAP)) }
          }
          val packet = binaryPacket(2, header, enc.data)
          current.send(packet.toByteString())
          statBytesSent += packet.size
        } else {
          val payload = JSONObject()
            .put("t", "audio_enc")
            .put("sessionId", sid)
            .put("enc", "aes-gcm-p256")
            .put("sampleRate", AUDIO_SAMPLE_RATE)
            .put("channels", AUDIO_CHANNELS)
            .put("encoding", audioCodecName)
            .put("opusHead", opusHead?.let { Base64.encodeToString(it, Base64.NO_WRAP) } ?: "")
            .put("seq", seq)
            .put("at", System.currentTimeMillis())
            .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
            .put("data", Base64.encodeToString(enc.data, Base64.NO_WRAP))
            .toString()
          statBytesSent += payload.length
          current.send(payload)
        }
      } catch (_: Exception) {
        return // In E2E mode a failed encryption drops the chunk; never plaintext.
      }
      updateAdaptive(current.queueSize())
      return
    }
    val payload = JSONObject()
      .put("t", "audio")
      .put("sampleRate", AUDIO_SAMPLE_RATE)
      .put("channels", AUDIO_CHANNELS)
      .put("encoding", audioCodecName)
      .put("seq", seq)
      .put("at", System.currentTimeMillis())
      .put("b64", Base64.encodeToString(bytes, Base64.NO_WRAP))
      .toString()
    statBytesSent += payload.length
    current.send(payload)
    updateAdaptive(current.queueSize())
  }

  private fun cleanupAudio() {
    audioEnabled = false
    try { opusEncoder?.stop() } catch (_: Exception) { /* ignore */ }
    try { opusEncoder?.release() } catch (_: Exception) { /* ignore */ }
    opusEncoder = null
    opusHead = null
    audioCodecName = "pcm16"
    audioHandler?.removeCallbacks(audioRunnable)
    audioRecord?.let { record ->
      try {
        if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) record.stop()
      } catch (_: Exception) {
        // Ignore failures while tearing down the capture session.
      }
      try {
        record.release()
      } catch (_: Exception) {
        // Ignore failures while tearing down the capture session.
      }
    }
    audioRecord = null
    audioThread?.quitSafely()
    audioThread = null
    audioHandler = null
  }

  private fun handleFrame(reader: ImageReader) {
    val image = try {
      reader.acquireLatestImage()
    } catch (_: Exception) {
      null
    } ?: return

    try {
      val now = SystemClock.elapsedRealtime()
      val fpsNow = adaptiveFps.takeIf { it > 0 } ?: targetFps
      val minInterval = 1000L / fpsNow.coerceAtLeast(1)
      if (now - lastFrameAt < minInterval) return
      lastFrameAt = now

      val plane = image.planes.firstOrNull() ?: return
      val width = captureWidth
      val height = captureHeight
      if (width <= 0 || height <= 0) return

      // Duplicate-frame skip: with the exact hash above, a match means the
      // picture is truly unchanged, so the viewer already shows it correctly.
      // Unchanged screens still re-send once per second as a keepalive.
      val hash = frameHash(plane, width, height)
      if (hash == lastSentHash && now - lastSentAtMs < 1000L) {
        statDupSkipped++
        return
      }

      val rowPadding = plane.rowStride - plane.pixelStride * width
      val fullW = width + rowPadding / plane.pixelStride
      var bitmap = reusableBitmap
      if (bitmap == null || bitmap.width != fullW || bitmap.height != height || bitmap.isRecycled) {
        bitmap?.recycle()
        bitmap = Bitmap.createBitmap(fullW, height, Bitmap.Config.ARGB_8888)
        reusableBitmap = bitmap
      }
      bitmap.copyPixelsFromBuffer(plane.buffer)
      val cropped = if (rowPadding == 0) {
        bitmap
      } else {
        Bitmap.createBitmap(bitmap, 0, 0, width, height)
      }

      val encodeStart = SystemClock.elapsedRealtime()
      reusableOutput.reset()
      val qualityNow = adaptiveQuality.takeIf { it > 0 } ?: jpegQuality
      cropped.compress(Bitmap.CompressFormat.JPEG, qualityNow, reusableOutput)
      statEncodeMsTotal += SystemClock.elapsedRealtime() - encodeStart
      if (cropped !== bitmap) cropped.recycle()
      // Note: reusableBitmap is kept for the next frame (recycled in cleanup).

      // Only record the hash as sent once the frame was actually queued.
      // Recording it unconditionally (as before) swallowed frames dropped
      // by the queue guard, leaving the viewer on a stale picture.
      if (sendFrame(reusableOutput.toByteArray(), width, height)) {
        lastSentHash = hash
        lastSentAtMs = now
      }
    } catch (_: Exception) {
      // Skip a bad frame rather than killing the capture session.
    } finally {
      image.close()
    }
  }

  // Returns true only when the frame was actually queued for sending, so
  // callers can avoid marking a dropped frame as delivered.
  private fun sendFrame(bytes: ByteArray, width: Int, height: Int): Boolean {
    val current = socket ?: return false
    if (current.queueSize() > MAX_QUEUED_BYTES) { statFramesDropped++; return false }
    val ptsUs = SystemClock.elapsedRealtime() * 1000
    val key = e2eKey
    val sid = e2eSessionId
    if (key != null && sid != null) {
      val seq = frameSequence++
      var accepted = false
      try {
        val enc = ScreenCrypto.encrypt(key, ScreenCrypto.aad("frame", sid, seq), bytes)
        if (e2eBinary) {
          val header = JSONObject()
            .put("sessionId", sid)
            .put("seq", seq)
            .put("enc", "aes-gcm-p256")
            .put("pts", ptsUs)
            .put("width", width)
            .put("height", height)
            .put("at", System.currentTimeMillis())
            .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
          val packet = binaryPacket(1, header, enc.data)
          accepted = current.send(packet.toByteString())
          if (accepted) statBytesSent += packet.size
        } else {
          val payload = JSONObject()
            .put("t", "frame_enc")
            .put("sessionId", sid)
            .put("seq", seq)
            .put("enc", "aes-gcm-p256")
            .put("pts", ptsUs)
            .put("width", width)
            .put("height", height)
            .put("at", System.currentTimeMillis())
            .put("iv", Base64.encodeToString(enc.iv, Base64.NO_WRAP))
            .put("data", Base64.encodeToString(enc.data, Base64.NO_WRAP))
            .toString()
          accepted = current.send(payload)
          if (accepted) statBytesSent += payload.length
        }
        if (accepted) statFramesSent++
      } catch (_: Exception) {
        // In E2E mode a failed encryption drops the frame; never plaintext.
      }
      updateAdaptive(current.queueSize())
      return accepted
    }
    val payload = JSONObject()
      .put("t", "frame")
      .put("pts", ptsUs)
      .put("width", width)
      .put("height", height)
      .put("at", System.currentTimeMillis())
      .put("b64", Base64.encodeToString(bytes, Base64.NO_WRAP))
      .toString()
    val accepted = current.send(payload)
    if (accepted) {
      statBytesSent += payload.length
      statFramesSent++
    }
    updateAdaptive(current.queueSize())
    return accepted
  }

  private fun openSocket() {
    if (shuttingDown || socketUrl.isBlank()) return
    val request = Request.Builder().url(socketUrl).build()
    socket = httpClient.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        reconnectScheduled = false
        webSocket.send(
          JSONObject()
            .put("t", "hello")
            .put("width", captureWidth)
            .put("height", captureHeight)
            .put("fps", targetFps)
            .put("quality", jpegQuality)
            .put("audio", audioEnabled)
            .put("sampleRate", AUDIO_SAMPLE_RATE)
            .put("channels", AUDIO_CHANNELS)
            .toString()
        )
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        try {
          val msg = JSONObject(text)
          if (msg.optString("t") == "e2e_hello") handleE2EHello(webSocket, msg)
        } catch (_: Exception) {
          // Ignore malformed control messages on the screen socket.
        }
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        socket = null
        clearE2E()
        scheduleReconnect()
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        socket = null
        clearE2E()
        scheduleReconnect()
      }
    })
  }

  private fun scheduleReconnect() {
    if (shuttingDown || reconnectScheduled) return
    reconnectScheduled = true
    captureHandler?.postDelayed({
      reconnectScheduled = false
      if (!shuttingDown) openSocket()
    }, RECONNECT_DELAY_MS)
  }

  private fun startInForeground() {
    val notification = buildNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun buildNotification(): Notification {
    val stopIntent = PendingIntent.getService(
      this,
      1,
      Intent(this, ScreenCaptureService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder
      .setContentTitle("PhoneLink screen sharing")
      .setContentText(
        if (audioEnabled) "Your computer can view and hear this phone's screen"
        else "Your computer can view this phone's screen"
      )
      .setSmallIcon(android.R.drawable.stat_sys_upload)
      .setOngoing(true)
      .addAction(0, "Stop", stopIntent)
      .build()
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "PhoneLink screen sharing", NotificationManager.IMPORTANCE_LOW)
      )
    }
  }

  private fun cleanup() {
    shuttingDown = true
    running = false
    instance = null
    clearE2E()
    stopEncoder()
    reusableBitmap?.recycle()
    reusableBitmap = null
    cleanupAudio()
    socket?.close(1000, "capture stopped")
    socket = null
    virtualDisplay?.release()
    virtualDisplay = null
    imageReader?.close()
    imageReader = null
    projection?.stop()
    projection = null
    captureThread?.quitSafely()
    captureThread = null
    captureHandler = null
    stopForeground(true)
  }

  @Suppress("DEPRECATION")
  private fun parcelableIntent(intent: Intent, key: String): Intent? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(key, Intent::class.java)
    } else {
      intent.getParcelableExtra(key)
    }
}
