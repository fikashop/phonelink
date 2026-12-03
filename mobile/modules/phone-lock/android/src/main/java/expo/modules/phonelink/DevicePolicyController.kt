package expo.modules.phonelink

import android.annotation.SuppressLint
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.Environment
import android.provider.Settings
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * Device Owner (DPC) controller.
 *
 * Wraps DevicePolicyManager operations for provisioning, permitted accessibility services,
 * device restrictions, uninstall prevention, and owner-controlled unenrollment.
 *
 * All operations are audited to a local log file for remote-command accountability.
 */
class DevicePolicyController(private val context: Context) {

  private val dpm: DevicePolicyManager? =
    context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager

  private val adminComp: ComponentName =
    ComponentName(context, PhoneLinkReceiver::class.java)

  private val auditQueue = ConcurrentLinkedQueue<String>()

  companion object {
    const val PREFS_DPC = "phonelink_dpc_prefs"
    const val KEY_DEVICE_OWNER_SET = "dpc_device_owner_set"
    const val KEY_RECOVERY_TOKEN = "dpc_recovery_token"
    const val KEY_ACCESSIBILITY_PERMITTED = "dpc_accessibility_permitted"
  }

  init {
    // Flush audit queue periodically
    context.mainLooper?.let { looper ->
      android.os.Handler(looper).postDelayed(object : Runnable {
        override fun run() {
          flushAudit()
          android.os.Handler(looper).postDelayed(this, 30_000)
        }
      }, 30_000)
    }
  }

  // ============ Device Owner Provisioning ============

  /** Returns true if this app is the device owner. */
  fun isDeviceOwner(): Boolean =
    dpm?.isDeviceOwnerApp(context.packageName) ?: false

  /** Returns true if device admin is active (but not necessarily device owner). */
  fun isAdminActive(): Boolean =
    dpm?.isAdminActive(adminComp) ?: false

  /**
   * Marks this app as having been provisioned as Device Owner.
   * Called after successful dpm.setDeviceOwner() via ADB or provisioning flow.
   * Note: actual Device Owner status is determined by the system; this only tracks local state.
   */
  fun markDeviceOwnerProvisioned(recoveryToken: String) {
    val prefs = context.getSharedPreferences(PREFS_DPC, Context.MODE_PRIVATE)
    prefs.edit()
      .putBoolean(KEY_DEVICE_OWNER_SET, true)
      .putString(KEY_RECOVERY_TOKEN, recoveryToken)
      .apply()
    audit("device_owner_provisioned", mapOf("token" to recoveryToken))
  }

  /** Returns the stored recovery token, or null if not set. */
  fun getRecoveryToken(): String? {
    val prefs = context.getSharedPreferences(PREFS_DPC, Context.MODE_PRIVATE)
    return prefs.getString(KEY_RECOVERY_TOKEN, null)
  }

