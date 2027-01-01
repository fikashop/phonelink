package expo.modules.adminscreen

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaFormat
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.nio.ByteBuffer
import java.security.KeyPair
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.spec.SecretKeySpec

/**
 * Owns a dedicated admin WebSocket for the H.264 mirror session: subscribes
 * to the device screen, performs the E2E ECDH handshake with the phone,
 * decrypts binary packets (kind 1 = H.264 frame, kind 3 = codec config),
 * and feeds plaintext Annex-B access units to [H264Decoder]. Runs entirely
 * natively because React Native's Hermes runtime has no WebCrypto.
 */
class AdminScreenClient(private val decoder: H264Decoder) {
  private var http: OkHttpClient? = null
  private var socket: WebSocket? = null
  private val worker = Executors.newSingleThreadExecutor { r ->
    Thread(r, "AdminScreenWorker").apply { isDaemon = true }
  }
  // Audio decrypt/decode/playback runs on its own thread: AudioTrack writes
  // block in real time, and must never stall video packet handling.
  private val audioWorker = Executors.newSingleThreadExecutor { r ->
    Thread(r, "AdminScreenAudio").apply { isDaemon = true }
  }

  @Volatile private var sessionId: String = ""
  @Volatile private var keyPair: KeyPair? = null
  @Volatile private var aesKey: SecretKeySpec? = null
  @Volatile private var lastSeq = -1L
  // Latency shedding: newest encoder pts seen, last frame arrival, and last
  // on-demand keyframe request (all on the packet worker thread).
  @Volatile private var newestPtsUs = 0L
  @Volatile private var lastFrameAtMs = 0L
  @Volatile private var lastKeyframeReqMs = 0L
  @Volatile private var stopped = true
  @Volatile private var targetDeviceId: String = ""
  private val mainHandler = Handler(Looper.getMainLooper())
  private var helloRetry: Runnable? = null
  private var opusDecoder: MediaCodec? = null
  private var audioTrack: AudioTrack? = null
  @Volatile private var audioLastSeq = -1L
  private val audioLock = Any()
  private var opusConfigKey = ""
  private var audioSampleRate = 48000
  private var audioChannels = 2
  private var opusTimestampUs = 0L

  @Volatile var onStatus: ((state: String, message: String) -> Unit)? = null

  fun start(wsUrl: String, deviceId: String) {
    stopInternal()
    stopped = false
    targetDeviceId = deviceId
    sessionId = ""
    keyPair = null
    aesKey = null
    lastSeq = -1L
    newestPtsUs = 0L
    lastFrameAtMs = 0L
    lastKeyframeReqMs = 0L
    val client = OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .pingInterval(20, TimeUnit.SECONDS)
      .build()
    http = client
    val request = Request.Builder().url(wsUrl).build()
    socket = client.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        try {
          webSocket.send(JSONObject().put("t", "subscribe_screen").put("deviceId", deviceId).toString())
          val sid = UUID.randomUUID().toString()
          val kp = ScreenCryptoAdmin.generateKeyPair()
          sessionId = sid
          keyPair = kp
          sendHello(webSocket)
          scheduleHelloRetry(webSocket)
        } catch (e: Exception) {
          onStatus?.invoke("error", e.message ?: "handshake failed")
        }
      }

      private fun sendHello(webSocket: WebSocket) {
        val sid = sessionId
        val kp = keyPair ?: return
        if (sid.isBlank() || aesKey != null) return
        val hello = JSONObject()
          .put("t", "screen_e2e_hello")
          .put("deviceId", targetDeviceId)
          .put("sessionId", sid)
          .put("pub", ScreenCryptoAdmin.encodePublicKey(kp.public))
          .put("bin", true)
          .put("h264", true)
        webSocket.send(hello.toString())
      }

