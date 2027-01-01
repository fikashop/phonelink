package expo.modules.phonelink

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import android.widget.Toast
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.URL
import java.net.NetworkInterface
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Shared native device, MDM, filesystem, location, and control operations.
 * Usable both from PhoneLinkModule (JS bridge) and PhoneLinkForegroundService (24/7 background).
 */
object DeviceOperations {
  const val ROOT = "/storage/emulated/0"
  const val PREFS_NAME = "phonelink_native_prefs"
  const val KEY_ROLE = "role"
  const val KEY_WS_URL = "ws_url"
  const val KEY_SCREEN_WS_URL = "screen_ws_url"
  const val KEY_DEVICE_TOKEN = "device_token"
  const val KEY_DEVICE_ID = "device_id"
  const val KEY_REGISTERED = "client_registered"
  const val KEY_ADMIN_PIN_HASH = "admin_pin_hash"
  const val KEY_PROVISION_SERVER_URL = "provision_server_url"
  const val KEY_PROVISION_INVITE_TOKEN = "provision_invite_token"
  const val KEY_PROVISION_ADMIN_EMAIL = "provision_admin_email"
  const val KEY_PROVISION_ALIAS = "provision_alias"
  private const val PASSWORD_QUALITY_MANAGED = 0x00080000

  private val mainHandler = Handler(Looper.getMainLooper())

  fun admin(context: Context): DevicePolicyManager? =
    context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager

  fun adminComponent(context: Context): ComponentName =
    ComponentName(context, PhoneLinkReceiver::class.java)

  fun isAdminActive(context: Context): Boolean =
    admin(context)?.isAdminActive(adminComponent(context)) ?: false

  fun isDeviceOwner(context: Context): Boolean =
    admin(context)?.isDeviceOwnerApp(context.packageName) ?: false

  fun hasStorageAccess(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }

  fun hasLocationPermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

  fun hasBackgroundLocationPermission(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
    } else {
      hasLocationPermission(context)
    }

  fun hasMicrophonePermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

  fun isIgnoringBatteryOptimizations(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
    return pm.isIgnoringBatteryOptimizations(context.packageName)
  }

  fun enforceAccessibilityLock(context: Context): Boolean =
    dpcController(context).enforceAccessibilityLock()

  fun grantsMap(context: Context): Map<String, Any?> = mapOf(
    "admin" to isAdminActive(context),
    "deviceOwner" to isDeviceOwner(context),
    "storage" to hasStorageAccess(context),
    "accessibility" to PhoneLinkAccessibilityService.isActive(),
    "location" to hasLocationPermission(context),
    "backgroundLocation" to hasBackgroundLocationPermission(context),
    "batteryUnrestricted" to isIgnoringBatteryOptimizations(context),
    "microphone" to hasMicrophonePermission(context)
  )

  fun lockScreen(context: Context): String {
    val dpm = admin(context)
    if (dpm != null && dpm.isAdminActive(adminComponent(context))) {
      dpm.lockNow()
      return "locked"
    }
    val service = PhoneLinkAccessibilityService.instance()
    if (service != null && service.globalAction("lock")) {
      return "locked-accessibility"
    }
    return "no-admin"
  }

  fun unlockScreen(context: Context, pin: String): Map<String, Any?> {
    if (pin.isEmpty()) return mapOf("result" to "missing-pin", "reason" to "usage: unlock <pin>")

    val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (keyguard != null && !keyguard.isKeyguardLocked) {
      return mapOf("result" to "already-unlocked")
    }

    val wake = wakeScreen(context)
    var service = PhoneLinkAccessibilityService.instance()
    if (service == null) {
      // Force-enable first (Device Owner secure setting), then re-check —
      // the system binds the service asynchronously.
      val dpc = dpcController(context)
      if (dpc.isDeviceOwner()) {
        dpc.setAccessibilityEnabled(true, 3000)
        service = PhoneLinkAccessibilityService.instance()
      }
      if (service == null) {
        return mapOf(
          "result" to "accessibility-disabled",
          "reason" to "enable the PhoneLink accessibility service on the phone",
          "wake" to wake["result"],
          "forceAttempted" to dpc.isDeviceOwner(),
          "deviceOwner" to dpc.isDeviceOwner()
        )
      }
    }

    return service.unlockWithPin(pin) + mapOf("wake" to wake["result"])
  }

