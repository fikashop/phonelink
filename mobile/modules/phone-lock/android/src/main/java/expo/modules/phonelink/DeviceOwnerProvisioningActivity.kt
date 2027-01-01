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
 * Android 12+ uses the admin-integrated flow instead: the Setup Wizard starts the DPC with
 * ACTION_GET_PROVISIONING_MODE, where the DPC picks the management mode, and later with
 * ACTION_ADMIN_POLICY_COMPLIANCE, where the DPC applies its policies and reports success.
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
    root.text = "Setting up PhoneLink..."
    root.textSize = 18f
    root.setPadding(24, 24, 24, 24)
    setContentView(root)

    val provisionIntent = intent
    val action = provisionIntent.action

    when {
      // Android 12+ admin-integrated flow (QR / zero-touch / NFC).
      DevicePolicyManager.ACTION_GET_PROVISIONING_MODE == action -> {
        handleGetProvisioningMode(provisionIntent)
      }
      DevicePolicyManager.ACTION_ADMIN_POLICY_COMPLIANCE == action -> {
        handleAdminPolicyCompliance(provisionIntent)
      }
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

  private fun readAdminExtras(intent: Intent): PersistableBundle? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(
        DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE,
        PersistableBundle::class.java
      )
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
    }

  /**
   * Android 12+ handler: tell the Setup Wizard to provision a fully managed device. The admin
   * extras are saved here and echoed in the result so they also reach [handleAdminPolicyCompliance].
   */
  private fun handleGetProvisioningMode(intent: Intent) {
    val extras = readAdminExtras(intent)
    DeviceOperations.saveProvisioningConfig(this, extras)

    val result = Intent().apply {
      putExtra(
        DevicePolicyManager.EXTRA_PROVISIONING_MODE,
        DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE
      )
      if (extras != null) {
        putExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE, extras)
      }
    }
    DeviceOperations.logAuditEvent(this, "get_provisioning_mode", emptyMap())
    setResult(RESULT_OK, result)
    finish()
  }

  /**
   * Android 12+ handler: the DPC is now Device Owner. Save the provisioning extras, apply the
   * default policies, and let the Setup Wizard continue. Linking (invite acceptance) happens when
   * MainActivity starts, same as the legacy flow.
   */
  private fun handleAdminPolicyCompliance(intent: Intent) {
    DeviceOperations.saveProvisioningConfig(this, readAdminExtras(intent))

    val defaults = try {
      DeviceOperations.applyProvisioningDefaults(this)
    } catch (e: Exception) {
      DeviceOperations.logAuditEvent(
        this,
        "admin_policy_compliance_failed",
        mapOf("reason" to (e.message ?: "unknown"))
      )
      mapOf("result" to "error", "reason" to (e.message ?: "unknown"))
    }
    DeviceOperations.logAuditEvent(
      this,
      "admin_policy_compliance",
      mapOf("result" to defaults["result"].toString())
    )

    setResult(RESULT_OK, Intent())
    finish()
    launchMainActivity()
  }

  private fun launchMainActivity() {
    try {
      val launch = Intent(this, Class.forName("$packageName.MainActivity")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
      }
      startActivity(launch)
    } catch (_: Exception) {
      // Background activity starts may be blocked during setup; the app picks up the
      // provisioning config on its next launch instead.
    }
  }

  private fun handleProvisioningIntent(intent: Intent) {
    DeviceOperations.saveProvisioningConfig(this, readAdminExtras(intent))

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
    val accResult = dpc.setPermittedAccessibilityServices(true, alsoForceEnable = true)

    // Apply device owner restrictions
    val restResult = dpc.applyDeviceOwnerRestrictions()

    // Silently grant the storage + location permissions Device Owner can grant.
    val storageResult = dpc.grantStoragePermissions()
    val locationResult = runCatching { dpc.grantLocationPermissions() }
      .getOrElse { mapOf("result" to "error", "reason" to (it.message ?: "location grant failed")) }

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
      appendLine("Location grant: ${(locationResult["granted"] as? List<*>)?.joinToString(", ") ?: locationResult["result"]}")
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
