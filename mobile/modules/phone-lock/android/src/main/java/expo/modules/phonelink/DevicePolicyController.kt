package expo.modules.phonelink

import android.Manifest
import android.annotation.SuppressLint
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment
import android.os.SystemClock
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
   * Locks accessibility to PhoneLink only (keeps it on, greys out others / prevents changes),
   * or clears the restriction (null = unrestricted).
   *
   * Note: setPermittedAccessibilityServices() takes PACKAGE names (not component names).
   */
  @Suppress("DEPRECATION")
  fun setPermittedAccessibilityServices(enable: Boolean, alsoForceEnable: Boolean = false): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) {
      return mapOf("result" to "error", "reason" to "device_owner_required")
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
      return mapOf("result" to "unsupported", "reason" to "api_below_android_5")
    }

    val serviceComp = ComponentName(context, PhoneLinkAccessibilityService::class.java)
    val serviceFlat = serviceComp.flattenToString()
    val packageName = context.packageName
    // null = no restriction; a list = only these PACKAGES may host accessibility services.
    val permittedServices: List<String>? = if (enable) listOf(packageName) else null

    if (enable && alsoForceEnable) {
      // Legacy/provisioning callers asked for lock + turn-on together;
      // the block action alone must not change the on/off state.
      forceEnableAccessibilityService(dpm, serviceFlat)
    }

    val currentPermitted = dpm.getPermittedAccessibilityServices(adminComp)
    if (currentPermitted?.toSet() != permittedServices?.toSet()) {
      val applied = dpm.setPermittedAccessibilityServices(adminComp, permittedServices)
      val actual = dpm.getPermittedAccessibilityServices(adminComp)
      if (actual?.toSet() != permittedServices?.toSet()) {
        return mapOf(
          "result" to "error",
          "reason" to "accessibility_policy_not_applied",
          "applied" to applied,
          "actual" to (actual ?: emptyList<String>()),
          "expected" to (permittedServices ?: emptyList<String>())
        )
      }
    }

    val permitted = dpm.getPermittedAccessibilityServices(adminComp)
    if (permitted?.toSet() != permittedServices?.toSet()) {
      return mapOf("result" to "error", "reason" to "accessibility_policy_not_applied")
    }
    val locked = permitted != null

    audit("accessibility_permitted_changed", mapOf(
      "enabled" to enable,
      "locked" to locked,
      "package" to packageName,
      "service" to serviceFlat,
      "permittedServices" to (permitted ?: emptyList<String>())
    ))
    return mapOf(
      "result" to "updated",
      "enabled" to enable,
      "locked" to locked,
      "package" to packageName,
      "service" to serviceFlat,
      "active" to PhoneLinkAccessibilityService.isActive(),
      "note" to if (enable) {
        "Accessibility locked to PhoneLink (service kept on; other services greyed out)"
      } else {
        "Accessibility restriction cleared; you can change Accessibility settings on the device"
      }
    )
  }

  /** Force-enable our accessibility service via Device Owner secure setting. Returns verified write success. */
  private fun forceEnableAccessibilityService(dpm: DevicePolicyManager, serviceFlat: String): Boolean {
    return try {
      val current = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
      val parts = current.split(":").map { it.trim() }.filter { it.isNotEmpty() }.toMutableList()
      if (!parts.contains(serviceFlat)) parts.add(serviceFlat)
      val value = parts.joinToString(":")
      var wrote = false
      try {
        dpm.setSecureSetting(adminComp, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, value)
        dpm.setSecureSetting(adminComp, Settings.Secure.ACCESSIBILITY_ENABLED, "1")
        wrote = true
      } catch (_: Exception) {
        // Fallback for environments where setSecureSetting is unavailable.
        if (context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED) {
          Settings.Secure.putString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, value)
          Settings.Secure.putString(context.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, "1")
          wrote = true
        }
      }
      // Some OEMs accept the write then drop our entry; verify read-back.
      wrote && isAccessibilityEnabledInSettings()
    } catch (_: Exception) {
      false
    }
  }

  /** Remove our accessibility service from the enabled list via Device Owner secure setting. */
  private fun disableAccessibilityService(dpm: DevicePolicyManager, serviceFlat: String): Boolean {
    return try {
      val current = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
      val parts = current.split(":").map { it.trim() }.filter { it.isNotEmpty() && it != serviceFlat }.toMutableList()
      val value = parts.joinToString(":")
      var wrote = false
      try {
        dpm.setSecureSetting(adminComp, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, value)
        dpm.setSecureSetting(adminComp, Settings.Secure.ACCESSIBILITY_ENABLED, if (value.isEmpty()) "0" else "1")
        wrote = true
      } catch (_: Exception) {
        if (context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED) {
          Settings.Secure.putString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, value)
          Settings.Secure.putString(context.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, if (value.isEmpty()) "0" else "1")
          wrote = true
        }
      }
      wrote && !isAccessibilityEnabledInSettings()
    } catch (_: Exception) {
      false
    }
  }

  /** Whether our service is listed in Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES. */
  fun isAccessibilityEnabledInSettings(): Boolean {
    return try {
      val flat = ComponentName(context, PhoneLinkAccessibilityService::class.java).flattenToString()
      val current = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
      current.split(":").map { it.trim() }.contains(flat)
    } catch (_: Exception) {
      false
    }
  }

  /** Poll until the accessibility service binds (or times out). Secure-setting writes bind async. */
  fun waitForAccessibilityActive(timeoutMs: Long): Boolean {
    if (PhoneLinkAccessibilityService.isActive()) return true
    val deadline = System.currentTimeMillis() + timeoutMs
    while (System.currentTimeMillis() < deadline) {
      Thread.sleep(100)
      if (PhoneLinkAccessibilityService.isActive()) return true
    }
    return PhoneLinkAccessibilityService.isActive()
  }

  /**
   * Turn PhoneLink accessibility on/off (secure setting only; the permitted
   * lock is separate — see setPermittedAccessibilityServices). Requires
   * Device Owner; callers fall back to Android Settings otherwise.
   */
  fun setAccessibilityEnabled(on: Boolean, waitMs: Long = 5000): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager", "enabled" to on, "active" to PhoneLinkAccessibilityService.isActive())
    if (!isDeviceOwner()) {
      return mapOf(
        "result" to "error", "reason" to "device_owner_required",
        "enabled" to on, "active" to PhoneLinkAccessibilityService.isActive(), "deviceOwner" to false
      )
    }
    val serviceFlat = ComponentName(context, PhoneLinkAccessibilityService::class.java).flattenToString()
    if (on) {
      val wrote = forceEnableAccessibilityService(dpm, serviceFlat)
      val active = waitForAccessibilityActive(waitMs)
      audit("accessibility_state_changed", mapOf("enabled" to true, "active" to active, "wrote" to wrote))
      val base = mapOf(
        "enabled" to true, "active" to active, "wroteSetting" to wrote,
        "deviceOwner" to true, "locked" to isAccessibilityLocked()
      )
      return if (active) base + mapOf("result" to "on")
      else base + mapOf(
        "result" to "error",
        "reason" to if (wrote) "service_did_not_start" else "secure_setting_write_failed"
      )
    }
    val wrote = disableAccessibilityService(dpm, serviceFlat)
    var active = PhoneLinkAccessibilityService.isActive()
    val deadline = System.currentTimeMillis() + 2000
    while (active && System.currentTimeMillis() < deadline) {
      Thread.sleep(100)
      active = PhoneLinkAccessibilityService.isActive()
    }
    audit("accessibility_state_changed", mapOf("enabled" to false, "active" to active, "wrote" to wrote))
    val locked = isAccessibilityLocked()
    val base = mapOf(
      "enabled" to false, "active" to active, "wroteSetting" to wrote,
      "deviceOwner" to true, "locked" to locked
    )
    return when {
      !wrote -> base + mapOf("result" to "error", "reason" to "secure_setting_write_failed")
      active -> base + mapOf("result" to "error", "reason" to "service_did_not_stop")
      else -> base + mapOf(
        "result" to "off",
        "note" to if (locked) "Accessibility policy lock is still on; enforcement may turn PhoneLink back on" else "Accessibility service turned off"
      )
    }
  }

  /** Re-apply lock: keep PhoneLink permitted and force-enabled while restriction is active. */
  fun enforceAccessibilityLock(): Boolean {
    val dpm = dpm ?: return false
    if (!isDeviceOwner() || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return false
    val permitted = dpm.getPermittedAccessibilityServices(adminComp) ?: return false
    val serviceComp = ComponentName(context, PhoneLinkAccessibilityService::class.java)
    val serviceFlat = serviceComp.flattenToString()
    val packageName = context.packageName
    // Ensure policy still points to our package only.
    if (permitted.toSet() != setOf(packageName)) {
      try { dpm.setPermittedAccessibilityServices(adminComp, listOf(packageName)) } catch (_: Exception) {}
    }
    // Keep our service enabled (re-apply secure setting). This makes guest toggles snap back.
    forceEnableAccessibilityService(dpm, serviceFlat)
    // Also re-apply the permitted list after forcing enable, to keep the restriction enforced.
    try { dpm.setPermittedAccessibilityServices(adminComp, listOf(packageName)) } catch (_: Exception) {}
    return true
  }

  /** Returns whether PhoneLink's accessibility service is permitted by Device Owner policy. */
  fun isAccessibilityPermitted(): Boolean {
    val dpm = dpm ?: return false
    if (!isDeviceOwner()) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return false
    val current = dpm.getPermittedAccessibilityServices(adminComp) ?: return true
    return current.contains(context.packageName)
  }

  /** Returns whether an explicit Device Owner accessibility restriction is active. */
  fun isAccessibilityLocked(): Boolean {
    val dpm = dpm ?: return false
    if (!isDeviceOwner() || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return false
    return dpm.getPermittedAccessibilityServices(adminComp) != null
  }

  /** Returns the currently permitted accessibility services. */
  fun getPermittedAccessibilityServices(): List<String> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return emptyList()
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

    // Protect PhoneLink itself from uninstall, but allow uninstalling other apps.
    try {
      dpm.setUninstallBlocked(adminComp, context.packageName, true)
    } catch (_: Exception) { /* best-effort */ }
    // Remove legacy global uninstall restriction if it was applied before.
    try {
      dpm.clearUserRestriction(adminComp, "no_uninstall_apps")
    } catch (_: Exception) { /* best-effort */ }

    // Block safe boot (prevents bypassing device admin on reboot)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      dpm.addUserRestriction(adminComp, "no_safe_boot")
    }

    // Block account management changes (prevents removing managed accounts)
    dpm.addUserRestriction(adminComp, "no_account_management")

    audit("device_owner_restrictions_applied", emptyMap())
    return mapOf("result" to "applied", "restrictions" to listOf(
      "block_uninstall_phonelink",
      "disallow_safe_boot",
      "disallow_account_management"
    ))
  }

  /** Clears all device owner restrictions (called during unenrollment). */
  fun clearDeviceOwnerRestrictions(): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    // Allow PhoneLink to be uninstalled again (when no longer Device Owner / during unenroll).
    try {
      dpm.setUninstallBlocked(adminComp, context.packageName, false)
    } catch (_: Exception) { /* ignore */ }
    for (restriction in listOf(
      "no_uninstall_apps",
      "no_safe_boot",
      "no_account_management"
    )) {
      try {
        dpm.clearUserRestriction(adminComp, restriction)
      } catch (_: Exception) { /* best-effort */ }
    }
    audit("device_owner_restrictions_cleared", emptyMap())
    return mapOf("result" to "cleared")
  }

  /** Block or allow installing apps globally (Device Owner). Does not affect PhoneLink uninstall protection. */
  fun setInstallAppsBlocked(blocked: Boolean): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) {
      return mapOf("result" to "error", "reason" to "device_owner_required")
    }
    try {
      if (blocked) dpm.addUserRestriction(adminComp, "no_install_apps")
      else dpm.clearUserRestriction(adminComp, "no_install_apps")
    } catch (e: Exception) {
      return mapOf("result" to "error", "reason" to (e.message ?: "failed"))
    }
    audit("install_apps_blocked_changed", mapOf("blocked" to blocked))
    return mapOf("result" to "applied", "installBlocked" to blocked)
  }

  /** Block or allow uninstalling apps globally (Device Owner). Keeps PhoneLink itself uninstall-blocked. */
  fun setUninstallAppsBlocked(blocked: Boolean): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) {
      return mapOf("result" to "error", "reason" to "device_owner_required")
    }
    try {
      // Always keep PhoneLink itself protected from uninstall.
      try { dpm.setUninstallBlocked(adminComp, context.packageName, true) } catch (_: Exception) {}
      if (blocked) dpm.addUserRestriction(adminComp, "no_uninstall_apps")
      else dpm.clearUserRestriction(adminComp, "no_uninstall_apps")
    } catch (e: Exception) {
      return mapOf("result" to "error", "reason" to (e.message ?: "failed"))
    }
    audit("uninstall_apps_blocked_changed", mapOf("blocked" to blocked))
    return mapOf("result" to "applied", "uninstallBlocked" to blocked, "phonelinkUninstallBlocked" to true)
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

  // ============ Storage Policy ============

  /**
   * Silently grants the legacy storage runtime permissions. Device Owner only.
   * On Android 13+ the manifest caps these at API 32, so MANAGE_EXTERNAL_STORAGE
   * (All files access) must be granted to the app through the provisioning policy.
   */
  @Suppress("DEPRECATION")
  fun grantStoragePermissions(): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) return mapOf("result" to "error", "reason" to "device_owner_required")
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      return mapOf("result" to "skipped", "reason" to "api_below_android_6")
    }
    val granted = mutableListOf<String>()
    val failed = mutableListOf<String>()
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2) {
      for (permission in listOf(
        Manifest.permission.READ_EXTERNAL_STORAGE,
        Manifest.permission.WRITE_EXTERNAL_STORAGE
      )) {
        try {
          dpm.setPermissionGrantState(
            adminComp,
            context.packageName,
            permission,
            DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
          )
          granted.add(permission.substringAfterLast('.'))
        } catch (e: Exception) {
          failed.add("${permission.substringAfterLast('.')}: ${e.message}")
        }
      }
    }
    val allFiles = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      true
    }
    audit("storage_permissions_granted", mapOf("granted" to granted, "allFiles" to allFiles))
    return mapOf("result" to "applied", "granted" to granted, "failed" to failed, "allFiles" to allFiles)
  }

  // ============ Location Policy ============

  /** Returns whether the system location master switch is currently on. */
  fun isLocationEnabled(): Boolean {
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as? android.location.LocationManager
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      lm?.isLocationEnabled ?: false
    } else {
      @Suppress("DEPRECATION")
      Settings.Secure.getInt(
        context.contentResolver,
        Settings.Secure.LOCATION_MODE,
        Settings.Secure.LOCATION_MODE_OFF
      ) != Settings.Secure.LOCATION_MODE_OFF
    }
  }

  /** Silently grants the location runtime permissions. Device Owner only. */
  @Suppress("DEPRECATION")
  fun grantLocationPermissions(): Map<String, Any?> {
    val dpm = dpm ?: return mapOf("result" to "error", "reason" to "no_device_policy_manager")
    if (!isDeviceOwner()) return mapOf("result" to "error", "reason" to "device_owner_required")
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      return mapOf("result" to "skipped", "reason" to "api_below_android_6")
    }
    val permissions = mutableListOf(
      Manifest.permission.ACCESS_FINE_LOCATION,
      Manifest.permission.ACCESS_COARSE_LOCATION
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      permissions.add(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    }
    val granted = mutableListOf<String>()
    val failed = mutableListOf<String>()
    for (permission in permissions) {
      try {
        dpm.setPermissionGrantState(
          adminComp,
          context.packageName,
          permission,
          DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
        )
        granted.add(permission.substringAfterLast('.'))
      } catch (e: Exception) {
        failed.add("${permission.substringAfterLast('.')}: ${e.message}")
      }
    }
    return mapOf("granted" to granted, "failed" to failed)
  }

  /**
   * Turns the system location master switch on or off without user interaction.
   *
   * Prefers the Device Owner API (Android 11+), then the device-owner secure-settings
   * path, then a provisioned WRITE_SECURE_SETTINGS grant. Optionally applies the
   * no_config_location user restriction so the switch cannot be turned off again.
   */
  @Suppress("DEPRECATION")
  fun setLocationEnabled(enabled: Boolean, lock: Boolean = false): Map<String, Any?> {
    val dpm = dpm
    val owner = isDeviceOwner()
    val permissions = if (enabled && owner) grantLocationPermissions() else emptyMap<String, Any?>()
    var method: String? = null
    var error: String? = null

    if (owner && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        dpm?.setLocationEnabled(adminComp, enabled)
        method = "device-owner"
      } catch (e: Exception) {
        error = e.message
      }
    }

    if (method == null && owner && dpm != null) {
      try {
        dpm.setSecureSetting(
          adminComp,
          Settings.Secure.LOCATION_MODE,
          if (enabled) Settings.Secure.LOCATION_MODE_HIGH_ACCURACY.toString() else Settings.Secure.LOCATION_MODE_OFF.toString()
        )
        method = "device-owner-secure-setting"
      } catch (e: Exception) {
        error = e.message
      }
    }

    if (method == null &&
      context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED
    ) {
      try {
        Settings.Secure.putInt(
          context.contentResolver,
          Settings.Secure.LOCATION_MODE,
          if (enabled) Settings.Secure.LOCATION_MODE_HIGH_ACCURACY else Settings.Secure.LOCATION_MODE_OFF
        )
        method = "write-secure-settings"
      } catch (e: Exception) {
        error = e.message
      }
    }

    if (method == null) {
      return mapOf(
        "result" to "error",
        "reason" to "device_owner_or_write_secure_settings_required",
        "deviceOwner" to owner,
        "error" to error
      )
    }

    if (owner && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      try {
        if (lock) dpm?.addUserRestriction(adminComp, "no_config_location")
        else dpm?.clearUserRestriction(adminComp, "no_config_location")
      } catch (_: Exception) { /* restriction may be unsupported */ }
    }

    val out = mutableMapOf<String, Any?>(
      "result" to "applied",
      "enabled" to enabled,
      "method" to method,
      "deviceOwner" to owner,
      "locationEnabled" to isLocationEnabled(),
      "locked" to (lock && owner)
    )
    out.putAll(permissions)
    audit("location_set", mapOf("enabled" to enabled, "method" to method, "lock" to lock))
    return out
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