  /**
   * Owner-controlled unenrollment. Requires a valid recovery token.
   * Clears device owner status, permitted accessibility services, and device restrictions.
   */
  @Suppress("DEPRECATION")
  fun unenroll(recoveryToken: String): Map<String, Any?> {
    val stored = getRecoveryToken()
    if (stored == null || stored != recoveryToken) {
      audit("unenroll_rejected", mapOf("reason" to "invalid_recovery_token"))
      return mapOf("result" to "rejected", "reason" to "invalid_recovery_token")
    }

    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")

    // Clear permitted accessibility services
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        dpm.setPermittedAccessibilityServices(adminComp, null)
      } catch (_: Exception) {
        // Ignore — may already be cleared
      }
    }

    // Clear device restrictions
    clearDeviceOwnerRestrictions()

    // Clear local DPC state
    val prefs = context.getSharedPreferences(PREFS_DPC, Context.MODE_PRIVATE)
    prefs.edit().clear().apply()

    audit("device_owner_unenrolled", emptyMap())

    return mapOf(
      "result" to "unenrolled",
      "message" to "Device Owner unenrolled locally. Run 'adb shell dpm remove-active-admin --user current expo.modules.phonelink.PhoneLinkReceiver' to fully remove admin."
    )
  }

  // ============ Permitted Accessibility Services ============

  /**
   * Configures which accessibility services are permitted on this device.
   * Requires Device Owner. Only adds PhoneLink's own accessibility service to the permitted list;
   * the end user must still manually enable it in Settings > Accessibility.
   * This does NOT auto-enable or permanently lock the accessibility service.
   */
  @Suppress("DEPRECATION")
  fun setPermittedAccessibilityServices(enable: Boolean): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) {
      return mapOf("result" to "error", "reason" to "device_owner_required")
    }

    val serviceComp = ComponentName(context, PhoneLinkAccessibilityService::class.java)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val current: List<String> = dpm.getPermittedAccessibilityServices(adminComp) ?: emptyList()
      val serviceFlat = serviceComp.flattenToString()
      val updated: List<String> = if (enable) {
        if (current.contains(serviceFlat)) current else current + serviceFlat
      } else {
        current.filter { it != serviceFlat }
      }
      dpm.setPermittedAccessibilityServices(adminComp, updated)
    } else {
      // Pre-Android 11: no permitted-services API; accessibility is fully user-controlled
      return mapOf("result" to "unsupported", "reason" to "api_below_android_11")
    }

    val prefs = context.getSharedPreferences(PREFS_DPC, Context.MODE_PRIVATE)
    prefs.edit().putBoolean(KEY_ACCESSIBILITY_PERMITTED, enable).apply()

    audit("accessibility_permitted_changed", mapOf("enabled" to enable, "service" to serviceComp.flattenToString()))
    return mapOf(
      "result" to "updated",
      "enabled" to enable,
      "service" to serviceComp.flattenToString(),
      "note" to "User must still enable the accessibility service in Settings > Accessibility"
    )
  }

  /** Returns whether PhoneLink's accessibility service is in the permitted list. */
  fun isAccessibilityPermitted(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val dpm = dpm ?: return false
    if (!isDeviceOwner()) return false
    val current: List<String> = dpm.getPermittedAccessibilityServices(adminComp) ?: emptyList()
    val serviceFlat = ComponentName(context, PhoneLinkAccessibilityService::class.java).flattenToString()
    return current.contains(serviceFlat)
  }

  /** Returns the currently permitted accessibility services. */
  fun getPermittedAccessibilityServices(): List<String> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList()
    val dpm = dpm ?: return emptyList()
    if (!isDeviceOwner()) return emptyList()
    return dpm.getPermittedAccessibilityServices(adminComp) ?: emptyList()
  }

  // ============ Device Restrictions ============

  /**
   * Applies Device Owner restrictions to prevent ordinary uninstallation and tampering.
   * These are user-restrictions enforced by the system, not a guarantee against rooted bypass.
   */
  fun applyDeviceOwnerRestrictions(): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) {
      return mapOf("result" to "error", "reason" to "device_owner_required")
    }

    // Block uninstallation of apps (including this one) by ordinary users
    dpm.addUserRestriction(adminComp, "no_uninstall_apps")

    // Block safe boot (prevents bypassing device admin on reboot)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      dpm.addUserRestriction(adminComp, "no_safe_boot")
    }

    // Block account management changes (prevents removing managed accounts)
    dpm.addUserRestriction(adminComp, "no_account_management")

    audit("device_owner_restrictions_applied", emptyMap())
    return mapOf("result" to "applied", "restrictions" to listOf(
      "disallow_uninstall_apps",
      "disallow_safe_boot",
      "disallow_account_management"
    ))
  }

  /** Clears all device owner restrictions (called during unenrollment). */
  fun clearDeviceOwnerRestrictions(): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    // removeUserRestriction may not exist on all API levels — use reflection
    for (restriction in listOf("no_uninstall_apps", "no_safe_boot", "no_account_management")) {
      try {
        dpm::class.java.getMethod("removeUserRestriction", ComponentName::class.java, String::class.java)
          .invoke(dpm, adminComp, restriction)
      } catch (_: Exception) { /* method may not exist on this API level */ }
    }
    audit("device_owner_restrictions_cleared", emptyMap())
    return mapOf("result" to "cleared")
  }

  // ============ Password / Lock Policies ============

  @Suppress("DEPRECATION")
  fun setPasswordComplexity(complexity: Int): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) {
      return mapOf("result" to "error", "reason" to "device_owner_required")
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      dpm.requiredPasswordComplexity = complexity
      audit("password_complexity_set", mapOf("complexity" to complexity))
      return mapOf("result" to "applied", "complexity" to complexity)
    }
    return mapOf("result" to "unsupported", "reason" to "api_below_android_12")
  }

  @Suppress("DEPRECATION")
  fun setMinimumPasswordLength(length: Int): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isAdminActive()) {
      return mapOf("result" to "error", "reason" to "admin_not_active")
    }
    dpm.setPasswordMinimumLength(adminComp, length.coerceIn(1, 16))
    audit("password_min_length_set", mapOf("length" to length))
    return mapOf("result" to "applied", "length" to length)
  }

  // ============ Audit Logging ============

  private fun audit(action: String, data: Map<String, Any?>) {
    val entry = AuditEntry(action, data)
    auditQueue.offer(entry.toJsonLine())
    // Flush immediately for critical actions
    if (action == "device_owner_unenrolled" || action == "device_owner_provisioned") {
      flushAudit()
    }
  }

  private fun flushAudit() {
    val entries = mutableListOf<String>()
    var entry: String? = auditQueue.poll()
    while (entry != null) {
      entries.add(entry)
      entry = auditQueue.poll()
    }
    if (entries.isEmpty()) return

    val logDir = File(context.getExternalFilesDir(null), "dpc-audit")
    logDir.mkdirs()
    val logFile = File(logDir, "audit-${SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())}.log")
    try {
      java.io.FileWriter(logFile, true).use { writer ->
        for (entry in entries) {
          writer.append(entry)
          writer.append("\n")
        }
      }
    } catch (_: Exception) {
      // Silently ignore audit write failures — never block operations
    }
  }

  fun getAuditLogs(limit: Int = 100): List<String> {
    val logDir = File(context.getExternalFilesDir(null), "dpc-audit")
    if (!logDir.exists()) return emptyList()
    val files = logDir.listFiles()?.sortedByDescending { it.lastModified() } ?: return emptyList()
    val result = mutableListOf<String>()
    for (f in files) {
      if (result.size >= limit) break
      try {
        java.io.FileReader(f).buffered().useLines { lines ->
          for (line in lines) {
            result.add(line)
            if (result.size >= limit) break
          }
        }
      } catch (_: Exception) { /* ignore */ }
    }
    return result
  }

  // ============ Provisioning Helper ============

  /** Returns the ADB command to provision this app as Device Owner. */
  fun getProvisionCommand(): String =
    "adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver"

  /** Returns true if the device appears to be unprovisioned (no device owner set). */
  fun isUnprovisioned(): Boolean =
    !isDeviceOwner()

  private data class AuditEntry(
    val action: String,
    val data: Map<String, Any?>,
    val timestamp: Long = System.currentTimeMillis()
  ) {
    fun toJsonLine(): String {
      val sb = StringBuilder()
      sb.append("{\"t\":").append(timestamp).append(",\"a\":\"").append(action).append("\",\"d\":{")
      val pairs = data.map { "\"${it.key}\":" + DeviceOperations.toJson(it.value) }
      sb.append(pairs.joinToString(","))
      sb.append("}}")
      return sb.toString()
    }
  }
}
