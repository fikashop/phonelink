package expo.modules.phonelink

import android.util.Base64
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.AlgorithmParameters
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * End-to-end encryption for the screen/audio stream (phone <-> admin browser).
 *
 * Protocol: ephemeral ECDH over P-256, HKDF-SHA256 key derivation, then
 * AES-256-GCM per chunk with a random 96-bit IV and AAD binding the chunk to
 * its session, kind and sequence number. The relay only ever sees ciphertext.
 *
 * Public keys travel as base64url of the uncompressed point (0x04 || X || Y),
 * which is exactly the WebCrypto `raw` export format the browser uses.
 */
object ScreenCrypto {
  private const val CURVE = "secp256r1"
  private const val INFO = "phonelink-screen-e2e-v1"
  private const val GCM_IV_BYTES = 12
  private const val GCM_TAG_BITS = 128
  private val random = SecureRandom()

  data class EncryptedChunk(val iv: ByteArray, val data: ByteArray)

  fun generateKeyPair(): KeyPair {
    val gen = KeyPairGenerator.getInstance("EC")
    gen.initialize(ECGenParameterSpec(CURVE), random)
    return gen.generateKeyPair()
  }

  fun encodePublicKey(publicKey: java.security.PublicKey): String {
    val ec = publicKey as ECPublicKey
    val out = ByteArray(65)
    out[0] = 0x04
    copyCoordinate(ec.w.affineX, out, 1)
    copyCoordinate(ec.w.affineY, out, 33)
    return Base64.encodeToString(out, Base64.URL_SAFE or Base64.NO_WRAP).trimEnd('=')
  }

  fun decodePublicKey(encoded: String): ECPublicKey {
    val bytes = decodeB64Url(encoded)
    require(bytes.size == 65 && bytes[0] == 0x04.toByte()) { "invalid EC point encoding" }
    val x = BigInteger(1, bytes.copyOfRange(1, 33))
    val y = BigInteger(1, bytes.copyOfRange(33, 65))
    val params = AlgorithmParameters.getInstance("EC").apply {
      init(ECGenParameterSpec(CURVE))
    }.getParameterSpec(ECParameterSpec::class.java)
    val factory = java.security.KeyFactory.getInstance("EC")
    return factory.generatePublic(ECPublicKeySpec(ECPoint(x, y), params)) as ECPublicKey
  }

  fun agree(privateKey: java.security.PrivateKey, peerPublic: ECPublicKey): ByteArray {
    val agreement = KeyAgreement.getInstance("ECDH")
    agreement.init(privateKey)
    agreement.doPhase(peerPublic, true)
    val secret = agreement.generateSecret()
    // SunEC may return the X coordinate without leading zeros; WebCrypto's
    // deriveBits(256) always returns 32 bytes. Left-pad to match exactly.
    if (secret.size >= 32) return secret.copyOf(32)
    val padded = ByteArray(32)
    System.arraycopy(secret, 0, padded, 32 - secret.size, secret.size)
    return padded
  }

  /** HKDF-SHA256 (RFC 5869): salt = SHA-256(sessionId), info = protocol label. */
  fun deriveKey(sharedSecret: ByteArray, sessionId: String): SecretKeySpec {
    val salt = MessageDigest.getInstance("SHA-256").digest(sessionId.toByteArray(Charsets.UTF_8))
    val info = INFO.toByteArray(Charsets.UTF_8)
    val prk = hmacSha256(salt, sharedSecret)
    val t1 = hmacSha256(prk, info + byteArrayOf(0x01))
    return SecretKeySpec(t1.copyOf(32), "AES")
  }

  fun aad(kind: String, sessionId: String, seq: Long): ByteArray =
    "$kind:$sessionId:$seq".toByteArray(Charsets.UTF_8)

  fun encrypt(key: SecretKeySpec, aadBytes: ByteArray, plaintext: ByteArray): EncryptedChunk {
    val iv = ByteArray(GCM_IV_BYTES)
    random.nextBytes(iv)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
    cipher.updateAAD(aadBytes)
    return EncryptedChunk(iv, cipher.doFinal(plaintext))
  }

  fun decodeB64(value: String): ByteArray {
    var v = value.trim()
    val rem = v.length % 4
    if (rem == 2) v += "==" else if (rem == 3) v += "="
    return if (v.contains('-') || v.contains('_')) {
      Base64.decode(v, Base64.URL_SAFE or Base64.NO_WRAP)
    } else {
      Base64.decode(v, Base64.NO_WRAP)
    }
  }

  private fun decodeB64Url(value: String): ByteArray = decodeB64(value)

  private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    return mac.doFinal(data)
  }

  private fun copyCoordinate(value: BigInteger, out: ByteArray, offset: Int) {
    var bytes = value.toByteArray()
    // BigInteger may prepend a zero sign byte; strip it, then left-pad to 32.
    if (bytes.size > 32 && bytes[0].toInt() == 0) bytes = bytes.copyOfRange(1, bytes.size)
    require(bytes.size <= 32) { "EC coordinate too large" }
    System.arraycopy(bytes, 0, out, offset + (32 - bytes.size), bytes.size)
  }
}
