package expo.modules.adminscreen

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * H.264 mirroring for the admin app: owns a dedicated admin WebSocket,
 * negotiates the same E2E session as the web console (ECDH P-256 +
 * HKDF + AES-GCM), decrypts the phone's H.264 access units, and decodes
 * them with MediaCodec onto the registered TextureView surface.
 *
 * JS API:
 *   start(wsUrl, deviceId) — open the screen socket + E2E handshake
 *   stop()                 — close socket, release decoder
 * Events:
 *   onStatus { state: "encrypted" | "firstFrame" | "error", message }
 */
class AdminScreenModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AdminScreen")
    Events("onStatus")

    client.onStatus = { state, message ->
      sendEvent("onStatus", mapOf("state" to state, "message" to message))
    }
    decoder.onFirstFrame = {
      client.onStatus?.invoke("firstFrame", "")
    }
    decoder.onError = { message ->
      client.onStatus?.invoke("error", message)
    }

    Function("start") { wsUrl: String, deviceId: String ->
      client.start(wsUrl, deviceId)
    }

    Function("stop") {
      client.stop()
    }

    View(AdminScreenView::class) {
      Name("AdminScreenView")
    }
  }

  companion object {
    val decoder = H264Decoder()
    val client = AdminScreenClient(decoder)
  }
}
