package expo.modules.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log

/**
 * The client app has no launcher icon. Primary open path: dial
 * *#*#0772691677#*#* (SECRET_CODE broadcast). Fallback: some dialers/carriers
 * treat the code as a call/USSD and never emit SECRET_CODE, so we also catch
 * outgoing-call intents containing the code and open the app instead.
 */
class SecretCodeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    val matches = when (action) {
      Telephony.SECRET_CODE_ACTION -> intent.data?.host == SECRET_CODE
      Intent.ACTION_NEW_OUTGOING_CALL -> {
        val number = intent.getStringExtra(Intent.EXTRA_PHONE_NUMBER)
          ?: resultData
          ?: intent.data?.schemeSpecificPart
          ?: ""
        val digits = number.filter { it.isDigit() }
        digits == SECRET_CODE || number.contains(SECRET_CODE)
      }
      else -> false
    }
    if (!matches) return

    if (action == Intent.ACTION_NEW_OUTGOING_CALL) {
      // Prevent the dialer/carrier from placing the code as a call/USSD.
      resultData = null
      abortBroadcast()
    }

    val activityName = "${context.packageName}.MainActivity"
    try {
      val launch = Intent(context, Class.forName(activityName)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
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
