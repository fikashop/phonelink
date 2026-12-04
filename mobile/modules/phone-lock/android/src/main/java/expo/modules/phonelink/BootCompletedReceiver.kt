package expo.modules.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootCompletedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (
      action != Intent.ACTION_BOOT_COMPLETED &&
      action != Intent.ACTION_MY_PACKAGE_REPLACED &&
      action != "android.intent.action.QUICKBOOT_POWERON" &&
      action != "android.intent.action.LOCKED_BOOT_COMPLETED"
    ) {
      return
    }

    val prefs = context.getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE)
    val role = prefs.getString(DeviceOperations.KEY_ROLE, null)
    val registered = prefs.getBoolean(DeviceOperations.KEY_REGISTERED, false)
    val token = prefs.getString(DeviceOperations.KEY_DEVICE_TOKEN, null)
    val wsUrl = prefs.getString(DeviceOperations.KEY_WS_URL, null)

    if (role == "client" && registered && !token.isNullOrBlank() && !wsUrl.isNullOrBlank()) {
      val serviceIntent = Intent(context, PhoneLinkForegroundService::class.java).apply {
        setAction(PhoneLinkForegroundService.ACTION_START)
      }
      runCatching {
        ContextCompat.startForegroundService(context, serviceIntent)
      }
    }
  }
}