      private fun scheduleHelloRetry(webSocket: WebSocket) {
        helloRetry?.let { mainHandler.removeCallbacks(it) }
        val retry = object : Runnable {
          override fun run() {
            if (stopped || aesKey != null) return
            try { sendHello(webSocket) } catch (_: Exception) { /* socket may be closing */ }
            mainHandler.postDelayed(this, 2000)
          }
        }
        helloRetry = retry
        mainHandler.postDelayed(retry, 2000)
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        try {
          val msg = JSONObject(text)
          if (msg.optString("t") == "screen_e2e_ack") {
            val sid = msg.optString("sessionId")
            val kp = keyPair ?: return
            if (sid != sessionId) return
            val peerPub = msg.optString("pub")
            if (peerPub.isBlank()) return
            val peer = ScreenCryptoAdmin.decodePublicKey(peerPub)
            val shared = ScreenCryptoAdmin.agree(kp.private, peer)
            aesKey = ScreenCryptoAdmin.deriveKey(shared, sid)
            resetAudioDecode()
            lastSeq = -1L
            newestPtsUs = 0L
            lastFrameAtMs = 0L
            helloRetry?.let { mainHandler.removeCallbacks(it) }
            onStatus?.invoke("encrypted", "")
          } else if (msg.optString("t") == "screen_state" && msg.optBoolean("streaming") && aesKey == null) {
            // Phone just connected/started streaming: (re)send the hello now
            // instead of waiting for the next retry tick.
            sendHello(webSocket)
          }
        } catch (_: Exception) {
          // Ignore malformed/non-E2E text frames (screen_state etc. are
          // handled by the JS-side admin socket).
        }
      }

