package expo.modules.phonelink

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.result.ActivityResultCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PhoneLinkModule : Module() {
  private var pendingScreenPromise: Promise? = null
  private var pendingScreenWsUrl: String = ""
  private var pendingScreenWidth: Int = 720
  private var pendingScreenFps: Int = 8
  private var pendingScreenQuality: Int = 70
  private var pendingAudioEnabled: Boolean = false
  private lateinit var recordAudioLauncher: AppContextActivityResultLauncher<String, Boolean>

  override fun definition() = ModuleDefinition {
    Name("PhoneLink")

    RegisterActivityContracts {
      recordAudioLauncher = registerForActivityResult(RecordAudioPermissionContract())
    }

    // ---------- device admin / MDM policies ----------

    Function("isAdminActive") {
      val context = appContext.reactContext ?: return@Function false
      DeviceOperations.isAdminActive(context)
    }

    Function("isDeviceOwner") {
      val context = appContext.reactContext ?: return@Function false
      DeviceOperations.isDeviceOwner(context)
    }

    Function("getGrants") {
      val context = appContext.reactContext ?: return@Function mapOf<String, Any?>()
      DeviceOperations.grantsMap(context)
    }

    AsyncFunction("requestAdmin") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Activity context unavailable", null)
        return@AsyncFunction
      }
      val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
        putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, DeviceOperations.adminComponent(context))
        putExtra(
          DevicePolicyManager.EXTRA_ADD_EXPLANATION,
          "PhoneLink device admin enables remote lock, lock-screen password rules, screen lock PIN updates, and emergency wipe."
        )
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      promise.resolve(true)
    }

    AsyncFunction("requestMicrophone") { promise: Promise ->
      try {
        recordAudioLauncher.launch(
          Manifest.permission.RECORD_AUDIO,
          ActivityResultCallback { granted -> promise.resolve(granted) },
        )
      } catch (e: Exception) {
        promise.reject("ERR_MIC_PERMISSION", e.message ?: "could not request microphone permission", null)
      }
    }

    Function("lockScreen") {
      val context = appContext.reactContext ?: return@Function "no-context"
      DeviceOperations.lockScreen(context)
    }

    AsyncFunction("wipeDevice") { wipeExternal: Boolean, promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
        promise.resolve(DeviceOperations.wipeDevice(context, wipeExternal))
      } catch (e: Exception) {
        promise.reject("ERR_MDM", e.message ?: "wipe failed", e)
      }
    }

    AsyncFunction("setPasswordRules") { minLength: Int, pinOnly: Boolean, minNumeric: Int, promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
        promise.resolve(DeviceOperations.setPasswordRules(context, minLength, pinOnly, minNumeric))
      } catch (e: Exception) {
        promise.reject("ERR_MDM", e.message ?: "setPasswordRules failed", e)
      }
    }

    AsyncFunction("setLockPassword") { newPassword: String, promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
        promise.resolve(DeviceOperations.setLockPassword(context, newPassword))
      } catch (e: Exception) {
        promise.reject("ERR_MDM", e.message ?: "setLockPassword failed", e)
      }
    }

    AsyncFunction("shutdownDevice") { promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
        promise.resolve(DeviceOperations.shutdownDevice(context))
      } catch (e: Exception) {
        promise.reject("ERR_SHUTDOWN", e.message ?: "shutdown failed", e)
      }
    }

    AsyncFunction("rebootDevice") { promise: Promise ->
      try {
        val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
        promise.resolve(DeviceOperations.rebootDevice(context))
      } catch (e: Exception) {
        promise.reject("ERR_REBOOT", e.message ?: "reboot failed", e)
      }
    }

    // ---------- Device Owner (DPC) ----------
    AsyncFunction("dpcStatus") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      val dpc = DeviceOperations.dpcController(context)
      promise.resolve(mapOf(
        "deviceOwner" to dpc.isDeviceOwner(),
        "admin" to dpc.isAdminActive(),
        "provisioned" to DeviceOperations.isDpcProvisioned(context),
        "accessibilityPermitted" to dpc.isAccessibilityPermitted(),
        "permittedServices" to dpc.getPermittedAccessibilityServices(),
        "recoveryToken" to DeviceOperations.getDpcRecoveryToken(context),
        "provisionCommand" to dpc.getProvisionCommand()
      ))
    }

    AsyncFunction("dpcPermitAccessibility") { enable: Boolean, promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.setPermittedAccessibilityServices(context, enable, alsoForceEnable = enable))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "setPermittedAccessibilityServices failed", e)
      }
    }

    AsyncFunction("dpcApplyRestrictions") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.applyDeviceOwnerRestrictions(context))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "applyDeviceOwnerRestrictions failed", e)
      }
    }

    AsyncFunction("dpcClearRestrictions") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.clearDeviceOwnerRestrictions(context))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "clearDeviceOwnerRestrictions failed", e)
      }
    }

    AsyncFunction("dpcSetInstallBlocked") { blocked: Boolean, promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.setInstallAppsBlocked(context, blocked))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "setInstallAppsBlocked failed", e)
      }
    }

    AsyncFunction("dpcSetUninstallBlocked") { blocked: Boolean, promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.setUninstallAppsBlocked(context, blocked))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "setUninstallAppsBlocked failed", e)
      }
    }

    AsyncFunction("dpcUnenroll") { recoveryToken: String, promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.unenrollDeviceOwner(context, recoveryToken))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "unenrollDeviceOwner failed", e)
      }
    }

    AsyncFunction("dpcAuditLogs") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      promise.resolve(mapOf("logs" to DeviceOperations.getAuditLog(context)))
    }

    AsyncFunction("dpcSetPasswordComplexity") { complexity: Int, promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.dpcController(context).setPasswordComplexity(complexity))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "setPasswordComplexity failed", e)
      }
    }

    AsyncFunction("dpcSetMinPasswordLength") { length: Int, promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      try {
        promise.resolve(DeviceOperations.dpcController(context).setMinimumPasswordLength(length))
      } catch (e: Exception) {
        promise.reject("ERR_DPC", e.message ?: "setMinimumPasswordLength failed", e)
      }
    }

    AsyncFunction("provisionDeviceOwner") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      val activity = appContext.currentActivity ?: run {
        promise.reject("ERR_NO_ACTIVITY", "Activity unavailable", null)
        return@AsyncFunction
      }
      val intent = Intent(activity, DeviceOwnerProvisioningActivity::class.java).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      activity.startActivity(intent)
      promise.resolve(true)
    }

    // ---------- storage & battery optimization ----------

    Function("hasStorageAccess") {
      val context = appContext.reactContext ?: return@Function false
      DeviceOperations.hasStorageAccess(context)
    }

    AsyncFunction("requestStorageAccess") { promise: Promise ->
      val activity = appContext.currentActivity ?: run {
        promise.reject("ERR_NO_ACTIVITY", "Activity unavailable", null)
        return@AsyncFunction
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
          data = Uri.parse("package:${activity.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
      } else {
        // Android 9 / SDK 28 — request READ_EXTERNAL_STORAGE at runtime
        val perm = Manifest.permission.READ_EXTERNAL_STORAGE
        if (ContextCompat.checkSelfPermission(activity, perm) != PackageManager.PERMISSION_GRANTED) {
          androidx.core.app.ActivityCompat.requestPermissions(activity, arrayOf(perm), 0)
        }
      }
      promise.resolve(true)
    }

    Function("isIgnoringBatteryOptimizations") {
      val context = appContext.reactContext ?: return@Function false
      DeviceOperations.isIgnoringBatteryOptimizations(context)
    }

    @SuppressLint("BatteryLife")
    AsyncFunction("requestIgnoreBatteryOptimizations") { promise: Promise ->
      val context = appContext.reactContext ?: run {
        promise.reject("ERR_NO_CONTEXT", "Context unavailable", null)
        return@AsyncFunction
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && !pm.isIgnoringBatteryOptimizations(context.packageName)) {
          val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${context.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          context.startActivity(intent)
        }
      }
      promise.resolve(true)
    }

    // ---------- persistent background client service ----------

    Function("configureClientService") { role: String, wsUrl: String, screenWsUrl: String, deviceToken: String, deviceId: String, registered: Boolean ->
      val context = appContext.reactContext ?: return@Function false
      context.getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE).edit()
        .putString(DeviceOperations.KEY_ROLE, role)
        .putString(DeviceOperations.KEY_WS_URL, wsUrl)
        .putString(DeviceOperations.KEY_SCREEN_WS_URL, screenWsUrl)
        .putString(DeviceOperations.KEY_DEVICE_TOKEN, deviceToken)
        .putString(DeviceOperations.KEY_DEVICE_ID, deviceId)
        .putBoolean(DeviceOperations.KEY_REGISTERED, registered)
        .apply()
      true
    }

    Function("clearClientServiceConfig") {
      val context = appContext.reactContext ?: return@Function false
      context.getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply()
      context.startService(
        Intent(context, PhoneLinkForegroundService::class.java).setAction(PhoneLinkForegroundService.ACTION_STOP)
      )
      true
    }

    Function("startClientService") { reconnect: Boolean ->
      val context = appContext.reactContext ?: return@Function false
      val intent = Intent(context, PhoneLinkForegroundService::class.java).apply {
        action = if (reconnect) PhoneLinkForegroundService.ACTION_RECONNECT else PhoneLinkForegroundService.ACTION_START
      }
      ContextCompat.startForegroundService(context, intent)
      true
    }

    Function("stopClientService") {
      val context = appContext.reactContext ?: return@Function false
      context.startService(
        Intent(context, PhoneLinkForegroundService::class.java).setAction(PhoneLinkForegroundService.ACTION_STOP)
      )
      true
    }

    Function("clientServiceStatus") {
      mapOf(
        "running" to PhoneLinkForegroundService.running,
        "wsConnected" to PhoneLinkForegroundService.wsConnected,
        "lastError" to PhoneLinkForegroundService.lastError,
        "lastConnectedAt" to PhoneLinkForegroundService.lastConnectedAt
      )
    }

    Function("getClientConfig") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      val prefs = context.getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE)
      val role = prefs.getString(DeviceOperations.KEY_ROLE, null)
      val registered = prefs.getBoolean(DeviceOperations.KEY_REGISTERED, false)
      val deviceToken = prefs.getString(DeviceOperations.KEY_DEVICE_TOKEN, null)
      val deviceId = prefs.getString(DeviceOperations.KEY_DEVICE_ID, null)
      val wsUrl = prefs.getString(DeviceOperations.KEY_WS_URL, null)
      val screenWsUrl = prefs.getString(DeviceOperations.KEY_SCREEN_WS_URL, null)
      mapOf(
        "role" to role,
        "registered" to registered,
        "deviceToken" to deviceToken,
        "deviceId" to deviceId,
        "wsUrl" to wsUrl,
        "screenWsUrl" to screenWsUrl
      )
    }

    Function("getProvisioningConfig") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.getProvisioningConfig(context)
    }

    Function("clearProvisioningConfig") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.clearProvisioningConfig(context)
      true
    }

    Function("applyProvisioningDefaults") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.applyProvisioningDefaults(context)
    }

    // ---------- power / system ----------

    Function("powerStatus") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.powerStatus(context)
    }

    Function("wakeScreen") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.wakeScreen(context)
    }

    Function("systemInfo") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.systemInfo(context)
    }

    Function("networkInfo") {
      val context = appContext.reactContext ?: return@Function mapOf("error" to "no-context")
      DeviceOperations.networkInfo(context)
    }

    // ---------- screen streaming ----------

    AsyncFunction("requestScreenCapture") { wsUrl: String, width: Int, fps: Int, quality: Int, audio: Boolean, promise: Promise ->
      if (ScreenCaptureService.running) {
        promise.resolve(screenStatus() + mapOf("result" to "already-running"))
        return@AsyncFunction
      }
      val activity = appContext.currentActivity ?: run {
        promise.reject("ERR_NO_ACTIVITY", "Open PhoneLink on the phone before starting screen sharing", null)
        return@AsyncFunction
      }
      if (pendingScreenPromise != null) {
        promise.reject("ERR_BUSY", "A screen capture request is already pending on the phone", null)
        return@AsyncFunction
      }
      pendingScreenPromise = promise
      pendingScreenWsUrl = wsUrl
      pendingScreenWidth = width
      pendingScreenFps = fps
      pendingScreenQuality = quality
      pendingAudioEnabled = false

      val audioSupported = audio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
      val hasAudioPermission = ContextCompat.checkSelfPermission(
        activity,
        Manifest.permission.RECORD_AUDIO,
      ) == PackageManager.PERMISSION_GRANTED
      if (audioSupported && !hasAudioPermission) {
        recordAudioLauncher.launch(
          Manifest.permission.RECORD_AUDIO,
          ActivityResultCallback { granted ->
            pendingAudioEnabled = granted
            val currentActivity = appContext.currentActivity
            if (currentActivity == null) {
              pendingScreenPromise?.reject("ERR_NO_ACTIVITY", "Open PhoneLink on the phone before starting screen sharing", null)
              pendingScreenPromise = null
              return@ActivityResultCallback
            }
            launchScreenCapturePrompt(currentActivity)
          },
        )
        return@AsyncFunction
      }

      pendingAudioEnabled = audioSupported && hasAudioPermission
      launchScreenCapturePrompt(activity)
    }

    Function("stopScreenCapture") {
      val context = appContext.reactContext
      if (context != null) {
        context.startService(
          Intent(context, ScreenCaptureService::class.java).setAction(ScreenCaptureService.ACTION_STOP)
        )
      }
      mapOf("result" to "stopped")
    }

    Function("screenStatus") {
      screenStatus()
    }

    Function("screenOptions") { width: Int, fps: Int, quality: Int ->
      val service = ScreenCaptureService.instance
      if (service == null) {
        mapOf("result" to "not-running")
      } else {
        val applied = service.applyOptions(width, fps, quality)
        mapOf(
          "result" to if (applied) "applied" else "failed",
          "width" to ScreenCaptureService.captureWidth,
          "height" to ScreenCaptureService.captureHeight,
          "fps" to ScreenCaptureService.targetFps,
          "quality" to ScreenCaptureService.jpegQuality
        )
      }
    }

    // ---------- accessibility / remote control ----------

    Function("accessibilityActive") {
      PhoneLinkAccessibilityService.isActive()
    }

    Function("openAccessibilitySettings") {
      val context = appContext.reactContext ?: return@Function false
      val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }

    Function("remoteTap") { x: Double, y: Double, normalized: Boolean ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      val (nx, ny) = if (normalized) {
        x.toFloat() to y.toFloat()
      } else {
        val metrics = service.resources.displayMetrics
        (x / metrics.widthPixels).toFloat() to (y / metrics.heightPixels).toFloat()
      }
      mapOf("ok" to service.tap(nx, ny))
    }

    Function("remoteSwipe") { x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Int, normalized: Boolean ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      val metrics = service.resources.displayMetrics
      val sx = if (normalized) x1.toFloat() else (x1 / metrics.widthPixels).toFloat()
      val sy = if (normalized) y1.toFloat() else (y1 / metrics.heightPixels).toFloat()
      val ex = if (normalized) x2.toFloat() else (x2 / metrics.widthPixels).toFloat()
      val ey = if (normalized) y2.toFloat() else (y2 / metrics.heightPixels).toFloat()
      mapOf("ok" to service.swipe(sx, sy, ex, ey, durationMs.toLong()))
    }

    Function("remoteScroll") { x: Double, y: Double, direction: Int, normalized: Boolean ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      val metrics = service.resources.displayMetrics
      val nx = if (normalized) x.toFloat() else (x / metrics.widthPixels).toFloat()
      val ny = if (normalized) y.toFloat() else (y / metrics.heightPixels).toFloat()
      mapOf("ok" to service.scroll(nx, ny, direction))
    }

    Function("remoteKey") { name: String ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      mapOf("ok" to service.globalAction(name))
    }

    Function("remoteKeyCode") { code: Int ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      val ok = service.pressKeyCode(code)
      mapOf("ok" to ok, "error" to if (ok) null else "key $code is not supported")
    }

    Function("remoteText") { text: String ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      val ok = service.typeText(text)
      mapOf("ok" to ok, "error" to if (ok) null else "no focused text field")
    }

    Function("remoteSearch") { text: String ->
      val service = PhoneLinkAccessibilityService.instance()
        ?: return@Function mapOf("ok" to false, "error" to "accessibility-disabled")
      val ok = service.typeIntoSearch(text)
      mapOf("ok" to ok, "error" to if (ok) null else "no search box found")
    }

    Function("showMessage") { text: String, durationMs: Int ->
      val service = PhoneLinkAccessibilityService.instance() ?: return@Function false
      service.showBanner(text, durationMs.toLong())
    }

    // ---------- file system ----------

    AsyncFunction("fsList") { path: String, promise: Promise ->
      runCatching { DeviceOperations.fsList(path) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "list failed", it) }
    }

    AsyncFunction("fsStat") { path: String, promise: Promise ->
      runCatching { DeviceOperations.fsStat(path) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "stat failed", it) }
    }

    AsyncFunction("fsRead") { path: String, maxBytes: Int, promise: Promise ->
      runCatching { DeviceOperations.fsRead(path, maxBytes) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "read failed", it) }
    }

    AsyncFunction("fsChunk") { path: String, start: Long, length: Int, promise: Promise ->
      runCatching { DeviceOperations.fsChunk(path, start, length) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "chunk failed", it) }
    }

    AsyncFunction("fsWrite") { path: String, b64: String, append: Boolean, promise: Promise ->
      runCatching { DeviceOperations.fsWrite(path, b64, append) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "write failed", it) }
    }

    AsyncFunction("fsMkdir") { path: String, promise: Promise ->
      runCatching { DeviceOperations.fsMkdir(path) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "mkdir failed", it) }
    }

    AsyncFunction("fsDelete") { path: String, promise: Promise ->
      runCatching { DeviceOperations.fsDelete(path) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "delete failed", it) }
    }

    AsyncFunction("fsRename") { path: String, newName: String, promise: Promise ->
      runCatching { DeviceOperations.fsRename(path, newName) }
        .onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("ERR_FS", it.message ?: "rename failed", it) }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != SCREEN_CAPTURE_REQUEST) return@OnActivityResult
      val promise = pendingScreenPromise
      pendingScreenPromise = null
      if (payload.resultCode != Activity.RESULT_OK || payload.data == null) {
        promise?.reject("ERR_SCREEN_DENIED", "Screen capture permission was denied on the phone", null)
        return@OnActivityResult
      }
      val context = appContext.reactContext ?: run {
        promise?.reject("ERR_NO_CONTEXT", "Activity context unavailable", null)
        return@OnActivityResult
      }
      try {
        val intent = Intent(context, ScreenCaptureService::class.java).apply {
          putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, payload.resultCode)
          putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, payload.data)
          putExtra(ScreenCaptureService.EXTRA_WS_URL, pendingScreenWsUrl)
          putExtra(ScreenCaptureService.EXTRA_WIDTH, pendingScreenWidth)
          putExtra(ScreenCaptureService.EXTRA_FPS, pendingScreenFps)
          putExtra(ScreenCaptureService.EXTRA_QUALITY, pendingScreenQuality)
          putExtra(ScreenCaptureService.EXTRA_AUDIO, pendingAudioEnabled)
        }
        ContextCompat.startForegroundService(context, intent)
        promise?.resolve(mapOf("result" to "started", "width" to pendingScreenWidth))
      } catch (e: Exception) {
        promise?.reject("ERR_SCREEN_START", e.message ?: "Could not start screen capture", e)
      }
    }
  }

  private fun launchScreenCapturePrompt(activity: Activity) {
    val manager = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    @Suppress("DEPRECATION")
    activity.startActivityForResult(manager.createScreenCaptureIntent(), SCREEN_CAPTURE_REQUEST)
  }

  private fun screenStatus(): Map<String, Any?> = mapOf(
    "running" to ScreenCaptureService.running,
    "width" to ScreenCaptureService.captureWidth,
    "height" to ScreenCaptureService.captureHeight,
    "screenWidth" to ScreenCaptureService.screenWidth,
    "screenHeight" to ScreenCaptureService.screenHeight,
    "fps" to ScreenCaptureService.targetFps,
    "quality" to ScreenCaptureService.jpegQuality,
    "audio" to ScreenCaptureService.audioStatus(),
    "accessibility" to PhoneLinkAccessibilityService.isActive()
  )

  companion object {
    const val SCREEN_CAPTURE_REQUEST = 0x5C12
  }
}

class RecordAudioPermissionContract : AppContextActivityResultContract<String, Boolean> {
  private val delegate = ActivityResultContracts.RequestPermission()

  override fun createIntent(context: Context, input: String): Intent =
    delegate.createIntent(context, input)

  override fun parseResult(input: String, resultCode: Int, intent: Intent?): Boolean =
    delegate.parseResult(resultCode, intent)
}
