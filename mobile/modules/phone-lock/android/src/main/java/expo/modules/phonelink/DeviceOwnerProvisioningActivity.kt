package expo.modules.phonelink

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.widget.TextView

/**
 * Device Owner Provisioning Activity.
 *
 * Handles the DPC provisioning flow. This activity is launched when the device is being
 * provisioned as a Device Owner, typically via:
 *
 *   adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver
 *
 * or through the Android Device Owner provisioning flow (ACTION_PROVISION_MANAGED_DEVICE).
 *
 * On successful provisioning it:
 *   1. Marks the app as Device Owner in local prefs
 *   2. Permits the PhoneLink accessibility service (user still must enable it in Settings)
 *   3. Applies device owner restrictions (disallow uninstall, safe boot, account management)
 *   4. Generates a recovery token for owner-controlled unenrollment
 */
class DeviceOwnerProvisioningActivity : Activity() {

  private lateinit var dpc: DevicePolicyController
  private lateinit var dpm: DevicePolicyManager
  private lateinit var adminComp: ComponentName

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    dpc = DevicePolicyController(this)
    dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    adminComp = ComponentName(this, PhoneLinkReceiver::class.java)

    val root = TextView(this)
    root.text = "Provisioning PhoneLink as Device Owner..."
    root.textSize = 18f
    root.setPadding(24, 24, 24, 24)
    setContentView(root)

    val provisionIntent = intent
    val action = provisionIntent.action

    when {
      DevicePolicyManager.ACTION_PROVISION_MANAGED_DEVICE == action -> {
        handleProvisioningIntent(provisionIntent)
      }
      else -> {
        // Check if already provisioned
        if (dpc.isDeviceOwner()) {
          completeProvisioning(success = true)
        } else {
          root.text = "Not a Device Owner provisioning flow.\n\n" +
            "To provision as Device Owner, run on a wiped/unprovisioned device:\n\n" +
            "adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver\n\n" +
            "Then reboot and open this app to complete DPC setup."
        }
      }
    }
  }

  private fun handleProvisioningIntent(intent: Intent) {
    val extras = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(
        DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE,
        PersistableBundle::class.java
      )
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
    }
    DeviceOperations.saveProvisioningConfig(this, extras)

    val root = findViewById<android.view.View>(android.R.id.content)
    val tv = if (root is android.view.ViewGroup) {
      root.getChildAt(0) as? TextView
    } else {
      root as? TextView
    }

    val admin = intent.getParcelableExtra<ComponentName>(DevicePolicyManager.EXTRA_DEVICE_ADMIN)
    if (admin != null && admin.flattenToString() == adminComp.flattenToString()) {
      completeProvisioning(success = true)
    } else {
      tv?.text = "Provisioning target mismatch.\nExpected: ${adminComp.flattenToString()}\nGot: ${admin?.flattenToString()}"
    }
  }

  private fun completeProvisioning(success: Boolean) {
    val root = findViewById<android.view.View>(android.R.id.content)
    val tv = if (root is android.view.ViewGroup) {
      root.getChildAt(0) as? TextView
    } else {
      root as? TextView
    }

    if (!success) {
      tv?.text = "Provisioning failed."
      return
    }

    // Generate a recovery token for owner-controlled unenrollment
    val recoveryToken = java.util.UUID.randomUUID().toString()

    // Mark as device owner provisioned locally
    dpc.markDeviceOwnerProvisioned(recoveryToken)

    // Permit PhoneLink's accessibility service (user must still enable in Settings)
    val accResult = dpc.setPermittedAccessibilityServices(true)

    // Apply device owner restrictions
    val restResult = dpc.applyDeviceOwnerRestrictions()

    // Silently grant the storage permissions Device Owner is allowed to grant.
    val storageResult = dpc.grantStoragePermissions()

    tv?.text = buildString {
      appendLine("PhoneLink Device Owner provisioned")
      appendLine()
      appendLine("Recovery Token: $recoveryToken")
      appendLine("Save this token — it is required to unenroll from Device Owner.")
      appendLine()
      appendLine("Accessibility permitted: ${accResult["enabled"]}")
      appendLine("Note: User must still enable PhoneLink accessibility in Settings > Accessibility")
      appendLine()
      appendLine("Restrictions applied: ${(restResult["restrictions"] as? List<*>)?.joinToString(", ") ?: "none"}")
      appendLine("Storage grant: ${storageResult["result"]}")
      appendLine()
      appendLine("This screen will close in 10 seconds.")
    }

    // Open the app so it can consume the provisioning invite and pair itself.
    // getLaunchIntentForPackage() returns null because the launcher icon is hidden.
    try {
      val launch = Intent(this, Class.forName("$packageName.MainActivity")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
      }
      startActivity(launch)
    } catch (_: Exception) {
      // The receiver retries on the next app launch.
    }

    // Auto-close after 10 seconds
    Handler(Looper.getMainLooper()).postDelayed({
      finish()
    }, 10_000)
  }

  companion object {
    const val EXTRA_RECOVERY_TOKEN = "expo.modules.phonelink.RECOVERY_TOKEN"
  }
}