      override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        val data = bytes.toByteArray()
        worker.execute {
          if (!stopped) handlePacket(data)
        }
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        if (!stopped) onStatus?.invoke("error", t.message ?: "screen connection failed")
      }
    })
  }

  fun stop() {
    stopInternal()
    decoder.release()
  }

  private fun stopInternal() {
    stopped = true
    resetAudioDecode()
    helloRetry?.let { mainHandler.removeCallbacks(it) }
    helloRetry = null
    try { socket?.cancel() } catch (_: Exception) { /* ignore */ }
    socket = null
    try { http?.dispatcher?.executorService?.shutdown() } catch (_: Exception) { /* ignore */ }
    http = null
    sessionId = ""
    keyPair = null
    aesKey = null
  }

  private fun handlePacket(buf: ByteArray) {
    try {
      if (buf.size < 3) return
      val kind = buf[0].toInt() and 0xFF
      val headerLen = ((buf[1].toInt() and 0xFF) shl 8) or (buf[2].toInt() and 0xFF)
      if (3 + headerLen > buf.size) return
      val header = JSONObject(String(buf, 3, headerLen, Charsets.UTF_8))
      val sid = header.optString("sessionId")
      if (sid.isBlank() || sid != sessionId) return
      val key = aesKey ?: return
      val iv = ScreenCryptoAdmin.decodeB64(header.optString("iv"))
      val cipher = buf.copyOfRange(3 + headerLen, buf.size)
      when (kind) {
        3 -> {
          // H.264 codec config (SPS/PPS), AAD kind "h264cfg", seq 0.
          val plain = ScreenCryptoAdmin.decrypt(key, ScreenCryptoAdmin.aad("h264cfg", sid, 0L), iv, cipher)
          val (sps, pps) = H264Decoder.extractSpsPps(plain)
          decoder.setConfig(sps, pps, header.optInt("width"), header.optInt("height"))
        }
        1 -> {
          if (!header.optBoolean("h264")) return // encrypted JPEG frame: not used in H.264 mode
          val seq = header.optLong("seq", -1L)
          if (seq < 0 || seq <= lastSeq) return
          // Latency shedding (matches the web console): a delta >250ms
          // behind the newest frame is stale — drop before decrypt/decode.
          // A >700ms arrival gap means frames were lost upstream — ask the
          // phone for an immediate keyframe (control fast-path, throttled).
          val ptsUs = header.optLong("pts", 0L)
          val nowMs = SystemClock.elapsedRealtime()
          val gapMs = if (lastFrameAtMs > 0) nowMs - lastFrameAtMs else 0L
          lastFrameAtMs = nowMs
          if (ptsUs > newestPtsUs) newestPtsUs = ptsUs
          if (gapMs > 700 && nowMs - lastKeyframeReqMs > 2000) {
            lastKeyframeReqMs = nowMs
            try {
              socket?.send(
                JSONObject()
                  .put("t", "control")
                  .put("deviceId", targetDeviceId)
                  .put("cmd", "screen_keyframe")
                  .put("args", JSONObject())
                  .toString()
              )
            } catch (_: Exception) { /* socket closing */ }
          }
          if (!header.optBoolean("key") && ptsUs > 0 && newestPtsUs - ptsUs > 250_000L) return
          val plain = ScreenCryptoAdmin.decrypt(key, ScreenCryptoAdmin.aad("frame", sid, seq), iv, cipher)
          lastSeq = seq
          decoder.feed(plain, header.optBoolean("key"), header.optInt("width"), header.optInt("height"))
        }
        2 -> {
          val seq = header.optLong("seq", -1L)
          if (seq < 0) return
          audioWorker.execute {
            try {
              if (stopped || seq <= audioLastSeq) return@execute
              audioLastSeq = seq
              val plain = ScreenCryptoAdmin.decrypt(key, ScreenCryptoAdmin.aad("audio", sid, seq), iv, cipher)
              if (header.optString("codec") == "opus") {
                feedOpus(plain, header)
              } else {
                ensureAudioTrack(header.optInt("sampleRate", 48000), maxOf(1, header.optInt("channels", 2)))?.let { writePcm(it, plain) }
              }
            } catch (_: Exception) {
              // Dropped audio chunk: video is unaffected.
            }
          }
        }
        else -> {
          // Unknown kind: ignore.
        }
      }
    } catch (_: Exception) {
      // Malformed/decrypt-failed packet: drop it, stream continues.
    }
  }

  private fun resetAudioDecode() {
    synchronized(audioLock) {
      releaseOpusLocked()
      releaseAudioTrackLocked()
      audioLastSeq = -1L
      opusConfigKey = ""
      audioSampleRate = 48000
      audioChannels = 2
      opusTimestampUs = 0L
    }
  }

  private fun feedOpus(packet: ByteArray, header: JSONObject) {
    val sampleRate = header.optInt("sampleRate", 48000).takeIf { it > 0 } ?: 48000
    val channels = maxOf(1, header.optInt("channels", 2))
    val opusHead = header.optString("opusHead")
    val configKey = "$sampleRate|$channels|$opusHead"
    synchronized(audioLock) {
      try {
        if (opusDecoder == null || opusConfigKey != configKey) {
          releaseOpusLocked()
          val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, sampleRate, channels)
          if (opusHead.isNotBlank()) {
            try {
              format.setByteBuffer("csd-0", ByteBuffer.wrap(ScreenCryptoAdmin.decodeB64(opusHead)))
            } catch (_: Exception) {
              // Some decoders accept the bare format; ignore a bad OpusHead.
            }
          }
          val decoder = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
          decoder.configure(format, null, null, 0)
          decoder.start()
          opusDecoder = decoder
          opusConfigKey = configKey
          opusTimestampUs = 0L
        }
        val decoder = opusDecoder ?: return
        val inputIndex = decoder.dequeueInputBuffer(0)
        if (inputIndex < 0) return
        val input = decoder.getInputBuffer(inputIndex) ?: return
        if (packet.size > input.capacity()) return
        input.clear()
        input.put(packet)
        val timestamp = opusTimestampUs
        opusTimestampUs += 20_000L
        decoder.queueInputBuffer(inputIndex, 0, packet.size, timestamp, 0)
        drainOpusLocked(decoder, sampleRate, channels)
      } catch (_: Exception) {
        // Recreated on the next packet; one bad packet must not kill video.
        releaseOpusLocked()
      }
    }
  }

  private fun drainOpusLocked(decoder: MediaCodec, fallbackSampleRate: Int, fallbackChannels: Int) {
    val info = MediaCodec.BufferInfo()
    while (true) {
      val outputIndex = decoder.dequeueOutputBuffer(info, 0)
      if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
        try {
          val format = decoder.outputFormat
          val outputSampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          val outputChannels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
          if (outputSampleRate > 0 && outputChannels > 0) {
            ensureAudioTrack(outputSampleRate, outputChannels)
          }
        } catch (_: Exception) {
          // Fall back to the header's format when the codec omits it.
        }
        continue
      }
      if (outputIndex < 0) return
      val output = decoder.getOutputBuffer(outputIndex)
      val pcm = if (output != null && info.size > 0 && (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
        ByteArray(info.size).also { bytes ->
          output.position(info.offset)
          output.limit(info.offset + info.size)
          output.get(bytes)
        }
      } else {
        null
      }
      decoder.releaseOutputBuffer(outputIndex, false)
      if (pcm != null) {
        val track = ensureAudioTrack(fallbackSampleRate, fallbackChannels) ?: continue
        writePcmLocked(track, pcm)
      }
    }
  }

  private fun ensureAudioTrack(sampleRate: Int, channels: Int): AudioTrack? {
    val safeSampleRate = sampleRate.takeIf { it > 0 } ?: 48000
    val safeChannels = maxOf(1, channels)
    synchronized(audioLock) {
      val existing = audioTrack
      if (existing != null && audioSampleRate == safeSampleRate && audioChannels == safeChannels && existing.state == AudioTrack.STATE_INITIALIZED) {
        return existing
      }
      releaseAudioTrackLocked()
      return try {
        val channelMask = if (safeChannels >= 2) AudioFormat.CHANNEL_OUT_STEREO else AudioFormat.CHANNEL_OUT_MONO
        val minBuffer = AudioTrack.getMinBufferSize(safeSampleRate, channelMask, AudioFormat.ENCODING_PCM_16BIT)
        if (minBuffer <= 0) return null
        val track = AudioTrack.Builder()
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
              .build(),
          )
          .setAudioFormat(
            AudioFormat.Builder()
              .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
              .setSampleRate(safeSampleRate)
              .setChannelMask(channelMask)
              .build(),
          )
          .setBufferSizeInBytes(maxOf(minBuffer * 2, safeSampleRate * safeChannels * 2 / 10))
          .setTransferMode(AudioTrack.MODE_STREAM)
          .build()
        if (track.state != AudioTrack.STATE_INITIALIZED) {
          try { track.release() } catch (_: Exception) { /* ignore */ }
          return null
        }
        track.play()
        audioTrack = track
        audioSampleRate = safeSampleRate
        audioChannels = safeChannels
        track
      } catch (_: Exception) {
        null
      }
    }
  }

  private fun writePcm(track: AudioTrack, pcm: ByteArray) {
    synchronized(audioLock) { writePcmLocked(track, pcm) }
  }

  private fun writePcmLocked(track: AudioTrack, pcm: ByteArray) {
    var offset = 0
    while (offset < pcm.size && track.state == AudioTrack.STATE_INITIALIZED) {
      val written = try {
        track.write(pcm, offset, pcm.size - offset, AudioTrack.WRITE_BLOCKING)
      } catch (_: Exception) {
        -1
      }
      if (written <= 0) return
      offset += written
    }
  }

  private fun releaseOpusLocked() {
    try { opusDecoder?.stop() } catch (_: Exception) { /* ignore */ }
    try { opusDecoder?.release() } catch (_: Exception) { /* ignore */ }
    opusDecoder = null
    opusConfigKey = ""
    opusTimestampUs = 0L
  }

  private fun releaseAudioTrackLocked() {
    try { audioTrack?.stop() } catch (_: Exception) { /* ignore */ }
    try { audioTrack?.release() } catch (_: Exception) { /* ignore */ }
    audioTrack = null
  }
}
