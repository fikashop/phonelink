package expo.modules.phonelink

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PersistableBundle
import android.widget.Toast

class PhoneLinkReceiver : DeviceAdminReceiver() {

  override fun onEnabled(context: Context, intent: Intent) {
    super.onEnabled(context, intent)
    Toast.makeText(context, "PhoneLink device admin enabled", Toast.LENGTH_SHORT).show()
  }

  override fun onDisabled(context: Context, intent: Intent) {
    super.onDisabled(context, intent)
    // Log admin disable for audit
    DeviceOperations.logAuditEvent(context, "device_admin_disabled", emptyMap())
  }

  override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
    return "Disabling PhoneLink device admin will disable remote lock, wipe, password rules, and Device Owner policies."
  }

  override fun onPasswordChanged(context: Context, intent: Intent, userHandle: android.os.UserHandle) {
    super.onPasswordChanged(context, intent, userHandle)
    DeviceOperations.logAuditEvent(context, "password_changed", mapOf("user" to userHandle.toString()))
  }

  override fun onPasswordFailed(context: Context, intent: Intent, userHandle: android.os.UserHandle) {
    super.onPasswordFailed(context, intent, userHandle)
    DeviceOperations.logAuditEvent(context, "password_failed", mapOf("user" to userHandle.toString()))
  }

  override fun onPasswordSucceeded(context: Context, intent: Intent, userHandle: android.os.UserHandle) {
    super.onPasswordSucceeded(context, intent, userHandle)
    DeviceOperations.logAuditEvent(context, "password_succeeded", mapOf("user" to userHandle.toString()))
  }

  override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
    super.onProfileProvisioningComplete(context, intent)

    val extras = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(
        DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE,
        PersistableBundle::class.java
      )
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
    }

    DeviceOperations.saveProvisioningConfig(context, extras)
    DeviceOperations.applyProvisioningDefaults(context)
    DeviceOperations.logAuditEvent(context, "profile_provisioning_complete", emptyMap())

    // The client app has no launcher icon, so getLaunchIntentForPackage()
    // returns null; start MainActivity explicitly to finish linking.
    try {
      val launch = Intent(context, Class.forName("${context.packageName}.MainActivity")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
      }
      context.startActivity(launch)
    } catch (_: Exception) {
      // Background activity starts may be blocked during setup; the app picks up the
      // provisioning config on its next launch instead.
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    val action = intent.action
    if (action == "android.app.action.DEVICE_OWNER_CHANGED") {
      DeviceOperations.logAuditEvent(context, "device_owner_changed", emptyMap())
    }
  }
}
