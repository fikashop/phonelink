package expo.modules.phonelink

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.widget.CheckBox
import android.widget.FrameLayout
import androidx.core.content.ContextCompat

/**
 * Transparent trampoline Activity used when screen_start arrives while the app UI
 * is closed/backgrounded so MediaProjection system consent can still be presented.
 */
class ScreenCapturePromptActivity : Activity() {
  companion object {
    const val EXTRA_WS_URL = "screenWsUrl"
    const val EXTRA_WIDTH = "width"
    const val EXTRA_FPS = "fps"
    const val EXTRA_QUALITY = "quality"
    const val EXTRA_AUDIO = "audio"
    const val EXTRA_H264 = "h264"
    private const val REQ_PROJECTION = 0x5C13
    private const val PREFS_CONSENT = "phonelink_screen_consent"
    private const val KEY_REMEMBER = "remember_screen_consent"
  }

  private var wsUrl: String = ""
  private var width: Int = 720
  private var fps: Int = 8
  private var quality: Int = 70
  private var audio: Boolean = false
  private var h264: Boolean = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    wsUrl = intent.getStringExtra(EXTRA_WS_URL).orEmpty()
    width = intent.getIntExtra(EXTRA_WIDTH, 720)
    fps = intent.getIntExtra(EXTRA_FPS, 8)
    quality = intent.getIntExtra(EXTRA_QUALITY, 70)
    audio = intent.getBooleanExtra(EXTRA_AUDIO, false)
    h264 = intent.getBooleanExtra(EXTRA_H264, false)

    if (wsUrl.isBlank()) {
      finish()
      return
    }

    val prefs = getSharedPreferences(PREFS_CONSENT, Context.MODE_PRIVATE)
    if (prefs.getBoolean(KEY_REMEMBER, false)) {
      launchSystemConsent()
      return
    }

    val padding = (24 * resources.displayMetrics.density).toInt()
    val remember = CheckBox(this).apply {
      text = "Remember this choice (auto-allow next time)"
      isChecked = true
    }
    val container = FrameLayout(this).apply {
      setPadding(padding, 0, padding, 0)
      addView(remember)
    }

    AlertDialog.Builder(this)
      .setTitle("Allow screen sharing?")
      .setMessage(
        "The PhoneLink administrator wants to view this screen. Android will still " +
          "ask you to confirm each sharing session."
      )
      .setView(container)
      .setPositiveButton("Continue") { _, _ ->
        if (remember.isChecked) {
          prefs.edit().putBoolean(KEY_REMEMBER, true).apply()
        }
        launchSystemConsent()
      }
      .setNegativeButton("Cancel") { _, _ -> finish() }
      .setOnCancelListener { finish() }
      .show()
  }

  private fun launchSystemConsent() {
    val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    @Suppress("DEPRECATION")
    startActivityForResult(manager.createScreenCaptureIntent(), REQ_PROJECTION)
  }

  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == REQ_PROJECTION && resultCode == RESULT_OK && data != null) {
      val audioAllowed = audio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
      val svcIntent = Intent(this, ScreenCaptureService::class.java).apply {
        putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, resultCode)
        putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data)
        putExtra(ScreenCaptureService.EXTRA_WS_URL, wsUrl)
        putExtra(ScreenCaptureService.EXTRA_WIDTH, width)
        putExtra(ScreenCaptureService.EXTRA_FPS, fps)
        putExtra(ScreenCaptureService.EXTRA_QUALITY, quality)
        putExtra(ScreenCaptureService.EXTRA_AUDIO, audioAllowed)
        putExtra(ScreenCaptureService.EXTRA_H264, h264)
      }
      ContextCompat.startForegroundService(this, svcIntent)
    }
    finish()
  }
}
