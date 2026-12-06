package expo.modules.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * The client app has no launcher icon. It is opened by dialling the secret
 * code (*#*#0772691677#*#*), which Android broadcasts as
 * android.provider.Telephony.SECRET_CODE with an android_secret_code:// URI.
 */
class SecretCodeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.SECRET_CODE_ACTION) return
    val host = intent.data?.host ?: return
    if (host != SECRET_CODE) return

    val activityName = "${context.packageName}.MainActivity"
    try {
      val launch = Intent(context, Class.forName(activityName)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
      }
      context.startActivity(launch)
    } catch (e: Exception) {
      Log.w("PhoneLink", "Secret code launch failed", e)
    }
  }

  private object Telephony {
    const val SECRET_CODE_ACTION = "android.provider.Telephony.SECRET_CODE"
  }

  companion object {
    const val SECRET_CODE = "0772691677"
  }
}