  fun wipeDevice(context: Context, wipeExternal: Boolean = false): Map<String, Any?> {
    val dpm = admin(context) ?: throw IllegalStateException("DevicePolicyManager unavailable")
    if (!dpm.isAdminActive(adminComponent(context))) {
      throw IllegalStateException("Device admin is not active on this phone")
    }
    val flags = if (wipeExternal) DevicePolicyManager.WIPE_EXTERNAL_STORAGE else 0
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      // wipeData() throws for apps targeting Android 14+ when called from the primary user;
      // wipeDevice() is the replacement that wipes the whole device regardless of user.
      dpm.wipeDevice(flags)
    } else {
      dpm.wipeData(flags)
    }
    return mapOf("result" to "wiping", "wipeExternal" to wipeExternal)
  }

  @Suppress("DEPRECATION")
  fun setPasswordRules(context: Context, minLength: Int, pinOnly: Boolean, minNumeric: Int): Map<String, Any?> {
    val dpm = admin(context) ?: throw IllegalStateException("DevicePolicyManager unavailable")
    val comp = adminComponent(context)
    if (!dpm.isAdminActive(comp)) {
      throw IllegalStateException("Device admin is not active on this phone")
    }
    val owner = dpm.isDeviceOwnerApp(context.packageName)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && owner) {
      val complexity = when {
        minLength >= 8 && !pinOnly -> DevicePolicyManager.PASSWORD_COMPLEXITY_HIGH
        minLength >= 6 -> DevicePolicyManager.PASSWORD_COMPLEXITY_MEDIUM
        else -> DevicePolicyManager.PASSWORD_COMPLEXITY_LOW
      }
      dpm.requiredPasswordComplexity = complexity
      return mapOf("result" to "applied", "method" to "device-owner-complexity", "minLength" to minLength, "pinOnly" to pinOnly)
    }

    return try {
      val quality = if (pinOnly) {
        DevicePolicyManager.PASSWORD_QUALITY_NUMERIC
      } else {
        DevicePolicyManager.PASSWORD_QUALITY_ALPHANUMERIC
      }
      dpm.setPasswordQuality(comp, quality)
      dpm.setPasswordMinimumLength(comp, minLength.coerceIn(4, 16))
      if (pinOnly) {
        dpm.setPasswordMinimumNumeric(comp, minNumeric.coerceIn(1, minLength.coerceIn(4, 16)))
      }
      mapOf(
        "result" to "applied",
        "method" to if (owner) "device-owner" else "device-admin",
        "minLength" to minLength,
        "pinOnly" to pinOnly
      )
    } catch (e: SecurityException) {
      throw IllegalStateException("Android ${Build.VERSION.RELEASE} requires Device Owner mode for password rules: ${e.message}")
    }
  }

  @Suppress("DEPRECATION")
  fun setLockPassword(context: Context, newPassword: String): Map<String, Any?> {
    if (newPassword.length < 4) throw IllegalArgumentException("Lock PIN/password must be at least 4 characters")
    val dpm = admin(context) ?: throw IllegalStateException("DevicePolicyManager unavailable")
    val comp = adminComponent(context)
    if (!dpm.isAdminActive(comp)) {
      throw IllegalStateException("Device admin is not active on this phone")
    }

    val owner = dpm.isDeviceOwnerApp(context.packageName)

    // API 26+ rejects DevicePolicyManager.resetPassword() for device/profile owners
    // (SecurityException). Device Owner must use secure passcode reset with a token.
    if (owner && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      return resetPasswordWithToken(context, dpm, comp, newPassword)
    }

    return try {
      val ok = dpm.resetPassword(newPassword, 0)
      if (!ok) throw IllegalStateException("System rejected lock password update (check password rules or Android version restrictions)")
      mapOf("result" to "updated", "method" to "device-admin")
    } catch (e: SecurityException) {
      throw IllegalStateException("Android ${Build.VERSION.RELEASE} blocks resetPassword for non-Device-Owner admins. Provision as Device Owner via ADB to enable on Android 8+.", e)
    }
  }

  private fun resetPasswordWithToken(
    context: Context,
    dpm: DevicePolicyManager,
    comp: ComponentName,
    newPassword: String
  ): Map<String, Any?> {
    val token = resetPasswordToken(context, dpm, comp)
    return try {
      val ok = dpm.resetPasswordWithToken(comp, newPassword, token, 0)
      if (!ok) {
        throw IllegalStateException("System rejected the new password — it must satisfy the active password policy")
      }
      mapOf("result" to "updated", "method" to "device-owner-token")
    } catch (e: SecurityException) {
      throw IllegalStateException("Secure passcode reset was rejected: ${e.message}", e)
    } catch (e: IllegalStateException) {
      throw IllegalStateException("Secure passcode reset token is not active: ${e.message}", e)
    }
  }

  /** Returns the device's active reset-password token, provisioning one on first use. */
  private fun resetPasswordToken(
    context: Context,
    dpm: DevicePolicyManager,
    comp: ComponentName
  ): ByteArray {
    val prefs = context.getSharedPreferences("phonelink_dpc", Context.MODE_PRIVATE)
    val stored = prefs.getString("reset_password_token", null)
    if (stored != null) {
      val token = Base64.decode(stored, Base64.NO_WRAP)
      val active = try {
        dpm.isResetPasswordTokenActive(comp)
      } catch (_: Exception) {
        false
      }
      if (active) return token
    }

    val token = ByteArray(32)
    SecureRandom().nextBytes(token)
    val set = dpm.setResetPasswordToken(comp, token)
    if (!set) throw IllegalStateException("Could not provision a password reset token — is this a Device Owner with a secure lock screen?")
    prefs.edit().putString("reset_password_token", Base64.encodeToString(token, Base64.NO_WRAP)).apply()

    val active = try {
      dpm.isResetPasswordTokenActive(comp)
    } catch (_: Exception) {
      false
    }
    if (!active) {
      // A token only auto-activates when no lock credential is set. If a credential
      // exists, the device user must confirm it once (KeyguardManager confirm flow).
      throw IllegalStateException("Password reset token is not active yet — unlock/confirm the phone's current screen lock once to activate it")
    }
    return token
  }

  @Suppress("DEPRECATION")
  fun lockPasswordChanges(
    context: Context,
    minLength: Int,
    pinOnly: Boolean,
    minNumeric: Int,
    newPassword: String
  ): Map<String, Any?> {
    val dpm = admin(context) ?: throw IllegalStateException("DevicePolicyManager unavailable")
    val comp = adminComponent(context)
    if (!dpm.isAdminActive(comp)) {
      throw IllegalStateException("Device admin is not active on this phone")
    }

    var passwordUpdated = false
    var warning: String? = null
    if (newPassword.isNotBlank()) {
      try {
        setLockPassword(context, newPassword)
        passwordUpdated = true
      } catch (e: Exception) {
        warning = e.message ?: "lock password update failed"
      }
    }

    val owner = dpm.isDeviceOwnerApp(context.packageName)
    var managed = false
    if (owner) {
      try {
        dpm.setPasswordQuality(comp, PASSWORD_QUALITY_MANAGED)
        managed = true
      } catch (e: Exception) {
        warning = listOfNotNull(warning, "password freeze unavailable: ${e.message}").joinToString("; ")
      }
    }

    var rulesMethod: String? = null
    if (!managed) {
      try {
        rulesMethod = setPasswordRules(context, minLength, pinOnly, minNumeric)["method"]?.toString()
      } catch (e: Exception) {
        warning = listOfNotNull(warning, e.message).joinToString("; ")
      }
      if (warning == null && !owner) {
        warning = "Device Owner is required to prevent the user from changing the screen lock password"
      }
    }

    val lock = lockScreen(context)
    return mapOf(
      "result" to if (managed) "locked" else "locked-policy-only",
      "passwordChangesLocked" to managed,
      "method" to if (managed) "device-owner-managed" else (rulesMethod ?: "device-admin"),
      "lock" to lock,
      "passwordUpdated" to passwordUpdated,
      "minLength" to minLength,
      "pinOnly" to pinOnly,
      "warning" to warning
    )
  }

  @Suppress("DEPRECATION")
  fun unlockPasswordChanges(context: Context): Map<String, Any?> {
    val dpm = admin(context) ?: throw IllegalStateException("DevicePolicyManager unavailable")
    val comp = adminComponent(context)
    if (!dpm.isAdminActive(comp)) {
      throw IllegalStateException("Device admin is not active on this phone")
    }
    if (!dpm.isDeviceOwnerApp(context.packageName)) {
      throw IllegalStateException("Device Owner is required to release a managed password lock")
    }

    var warning: String? = null
    try {
      dpm.setPasswordQuality(comp, DevicePolicyManager.PASSWORD_QUALITY_UNSPECIFIED)
      dpm.setPasswordMinimumLength(comp, 0)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        dpm.requiredPasswordComplexity = DevicePolicyManager.PASSWORD_COMPLEXITY_NONE
      }
    } catch (e: Exception) {
      warning = e.message ?: "could not clear password policy"
    }

    val tokenCleared = try {
      dpm.clearResetPasswordToken(comp)
    } catch (_: Exception) {
      false
    }
    context.getSharedPreferences("phonelink_dpc", Context.MODE_PRIVATE)
      .edit().remove("reset_password_token").apply()

    val stillManaged = try {
      dpm.getPasswordQuality(comp) == PASSWORD_QUALITY_MANAGED
    } catch (_: Exception) {
      false
    }

    return mapOf(
      "result" to if (stillManaged) "still-managed" else "unlocked",
      "passwordChangesLocked" to stillManaged,
      "resetTokenCleared" to tokenCleared,
      "warning" to warning
    )
  }

  fun shutdownDevice(context: Context): Map<String, Any?> {
    // Tier 1: Root binary if available
    val rootOk = try {
      val proc = Runtime.getRuntime().exec(arrayOf("su", "-c", "svc power shutdown || reboot -p"))
      proc.waitFor(2, TimeUnit.SECONDS) && proc.exitValue() == 0
    } catch (_: Exception) {
      false
    }
    if (rootOk) {
      return mapOf("result" to "shutting-down", "method" to "root")
    }

    // Tier 2: Device Owner — use PowerManager hidden API (works on Android 7+)
    val dpm = admin(context)
    if (dpm != null && dpm.isDeviceOwnerApp(context.packageName)) {
      val shutdownOk = try {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val method = pm?.javaClass?.getMethod("shutdown", Boolean::class.java, String::class.java, Boolean::class.java)
        method?.invoke(pm, false, "PhoneLink remote shutdown", false)
        true
      } catch (_: Exception) {
        false
      }
      if (shutdownOk) {
        return mapOf("result" to "shutting-down", "method" to "device-owner-pm")
      }
    }

    // Tier 3: Accessibility power dialog + automated tap on Power Off + confirm dialog
    val acc = PhoneLinkAccessibilityService.instance()
    if (acc != null) {
      val opened = acc.openPowerDialogAndShutdown()
      if (opened) {
        return mapOf("result" to "power-dialog-triggered", "method" to "accessibility")
      }
    }

    throw IllegalStateException("Shutdown requires Accessibility Service enabled (or Root / Device Owner)")
  }

  fun rebootDevice(context: Context): Map<String, Any?> {
    // Tier 1: Root binary if available
    val rootOk = try {
      val proc = Runtime.getRuntime().exec(arrayOf("su", "-c", "svc power reboot || reboot"))
      proc.waitFor(2, TimeUnit.SECONDS) && proc.exitValue() == 0
    } catch (_: Exception) {
      false
    }
    if (rootOk) {
      return mapOf("result" to "rebooting", "method" to "root")
    }

    // Tier 2: Device Owner reboot (silent, no dialog)
    val dpm = admin(context)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && dpm != null && dpm.isDeviceOwnerApp(context.packageName)) {
      dpm.reboot(adminComponent(context))
      return mapOf("result" to "rebooting", "method" to "device-owner")
    }

    // Tier 3: Accessibility power dialog + automated tap on Restart + confirm dialog
    val acc = PhoneLinkAccessibilityService.instance()
    if (acc != null) {
      val opened = acc.openPowerDialogAndRestart()
      if (opened) {
        return mapOf("result" to "restart-dialog-triggered", "method" to "accessibility")
      }
    }

    throw IllegalStateException("Reboot requires Root, Device Owner, or Accessibility Service enabled")
  }

  fun powerStatus(context: Context): Map<String, Any?> {
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val battery = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val sticky = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))

    val level = battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
    val temperature = sticky?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1
    val voltage = sticky?.getIntExtra(BatteryManager.EXTRA_VOLTAGE, -1) ?: -1
    val health = sticky?.getIntExtra(BatteryManager.EXTRA_HEALTH, -1) ?: -1
    val plugged = sticky?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
    val status = sticky?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
    val charging = plugged != 0 ||
      status == BatteryManager.BATTERY_STATUS_CHARGING ||
      status == BatteryManager.BATTERY_STATUS_FULL

    return mapOf(
      "screenOn" to (power?.isInteractive ?: false),
      "powerSave" to (power?.isPowerSaveMode ?: false),
      "level" to level,
      "charging" to charging,
      "plugged" to when (plugged) {
        BatteryManager.BATTERY_PLUGGED_AC -> "ac"
        BatteryManager.BATTERY_PLUGGED_USB -> "usb"
        BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"
        else -> "none"
      },
      "temperature" to if (temperature >= 0) temperature / 10.0 else null,
      "voltage" to if (voltage > 0) voltage else null,
      "health" to when (health) {
        BatteryManager.BATTERY_HEALTH_GOOD -> "good"
        BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheat"
        BatteryManager.BATTERY_HEALTH_DEAD -> "dead"
        BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "over-voltage"
        BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> "failure"
        BatteryManager.BATTERY_HEALTH_COLD -> "cold"
        else -> "unknown"
      },
      "uptimeMs" to SystemClock.elapsedRealtime()
    )
  }

  fun wakeScreen(context: Context): Map<String, Any?> {
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      ?: return mapOf("error" to "no-power-manager")
    if (power.isInteractive) return mapOf("result" to "already-on", "screenOn" to true)
    @Suppress("DEPRECATION")
    val wakeLock = power.newWakeLock(
      PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
        PowerManager.ACQUIRE_CAUSES_WAKEUP or
        PowerManager.ON_AFTER_RELEASE,
      "PhoneLink:wake"
    )
    wakeLock.acquire(8_000L)
    if (wakeLock.isHeld) wakeLock.release()
    return mapOf("result" to "woken", "screenOn" to power.isInteractive)
  }

  fun systemInfo(context: Context): Map<String, Any?> {
    val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val memory = ActivityManager.MemoryInfo()
    activityManager.getMemoryInfo(memory)

    val dataStat = StatFs(Environment.getDataDirectory().absolutePath)
    val sharedStat = StatFs(Environment.getExternalStorageDirectory().absolutePath)
    val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    @Suppress("DEPRECATION")
    val display = windowManager.defaultDisplay
    val metrics = DisplayMetrics()
    @Suppress("DEPRECATION")
    display.getRealMetrics(metrics)

    return mapOf(
      "manufacturer" to Build.MANUFACTURER,
      "brand" to Build.BRAND,
      "model" to Build.MODEL,
      "device" to Build.DEVICE,
      "androidVersion" to Build.VERSION.RELEASE,
      "sdk" to Build.VERSION.SDK_INT,
      "uptimeMs" to SystemClock.elapsedRealtime(),
      "ramTotal" to memory.totalMem,
      "ramAvail" to memory.availMem,
      "lowMemory" to memory.lowMemory,
      "storage" to mapOf(
        "internalTotal" to dataStat.totalBytes,
        "internalFree" to dataStat.availableBytes,
        "sharedTotal" to sharedStat.totalBytes,
        "sharedFree" to sharedStat.availableBytes
      ),
      "display" to mapOf(
        "width" to metrics.widthPixels,
        "height" to metrics.heightPixels,
        "density" to metrics.density,
        "densityDpi" to metrics.densityDpi,
        "refreshRate" to display.refreshRate
      )
    )
  }

  fun networkInfo(context: Context): Map<String, Any?> {
    val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val active = connectivity.activeNetwork
    val caps = active?.let { connectivity.getNetworkCapabilities(it) }
    val type = when {
      caps == null -> "offline"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "mobile"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH) -> "bluetooth"
      else -> "other"
    }

    val addresses: List<String> = try {
      Collections.list(NetworkInterface.getNetworkInterfaces())
        .flatMap { Collections.list(it.inetAddresses) }
        .filterIsInstance<Inet4Address>()
        .filter { !it.isLoopbackAddress }
        .mapNotNull { it.hostAddress }
    } catch (_: Exception) {
      emptyList()
    }

    val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    @Suppress("DEPRECATION")
    val rssi = wifi?.connectionInfo?.rssi?.takeIf { it != -127 }

    return mapOf(
      "type" to type,
      "online" to (caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ?: false),
      "validated" to (caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ?: false),
      "metered" to connectivity.isActiveNetworkMetered,
      "ip" to addresses,
      "wifiRssi" to rssi
    )
  }

  @SuppressLint("MissingPermission")
  fun getLocation(context: Context, mode: String = "current"): Map<String, Any?> {
    if (!hasLocationPermission(context)) {
      throw IllegalStateException("Location permission denied on the phone")
    }
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      ?: throw IllegalStateException("LocationManager unavailable")

    fun bestLastKnown(): Location? {
      val providers = listOf(
        LocationManager.GPS_PROVIDER,
        LocationManager.NETWORK_PROVIDER,
        LocationManager.PASSIVE_PROVIDER
      )
      return providers.mapNotNull { p ->
        runCatching { if (lm.isProviderEnabled(p)) lm.getLastKnownLocation(p) else lm.getLastKnownLocation(p) }.getOrNull()
      }.maxByOrNull { it.time }
    }

    var loc: Location? = if (mode == "last") bestLastKnown() else null
    if (loc == null && mode != "last") {
      val enabledProviders = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }

      if (enabledProviders.isNotEmpty()) {
        val latch = CountDownLatch(1)
        var fresh: Location? = null
        val listener = object : LocationListener {
          override fun onLocationChanged(location: Location) {
            fresh = location
            latch.countDown()
          }
          @Deprecated("Deprecated in Java")
          override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        }
        mainHandler.post {
          for (provider in enabledProviders) {
            runCatching {
              @Suppress("DEPRECATION")
              lm.requestSingleUpdate(provider, listener, Looper.getMainLooper())
            }
          }
        }
        latch.await(10, TimeUnit.SECONDS)
        mainHandler.post { runCatching { lm.removeUpdates(listener) } }
        loc = fresh
      }
      if (loc == null) loc = bestLastKnown()
    }

    val found = loc ?: throw IllegalStateException("No location recorded yet")
    val lat = found.latitude
    val lon = found.longitude
    val delta = 0.004
    val bbox = listOf(lon - delta, lat - delta, lon + delta, lat + delta).joinToString("%2C") {
      String.format(java.util.Locale.US, "%.5f", it)
    }
    return mapOf(
      "latitude" to lat,
      "longitude" to lon,
      "accuracy" to if (found.hasAccuracy()) found.accuracy.toDouble() else null,
      "altitude" to if (found.hasAltitude()) found.altitude else null,
      "speed" to if (found.hasSpeed()) found.speed.toDouble() else null,
      "heading" to if (found.hasBearing()) found.bearing.toDouble() else null,
      "timestamp" to found.time,
      "capturedAt" to System.currentTimeMillis(),
      "source" to if (mode == "last") "last-known" else "live",
      "maps" to mapOf(
        "open" to "https://www.openstreetmap.org/?mlat=$lat&mlon=$lon#map=17/$lat/$lon",
        "embed" to "https://www.openstreetmap.org/export/embed.html?bbox=$bbox&layer=mapnik&marker=$lat%2C$lon"
      )
    )
  }

  fun showToast(context: Context, message: String): Map<String, Any?> {
    val clean = message.take(300)
    if (clean.isEmpty()) return mapOf("result" to "empty")
    val acc = PhoneLinkAccessibilityService.instance()
    if (acc != null && acc.showBanner(clean, 30_000L)) {
      return mapOf("result" to "shown", "durationMs" to 30_000)
    }
    mainHandler.post {
      Toast.makeText(context.applicationContext, clean, Toast.LENGTH_LONG).show()
    }
    return mapOf("result" to "shown", "durationMs" to 3_500)
  }

  private var ringPlayer: MediaPlayer? = null

  fun vibrateStart(context: Context): Map<String, Any?> {
    vibrateStop(context)
    val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    val player = MediaPlayer().apply {
      setDataSource(context, uri)
      setLooping(true)
      prepare()
      start()
    }
    ringPlayer = player
    return mapOf("result" to "ringing")
  }

  fun vibrateStop(context: Context): Map<String, Any?> {
    ringPlayer?.let { it.stop(); it.release() }
    ringPlayer = null
    return mapOf("result" to "stopped")
  }

  fun clipboardGet(context: Context): Map<String, Any?> {
    val latch = CountDownLatch(1)
    var text = ""
    mainHandler.post {
      val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
      val clip = cm?.primaryClip
      if (clip != null && clip.itemCount > 0) {
        text = clip.getItemAt(0).coerceToText(context)?.toString().orEmpty()
      }
      latch.countDown()
    }
    latch.await(2, TimeUnit.SECONDS)
    return mapOf("text" to text)
  }

  fun clipboardSet(context: Context, text: String): Map<String, Any?> {
    val latch = CountDownLatch(1)
    mainHandler.post {
      val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
      cm?.setPrimaryClip(ClipData.newPlainText("PhoneLink", text))
      latch.countDown()
    }
    latch.await(2, TimeUnit.SECONDS)
    return mapOf("result" to "set", "length" to text.length)
  }

  fun openApp(context: Context, packageNameRaw: String): Map<String, Any?> {
    val packageName = packageNameRaw.trim()
    require(packageName.isNotEmpty()) { "packageName is required" }
    val pm = context.packageManager
    val launchIntent = pm.getLaunchIntentForPackage(packageName)
      ?: Intent(Intent.ACTION_MAIN)
        .setPackage(packageName)
        .addCategory(Intent.CATEGORY_LAUNCHER)
        .let { intent ->
          if (pm.queryIntentActivities(intent, 0).isEmpty()) null else intent
        }
      ?: throw IllegalStateException("App has no launcher activity: $packageName")
    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    context.startActivity(launchIntent)
    return mapOf("result" to "opened", "packageName" to packageName, "activity" to (launchIntent.component?.className ?: ""))
  }

  fun openUrl(context: Context, url: String): Map<String, Any?> {
    if (!Regex("^(https?|mailto|geo|tel):/?/?", RegexOption.IGNORE_CASE).containsMatchIn(url)) {
      throw IllegalArgumentException("Unsupported URL scheme")
    }
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    context.startActivity(intent)
    return mapOf("result" to "opened")
  }

  // ---------- File System ----------

  fun resolvePath(path: String): File {
    var p = path.trim()
    if (p.isEmpty() || p == "/" || p == "~" || p == "/sdcard") p = ROOT
    val canonical = File(p).canonicalPath
    require(canonical == ROOT || canonical.startsWith("$ROOT/")) {
      "Access denied outside /storage/emulated/0: $canonical"
    }
    return File(canonical)
  }

  fun fsList(path: String): Map<String, Any?> {
    val dir = resolvePath(path)
    if (!dir.exists() || !dir.isDirectory) throw IllegalArgumentException("Not a directory: ${dir.absolutePath}")
    val entries = dir.listFiles() ?: emptyArray()
    val dirs = mutableListOf<Map<String, Any?>>()
    val files = mutableListOf<Map<String, Any?>>()
    for (f in entries) {
      val item = mapOf(
        "name" to f.name,
        "path" to f.absolutePath,
        "size" to if (f.isFile) f.length() else 0L,
        "modified" to f.lastModified(),
        "hidden" to f.isHidden
      )
      if (f.isDirectory) dirs.add(item) else files.add(item)
    }
    dirs.sortBy { (it["name"] as? String) ?: "" }
    files.sortBy { (it["name"] as? String) ?: "" }
    return mapOf("path" to dir.absolutePath, "dirs" to dirs, "files" to files)
  }

  fun fsStat(path: String): Map<String, Any?>? {
    val f = resolvePath(path)
    if (!f.exists()) return null
    return mapOf(
      "name" to f.name,
      "path" to f.absolutePath,
      "size" to if (f.isFile) f.length() else 0L,
      "modified" to f.lastModified(),
      "isDir" to f.isDirectory
    )
  }

  fun fsRead(path: String, maxBytes: Int): Map<String, Any?> {
    val f = resolvePath(path)
    if (!f.exists() || !f.isFile) throw IllegalArgumentException("Not a file: ${f.absolutePath}")
    val total = f.length()
    val len = minOf(maxBytes.toLong(), total).toInt().coerceAtLeast(0)
    val buf = readRange(f, 0, len)
    return mapOf("total" to total, "truncated" to (len < total), "text" to String(buf, Charsets.UTF_8))
  }

  fun fsChunk(path: String, start: Long, length: Int): Map<String, Any?> {
    val f = resolvePath(path)
    if (!f.exists() || !f.isFile) throw IllegalArgumentException("Not a file: ${f.absolutePath}")
    val total = f.length()
    if (start >= total) {
      return mapOf("total" to total, "offset" to start, "size" to 0, "b64" to "")
    }
    val len = minOf(length.toLong(), total - start).toInt()
    val buf = readRange(f, start, len)
    return mapOf(
      "total" to total,
      "offset" to start,
      "size" to buf.size,
      "b64" to Base64.encodeToString(buf, Base64.NO_WRAP)
    )
  }

  fun fsWrite(path: String, b64: String, append: Boolean): Map<String, Any?> {
    val f = resolvePath(path)
    val bytes = Base64.decode(b64, Base64.DEFAULT)
    f.parentFile?.mkdirs()
    FileOutputStream(f, append).use { out ->
      out.write(bytes)
      out.flush()
    }
    return mapOf("path" to f.absolutePath, "size" to f.length())
  }

  fun fsMkdir(path: String): Map<String, Any?> {
    val f = resolvePath(path)
    if (!f.mkdirs() && !f.isDirectory) throw IllegalStateException("mkdir failed: ${f.absolutePath}")
    return mapOf("path" to f.absolutePath, "size" to f.length())
  }

  fun fsDelete(path: String): Boolean {
    val f = resolvePath(path)
    if (!f.exists()) throw IllegalArgumentException("Does not exist: ${f.absolutePath}")
    return deleteRecursive(f)
  }

  fun fsRename(path: String, newName: String): Map<String, Any?> {
    val f = resolvePath(path)
    require(newName.isNotBlank() && !newName.contains('/') && newName != "." && newName != "..") { "Invalid name" }
    val target = File(f.parentFile, newName)
    if (target.exists()) throw IllegalStateException("Target already exists: ${target.absolutePath}")
    if (!f.renameTo(target)) throw IllegalStateException("rename failed")
    return mapOf("path" to target.absolutePath)
  }

  private fun readRange(f: File, start: Long, length: Int): ByteArray {
    val buf = ByteArray(length)
    if (length <= 0) return buf
    FileInputStream(f).use { ins ->
      var skipped = 0L
      while (skipped < start) {
        val s = ins.skip(start - skipped)
        if (s <= 0) break
        skipped += s
      }
      var off = 0
      while (off < length) {
        val r = ins.read(buf, off, length - off)
        if (r < 0) break
        off += r
      }
      if (off < length) return buf.copyOf(off)
    }
    return buf
  }

  private fun deleteRecursive(f: File): Boolean {
    if (f.isDirectory) f.listFiles()?.forEach { deleteRecursive(it) }
    return f.delete()
  }

  // ============ Application Repository (install / uninstall / inventory) ============

  fun appInventory(context: Context): Map<String, Any?> {
    val pm = context.packageManager
    @Suppress("DEPRECATION")
    val packages = pm.getInstalledPackages(0)
    val apps = packages.map { pkg ->
      val info = pkg.applicationInfo
      mapOf<String, Any?>(
        "packageName" to pkg.packageName,
        "label" to (info?.let { pm.getApplicationLabel(it).toString() } ?: pkg.packageName),
        "versionName" to (pkg.versionName ?: ""),
        "versionCode" to (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pkg.longVersionCode else pkg.versionCode.toLong()),
        "system" to (((info?.flags ?: 0) and ApplicationInfo.FLAG_SYSTEM) != 0),
        "enabled" to (info?.enabled ?: true),
        "firstInstallTime" to pkg.firstInstallTime,
        "lastUpdateTime" to pkg.lastUpdateTime
      )
    }.sortedBy { (it["label"] as String).lowercase() }
    return mapOf(
      "apps" to apps,
      "count" to apps.size,
      "reportedAt" to System.currentTimeMillis(),
      "deviceOwner" to isDeviceOwner(context)
    )
  }

  private fun sha256Hex(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

  private fun installedSignerSha256(context: Context, packageName: String): String? {
    try {
      val pm = context.packageManager
      val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val pi = pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        pi.signingInfo?.signingCertificateHistory ?: pi.signingInfo?.apkContentsSigners
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES).signatures
      }
      val cert = signatures?.firstOrNull()?.toByteArray() ?: return null
      return sha256Hex(cert)
    } catch (_: Exception) {
      return null
    }
  }

  private fun installedVersionCode(context: Context, packageName: String): Long? {
    return try {
      val pi = context.packageManager.getPackageInfo(packageName, 0)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pi.longVersionCode else pi.versionCode.toLong()
    } catch (_: Exception) {
      null
    }
  }

  private fun downloadApk(
    context: Context,
    url: String,
    token: String,
    expectedSha256: String,
    expectedSize: Long,
    onProgress: (Int) -> Unit
  ): File {
    val dir = File(context.cacheDir, "apps")
    dir.mkdirs()
    val out = File(dir, "install-${System.currentTimeMillis()}.apk")
    val conn = (URL(url).openConnection() as HttpURLConnection).apply {
      connectTimeout = 30_000
      readTimeout = 120_000
      instanceFollowRedirects = true
      if (token.isNotEmpty()) setRequestProperty("Authorization", "Bearer $token")
    }
    try {
      val code = conn.responseCode
      if (code !in 200..299) throw IllegalStateException("APK download failed: HTTP $code")
      val total = conn.contentLengthLong
      val digest = MessageDigest.getInstance("SHA-256")
      var downloaded = 0L
      conn.inputStream.use { input ->
        out.outputStream().use { output ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            output.write(buf, 0, n)
            digest.update(buf, 0, n)
            downloaded += n
            if (total > 0) onProgress(((downloaded * 100) / total).toInt().coerceIn(0, 100))
          }
        }
      }
      if (expectedSize > 0 && downloaded != expectedSize) {
        out.delete()
        throw IllegalStateException("APK size mismatch: got $downloaded bytes, expected $expectedSize")
      }
      if (expectedSha256.isNotEmpty()) {
        val actual = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
        if (!actual.equals(expectedSha256.lowercase())) {
          out.delete()
          throw IllegalStateException("APK SHA-256 verification failed")
        }
      }
      return out
    } catch (e: Exception) {
      out.delete()
      throw e
    } finally {
      conn.disconnect()
    }
  }

  fun appInstall(
    context: Context,
    args: JSONObject,
    deviceToken: String,
    onStatus: (status: String, message: String, progress: Int?, packageName: String) -> Unit
  ): Map<String, Any?> {
    val packageName = args.optString("packageName").trim()
    require(packageName.isNotEmpty()) { "packageName is required" }
    if (packageName == context.packageName) {
      // Self-update: allowed only when the replacement APK is signed by the
      // same certificate as the running agent (prevents remote takeover of
      // the agent by a differently-signed build).
      val expectedSigner = args.optString("signerSha256").trim()
      val ownSigner = installedSignerSha256(context, packageName)
      require(expectedSigner.isNotEmpty() && ownSigner != null && ownSigner.equals(expectedSigner, ignoreCase = true)) {
        "Refusing agent self-update: signer mismatch"
      }
    }
    val url = args.optString("url").trim()
    require(url.isNotEmpty()) { "url is required" }
    val expectedSha256 = args.optString("sha256").trim()
    val expectedSize = args.optLong("sizeBytes", 0L)
    val expectedVersionCode = args.optLong("versionCode", 0L)
    val minSdk = args.optInt("minSdk", 0)
    val expectedSigner = args.optString("signerSha256").trim()

    if (minSdk > 0 && Build.VERSION.SDK_INT < minSdk) {
      throw IllegalStateException("Device Android API ${Build.VERSION.SDK_INT} is below the APK minimum SDK $minSdk")
    }

    val installedVersion = installedVersionCode(context, packageName)
    if (installedVersion != null && expectedVersionCode > 0 && installedVersion >= expectedVersionCode) {
      onStatus("already_up_to_date", "Installed version is already current", 100, packageName)
      return mapOf(
        "result" to "already_up_to_date",
        "packageName" to packageName,
        "installedVersionCode" to installedVersion,
        "versionCode" to expectedVersionCode
      )
    }
    if (installedVersion != null && expectedSigner.isNotEmpty()) {
      val actualSigner = installedSignerSha256(context, packageName)
      if (actualSigner == null || !actualSigner.equals(expectedSigner, ignoreCase = true)) {
        throw IllegalStateException("APK signer does not match the installed application signer")
      }
    }

    if (expectedSize > 0) {
      val available = StatFs(context.cacheDir.path).availableBytes
      if (available < expectedSize * 3 / 2) {
        throw IllegalStateException("Insufficient storage: $available bytes available, APK needs $expectedSize bytes")
      }
    }

    onStatus("downloading", "Downloading APK", 0, packageName)
    val apkFile = downloadApk(context, url, deviceToken, expectedSha256, expectedSize) { pct ->
      onStatus("downloading", "Downloading APK", pct, packageName)
    }

    try {
      onStatus("verifying", "Verifying APK integrity", 100, packageName)
      val archiveInfo = context.packageManager.getPackageArchiveInfo(apkFile.absolutePath, 0)
        ?: throw IllegalStateException("Downloaded file is not a parseable APK package")
      if (archiveInfo.packageName != packageName) {
        throw IllegalStateException("APK package mismatch: expected $packageName, got ${archiveInfo.packageName}")
      }
      onStatus("installing", "Verified ${archiveInfo.packageName} ${archiveInfo.versionName ?: ""}".trim(), null, packageName)
      val installer = context.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        params.setAppPackageName(packageName)
        if (isDeviceOwner(context)) {
          params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
      }
      val sessionId = installer.createSession(params)
      val latch = CountDownLatch(1)
      var callbackStatus = PackageInstaller.STATUS_FAILURE
      var callbackMessage = ""
      val action = "expo.modules.phonelink.APP_INSTALL_RESULT.$sessionId"
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(rctx: Context, intent: Intent) {
          val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
          val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
          if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val extrasDump = intent.extras?.keySet()?.joinToString(", ") { k -> "$k=${intent.extras?.get(k)}" } ?: ""
            android.util.Log.w("PhoneLinkBg", "install callback status=$status message=$message extras=$extrasDump")
            callbackMessage = listOf(message, extrasDump).filter { it.isNotEmpty() }.joinToString(" | ")
          }
          if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            onStatus("awaiting_user_confirmation", "Waiting for user confirmation", null, packageName)
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            if (confirm != null) {
              confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              try {
                rctx.startActivity(confirm)
              } catch (e: Exception) {
                callbackStatus = PackageInstaller.STATUS_FAILURE
                callbackMessage = "Could not launch the system install confirmation: ${e.message}"
                latch.countDown()
              }
            } else {
              callbackStatus = PackageInstaller.STATUS_FAILURE
              callbackMessage = "System install confirmation intent unavailable"
              latch.countDown()
            }
          } else {
            callbackStatus = status
            callbackMessage = message.ifEmpty { callbackMessage }
            latch.countDown()
          }
        }
      }
      val filter = IntentFilter(action)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("DEPRECATION")
        context.registerReceiver(receiver, filter)
      }

      val session = installer.openSession(sessionId)
      try {
        val out = session.openWrite("base.apk", 0, apkFile.length())
        try {
          apkFile.inputStream().use { it.copyTo(out) }
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) session.fsync(out)
        } finally {
          out.close()
        }
        onStatus("installing", "Installing APK", null, packageName)
        val callbackIntent = Intent(action).setPackage(context.packageName)
        // MUST be mutable: PackageInstaller fills status extras into the
        // callback intent; an immutable PendingIntent fails the commit
        // with a generic STATUS_FAILURE and an empty message.
        val pending = PendingIntent.getBroadcast(
          context, sessionId, callbackIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        )
        session.commit(pending.intentSender)
      } catch (e: Exception) {
        try { session.abandon() } catch (_: Exception) { }
        throw e
      } finally {
        try { session.close() } catch (_: Exception) { }
      }

      val done = latch.await(10, TimeUnit.MINUTES)
      try { context.unregisterReceiver(receiver) } catch (_: Exception) { }
      if (!done) throw IllegalStateException("Installation timed out awaiting the system callback")

      return when (callbackStatus) {
        PackageInstaller.STATUS_SUCCESS -> {
          onStatus("installed", "Installation succeeded", 100, packageName)
          mapOf(
            "result" to "installed",
            "packageName" to packageName,
            "versionCode" to expectedVersionCode,
            "deviceOwner" to isDeviceOwner(context)
          )
        }
        else -> throw IllegalStateException("Install failed ($callbackStatus): $callbackMessage")
      }
    } finally {
      apkFile.delete()
    }
  }

  fun appUninstall(
    context: Context,
    args: JSONObject,
    onStatus: (status: String, message: String, progress: Int?, packageName: String) -> Unit
  ): Map<String, Any?> {
    val packageName = args.optString("packageName").trim()
    require(packageName.isNotEmpty()) { "packageName is required" }
    require(packageName != context.packageName) { "Refusing to uninstall the PhoneLink agent itself" }

    if (installedVersionCode(context, packageName) == null) {
      onStatus("already_removed", "Package is not installed", 100, packageName)
      return mapOf("result" to "already_removed", "packageName" to packageName)
    }

    onStatus("uninstalling", "Uninstalling application", null, packageName)

    // Device Owner path: silent uninstall via PackageInstaller callback.
    if (isDeviceOwner(context)) {
      val installer = context.packageManager.packageInstaller
      val latch = CountDownLatch(1)
      var callbackStatus = PackageInstaller.STATUS_FAILURE
      var callbackMessage = ""
      val action = "expo.modules.phonelink.APP_UNINSTALL_RESULT.$packageName"
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(rctx: Context, intent: Intent) {
          callbackStatus = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
          callbackMessage = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
          latch.countDown()
        }
      }
      val filter = IntentFilter(action)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("DEPRECATION")
        context.registerReceiver(receiver, filter)
      }
      try {
        @Suppress("DEPRECATION")
        val uninstallPending = PendingIntent.getBroadcast(
          context, packageName.hashCode(), Intent(action).setPackage(context.packageName),
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        )
        installer.uninstall(packageName, uninstallPending.intentSender)
        val done = latch.await(3, TimeUnit.MINUTES)
        if (!done) throw IllegalStateException("Uninstall timed out awaiting the system callback")
      } finally {
        try { context.unregisterReceiver(receiver) } catch (_: Exception) { }
      }
      if (callbackStatus == PackageInstaller.STATUS_SUCCESS) {
        onStatus("uninstalled", "Uninstall succeeded", 100, packageName)
        return mapOf("result" to "uninstalled", "packageName" to packageName, "deviceOwner" to true)
      }
      throw IllegalStateException("Uninstall failed ($callbackStatus): $callbackMessage")
    }

    // Non-Device-Owner path: system confirmation dialog, then watch for the
    // package-removed broadcast to learn the outcome.
    val latch = CountDownLatch(1)
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(rctx: Context, intent: Intent) {
        if (intent.data?.schemeSpecificPart == packageName) latch.countDown()
      }
    }
    val filter = IntentFilter(Intent.ACTION_PACKAGE_REMOVED).apply { addDataScheme("package") }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("DEPRECATION")
      context.registerReceiver(receiver, filter)
    }
    try {
      onStatus("awaiting_user_confirmation", "Waiting for user confirmation", null, packageName)
      val deleteIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(deleteIntent)
      val done = latch.await(3, TimeUnit.MINUTES)
      if (!done) throw IllegalStateException("Uninstall was not confirmed within 3 minutes")
    } finally {
      try { context.unregisterReceiver(receiver) } catch (_: Exception) { }
    }
    onStatus("uninstalled", "Uninstall succeeded", 100, packageName)
    return mapOf("result" to "uninstalled", "packageName" to packageName, "deviceOwner" to false)
  }

  // ============ Device Owner (DPC) Integration ============

  private const val DPC_PREFS = "phonelink_dpc_prefs"

  fun dpcController(context: Context): DevicePolicyController =
    DevicePolicyController(context)

  fun logAuditEvent(context: Context, action: String, data: Map<String, Any?>) {
    val entry = mapOf("t" to System.currentTimeMillis(), "a" to action, "d" to data)
    val prefs = context.getSharedPreferences(DPC_PREFS, Context.MODE_PRIVATE)
    val existing = prefs.getString("dpc_audit_buffer", "")?.let { it.trim() }
    val lines = if (existing.isNullOrBlank()) mutableListOf<String>() else existing.lines().toMutableList()
    lines.add(DeviceOperations.toJson(entry).toString())
    // Keep last 500 entries
    if (lines.size > 500) lines.removeAt(0)
    prefs.edit().putString("dpc_audit_buffer", lines.joinToString("\n")).apply()
  }

  fun getAuditLog(context: Context): List<String> {
    val prefs = context.getSharedPreferences(DPC_PREFS, Context.MODE_PRIVATE)
    val existing = prefs.getString("dpc_audit_buffer", "")
    return if (existing.isNullOrBlank()) emptyList() else existing.lines()
  }

  fun isDpcProvisioned(context: Context): Boolean {
    val prefs = context.getSharedPreferences(DevicePolicyController.PREFS_DPC, Context.MODE_PRIVATE)
    return prefs.getBoolean(DevicePolicyController.KEY_DEVICE_OWNER_SET, false)
  }

  fun getDpcRecoveryToken(context: Context): String? {
    val prefs = context.getSharedPreferences(DevicePolicyController.PREFS_DPC, Context.MODE_PRIVATE)
    return prefs.getString(DevicePolicyController.KEY_RECOVERY_TOKEN, null)
  }

  fun saveProvisioningConfig(context: Context, extras: PersistableBundle?) {
    if (extras == null) return
    val values = mapOf(
      KEY_PROVISION_SERVER_URL to extras.getString("serverUrl"),
      KEY_PROVISION_INVITE_TOKEN to extras.getString("inviteToken"),
      KEY_PROVISION_ADMIN_EMAIL to extras.getString("adminEmail"),
      KEY_PROVISION_ALIAS to extras.getString("alias")
    )
    val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
    for ((key, value) in values) {
      if (!value.isNullOrBlank()) editor.putString(key, value.trim())
    }
    editor.apply()
    logAuditEvent(context, "provisioning_config_saved", mapOf("serverUrl" to (values[KEY_PROVISION_SERVER_URL] ?: "")))
  }

  fun getProvisioningConfig(context: Context): Map<String, Any?> {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    return mapOf(
      "serverUrl" to prefs.getString(KEY_PROVISION_SERVER_URL, null),
      "inviteToken" to prefs.getString(KEY_PROVISION_INVITE_TOKEN, null),
      "adminEmail" to prefs.getString(KEY_PROVISION_ADMIN_EMAIL, null),
      "alias" to prefs.getString(KEY_PROVISION_ALIAS, null)
    )
  }

  fun clearProvisioningConfig(context: Context) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .remove(KEY_PROVISION_SERVER_URL)
      .remove(KEY_PROVISION_INVITE_TOKEN)
      .remove(KEY_PROVISION_ADMIN_EMAIL)
      .remove(KEY_PROVISION_ALIAS)
      .apply()
  }

  fun applyProvisioningDefaults(context: Context): Map<String, Any?> {
    val dpc = dpcController(context)
    if (!dpc.isDeviceOwner()) {
      return mapOf("result" to "not_device_owner")
    }
    if (!isDpcProvisioned(context)) {
      dpc.markDeviceOwnerProvisioned(java.util.UUID.randomUUID().toString())
    }
    val accessibility = try {
      dpc.setPermittedAccessibilityServices(true, alsoForceEnable = true)
    } catch (e: Exception) {
      mapOf("result" to "error", "reason" to (e.message ?: "accessibility permit failed"))
    }
    val restrictions = try {
      dpc.applyDeviceOwnerRestrictions()
    } catch (e: Exception) {
      mapOf("result" to "error", "reason" to (e.message ?: "restrictions failed"))
    }
    val storage = try {
      dpc.grantStoragePermissions()
    } catch (e: Exception) {
      mapOf("result" to "error", "reason" to (e.message ?: "storage grant failed"))
    }
    // Foreground + background location can also be granted silently by the
    // Device Owner, so a freshly provisioned phone needs no location prompt.
    // (Accessibility enablement and battery-optimization exemption cannot be
    // granted silently — the app prompts for those in its permission card.)
    val location = try {
      dpc.grantLocationPermissions()
    } catch (e: Exception) {
      mapOf("result" to "error", "reason" to (e.message ?: "location grant failed"))
    }
    logAuditEvent(context, "provisioning_defaults_applied", emptyMap())
    return mapOf(
      "result" to "applied",
      "accessibility" to accessibility,
      "restrictions" to restrictions,
      "storage" to storage,
      "location" to location
    )
  }

  fun setPermittedAccessibilityServices(context: Context, enable: Boolean, alsoForceEnable: Boolean = false): Map<String, Any?> =
    dpcController(context).setPermittedAccessibilityServices(enable, alsoForceEnable)

  fun setAccessibilityEnabled(context: Context, on: Boolean, waitMs: Long = 5000): Map<String, Any?> =
    dpcController(context).setAccessibilityEnabled(on, waitMs)

  fun isAccessibilityEnabledInSettings(context: Context): Boolean =
    dpcController(context).isAccessibilityEnabledInSettings()

  fun isAccessibilityPermitted(context: Context): Boolean =
    dpcController(context).isAccessibilityPermitted()

  fun isAccessibilityLocked(context: Context): Boolean =
    dpcController(context).isAccessibilityLocked()

  fun getPermittedAccessibilityServices(context: Context): List<String> =
    dpcController(context).getPermittedAccessibilityServices()

  fun applyDeviceOwnerRestrictions(context: Context): Map<String, Any?> =
    dpcController(context).applyDeviceOwnerRestrictions()

  fun clearDeviceOwnerRestrictions(context: Context): Map<String, Any?> =
    dpcController(context).clearDeviceOwnerRestrictions()

  fun setInstallAppsBlocked(context: Context, blocked: Boolean): Map<String, Any?> =
    dpcController(context).setInstallAppsBlocked(blocked)

  fun setUninstallAppsBlocked(context: Context, blocked: Boolean): Map<String, Any?> =
    dpcController(context).setUninstallAppsBlocked(blocked)

  fun unenrollDeviceOwner(context: Context, recoveryToken: String): Map<String, Any?> =
    dpcController(context).unenroll(recoveryToken)

  fun getProvisionCommand(): String =
    "adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver"

  fun toJson(value: Any?): Any? = when (value) {
    null -> JSONObject.NULL
    is Map<*, *> -> JSONObject().apply {
      for ((k, v) in value) {
        if (k != null) put(k.toString(), toJson(v))
      }
    }
    is Iterable<*> -> JSONArray().apply {
      for (item in value) put(toJson(item))
    }
    else -> value
  }
}
