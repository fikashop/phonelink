package expo.modules.adminscreen

import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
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

  @Volatile private var sessionId: String = ""
  @Volatile private var keyPair: KeyPair? = null
  @Volatile private var aesKey: SecretKeySpec? = null
  @Volatile private var lastSeq = -1L
  @Volatile private var stopped = true
  @Volatile private var targetDeviceId: String = ""
  private val mainHandler = Handler(Looper.getMainLooper())
  private var helloRetry: Runnable? = null

  @Volatile var onStatus: ((state: String, message: String) -> Unit)? = null

  fun start(wsUrl: String, deviceId: String) {
    stopInternal()
    stopped = false
    targetDeviceId = deviceId
    sessionId = ""
    keyPair = null
    aesKey = null
    lastSeq = -1L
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
            lastSeq = -1L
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
          val plain = ScreenCryptoAdmin.decrypt(key, ScreenCryptoAdmin.aad("frame", sid, seq), iv, cipher)
          lastSeq = seq
          decoder.feed(plain, header.optBoolean("key"), header.optInt("width"), header.optInt("height"))
        }
        else -> {
          // kind 2 = audio: not played by the admin app (matches web console).
        }
      }
    } catch (_: Exception) {
      // Malformed/decrypt-failed packet: drop it, stream continues.
    }
  }
}
