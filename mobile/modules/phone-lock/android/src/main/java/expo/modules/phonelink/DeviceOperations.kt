package expo.modules.phonelink

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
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
import java.net.Inet4Address
import java.net.NetworkInterface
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
    "batteryUnrestricted" to isIgnoringBatteryOptimizations(context)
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
    val service = PhoneLinkAccessibilityService.instance()
      ?: return mapOf(
        "result" to "accessibility-disabled",
        "reason" to "enable the PhoneLink accessibility service on the phone",
        "wake" to wake["result"]
      )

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
      dpc.setPermittedAccessibilityServices(true)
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
    logAuditEvent(context, "provisioning_defaults_applied", emptyMap())
    return mapOf(
      "result" to "applied",
      "accessibility" to accessibility,
      "restrictions" to restrictions,
      "storage" to storage
    )
  }

  fun setPermittedAccessibilityServices(context: Context, enable: Boolean): Map<String, Any?> =
    dpcController(context).setPermittedAccessibilityServices(enable)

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
