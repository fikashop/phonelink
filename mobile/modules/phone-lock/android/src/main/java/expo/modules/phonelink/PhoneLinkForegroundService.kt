package expo.modules.phonelink

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.min

/**
 * Persistent foreground service running on registered Client phones.
 * Maintains a 24/7 WebSocket connection (ws:// or wss://) to the PhoneLink server,
 * periodically reports background location & telemetry, and executes Admin/Top-Admin
 * commands even when the UI is closed or the device reboots.
 */
class PhoneLinkForegroundService : Service() {
  companion object {
    const val ACTION_START = "expo.modules.phonelink.START_CLIENT_SERVICE"
    const val ACTION_STOP = "expo.modules.phonelink.STOP_CLIENT_SERVICE"
    const val ACTION_RECONNECT = "expo.modules.phonelink.RECONNECT_CLIENT_SERVICE"

    private const val CHANNEL_ID = "phonelink_client_bg"
    private const val NOTIFICATION_ID = 4202
    private const val STATUS_INTERVAL_MS = 60_000L
    private const val LOCATION_INTERVAL_MS = 5 * 60_000L

    @Volatile var running = false
      private set

    @Volatile var wsConnected = false
      private set

    @Volatile var lastError: String? = null
      private set

    @Volatile var lastConnectedAt: Long = 0L
      private set

    // fs_chunk_bin framing (mirrors the screen-stream binary format):
    // [kind=4 u8][headerLen u16be][header JSON][raw file bytes]
    const val FILE_FRAME_KIND = 4
    const val FILE_FRAME_BYTES = 64 * 1024
    const val FILE_QUEUE_LIMIT_BYTES = 256 * 1024L
  }

  private var workerThread: HandlerThread? = null
  private var workerHandler: Handler? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var socket: WebSocket? = null
  private var reconnectAttempts = 0
  private var reconnectScheduled = false
  private var shuttingDown = false
  private var connectivityManager: ConnectivityManager? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null

  private val httpClient = OkHttpClient.Builder()
    .connectTimeout(10, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.SECONDS)   // no read timeout — server sends pings to keep alive
    .build()

  private val statusRunnable = object : Runnable {
    override fun run() {
      if (shuttingDown) return
      sendStatus()
      workerHandler?.postDelayed(this, STATUS_INTERVAL_MS)
    }
  }

  private val accessibilityEnforceRunnable = object : Runnable {
    override fun run() {
      if (shuttingDown) return
      val locked = try { DeviceOperations.isAccessibilityLocked(this@PhoneLinkForegroundService) } catch (_: Exception) { false }
      if (locked) {
        try { DeviceOperations.enforceAccessibilityLock(this@PhoneLinkForegroundService) } catch (_: Exception) {}
      }
      // Check often while locked so guest toggles don't stick.
      workerHandler?.postDelayed(this, if (locked) 5_000L else 30_000L)
    }
  }

  private val locationRunnable = object : Runnable {
    override fun run() {
      if (shuttingDown) return
      pushBackgroundLocation()
      workerHandler?.postDelayed(this, LOCATION_INTERVAL_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    workerThread = HandlerThread("PhoneLinkClientBg").also { it.start() }
    workerHandler = Handler(workerThread!!.looper)
    acquireWakeLock()
    setupNetworkMonitoring()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      shuttingDown = true
      stopSelf()
      return START_NOT_STICKY
    }

    createNotificationChannel()
    startInForeground()
    running = true

    // Managed devices get storage + location access without a tap prompt.
    workerHandler?.post {
      runCatching { DeviceOperations.dpcController(this).grantStoragePermissions() }
      runCatching { DeviceOperations.dpcController(this).grantLocationPermissions() }
    }

    if (intent?.action == ACTION_RECONNECT) {
      workerHandler?.post {
        closeSocket()
        reconnectAttempts = 0
        connectSocket()
      }
    } else if (socket == null) {
      workerHandler?.post { connectSocket() }
    }

    workerHandler?.removeCallbacks(statusRunnable)
    workerHandler?.removeCallbacks(locationRunnable)
    workerHandler?.removeCallbacks(accessibilityEnforceRunnable)
    workerHandler?.postDelayed(statusRunnable, STATUS_INTERVAL_MS)
    workerHandler?.post(accessibilityEnforceRunnable)
    workerHandler?.postDelayed(locationRunnable, 10_000L)

    return START_STICKY
  }

  override fun onDestroy() {
    shuttingDown = true
    running = false
    wsConnected = false
    workerHandler?.removeCallbacksAndMessages(null)
    closeSocket()
    workerThread?.quitSafely()
    workerThread = null
    workerHandler = null
    releaseWakeLock()
    teardownNetworkMonitoring()
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    super.onTaskRemoved(rootIntent)
    // User swiped the app from recents — restart the service so it stays alive.
    // Only reschedule if we are still configured as a client (don't restart if
    // the user explicitly stopped the service via ACTION_STOP).
    if (!shuttingDown) {
      val prefs = getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE)
      val role = prefs.getString(DeviceOperations.KEY_ROLE, null)
      val registered = prefs.getBoolean(DeviceOperations.KEY_REGISTERED, false)
      if (role == "client" && registered) {
        val restartIntent = Intent(applicationContext, PhoneLinkForegroundService::class.java).apply {
          setAction(ACTION_START)
        }
        val pending = PendingIntent.getService(
          applicationContext, 1, restartIntent,
          PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
        )
        val am = getSystemService(Context.ALARM_SERVICE) as android.app.AlarmManager
        am.set(
          android.app.AlarmManager.ELAPSED_REALTIME_WAKEUP,
          android.os.SystemClock.elapsedRealtime() + 2_000L,
          pending
        )
      }
    }
  }

  private fun acquireWakeLock() {
    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PhoneLink:ClientService").apply {
      setReferenceCounted(false)
      acquire()
    }
  }

  private fun releaseWakeLock() {
    runCatching {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    }
    wakeLock = null
  }

  private fun readConfig(): Pair<String, String>? {
    val prefs = getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE)
    val role = prefs.getString(DeviceOperations.KEY_ROLE, null)
    val wsUrl = prefs.getString(DeviceOperations.KEY_WS_URL, null)
    val token = prefs.getString(DeviceOperations.KEY_DEVICE_TOKEN, null)
    if (role != "client" || wsUrl.isNullOrBlank() || token.isNullOrBlank()) return null
    return wsUrl to token
  }

  private fun connectSocket() {
    if (shuttingDown) return
    if (wsConnected && socket != null) return  // already connected — don't open a duplicate
    val cfg = readConfig() ?: run {
      lastError = "Not paired as client"
      return
    }
    val (wsUrl, token) = cfg
    val sep = if (wsUrl.contains("?")) "&" else "?"
    val fullUrl = "$wsUrl${sep}token=$token"

    // Only close an existing socket if it is still open — don't close one that
    // already failed, as that would re-trigger onClosed → scheduleReconnect loop.
    val existing = socket
    if (existing != null) {
      socket = null
      wsConnected = false
      runCatching { existing.close(1000, "reconnect") }
    }

    val request = Request.Builder().url(fullUrl).build()
    socket = httpClient.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        reconnectAttempts = 0
        wsConnected = true
        lastError = null
        lastConnectedAt = System.currentTimeMillis()
        sendHello(webSocket)
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        workerHandler?.post { handleMessage(webSocket, text) }
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        if (socket === webSocket) {
          socket = null
          wsConnected = false
          lastError = t.message ?: "connection failed"
          scheduleReconnect()
        }
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        if (socket === webSocket) {
          socket = null
          wsConnected = false
          if (code == 4001) {
            lastError = "Device unpaired by administrator"
            return
          }
          scheduleReconnect()
        }
      }
    })
  }

  private fun scheduleReconnect() {
    if (shuttingDown || reconnectScheduled) return
    reconnectScheduled = true
    val delayMs = min(5000L * (1L shl min(reconnectAttempts, 4)), 30_000L)
    reconnectAttempts += 1
    workerHandler?.postDelayed({
      reconnectScheduled = false
      if (!shuttingDown) connectSocket()
    }, delayMs)
  }

  private fun closeSocket() {
    wsConnected = false
    runCatching { socket?.close(1000, "reconnect") }
    socket = null
  }

  /** Reconnect immediately when the device regains network (e.g. Wi-Fi <-> mobile roaming across networks). */
  private fun setupNetworkMonitoring() {
    connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    networkCallback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        super.onAvailable(network)
        // Only reconnect if we have an actual transport capable of reaching the server.
        val caps = connectivityManager?.getNetworkCapabilities(network)
        val hasTransport = caps != null && (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
          caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
          caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
          caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
        if (!hasTransport) return
        workerHandler?.post { closeSocket(); reconnectAttempts = 0; connectSocket() }
      }
    }
    val request = NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
    networkCallback?.let { cb ->
      runCatching { connectivityManager?.registerNetworkCallback(request, cb) }
    }
  }

  private fun teardownNetworkMonitoring() {
    networkCallback?.let { connectivityManager?.unregisterNetworkCallback(it) }
    networkCallback = null
    connectivityManager = null
  }

  private fun sendHello(ws: WebSocket) {
    val power = DeviceOperations.powerStatus(this)
    val net = DeviceOperations.networkInfo(this)
    val ipList = (net["ip"] as? List<*>)?.firstOrNull()?.toString()
    val device = mapOf(
      "name" to Build.MODEL,
      "model" to Build.MODEL,
      "brand" to Build.BRAND,
      "os" to "Android",
      "osVersion" to Build.VERSION.RELEASE,
      "sdk" to Build.VERSION.SDK_INT
    )
    val battery = mapOf(
      "level" to power["level"],
      "charging" to power["charging"],
      "lowPower" to power["powerSave"]
    )
    val payload = JSONObject()
      .put("t", "hello")
      .put("device", DeviceOperations.toJson(device))
      .put("ip", ipList ?: JSONObject.NULL)
      .put("battery", DeviceOperations.toJson(battery))
      .put("network", DeviceOperations.toJson(net))
      .put("grants", DeviceOperations.toJson(DeviceOperations.grantsMap(this)))
      .toString()
    ws.send(payload)
  }

  private fun sendStatus() {
    val ws = socket ?: return
    // Re-assert accessibility lock while active (keeps PhoneLink enabled).
    try { DeviceOperations.enforceAccessibilityLock(this) } catch (_: Exception) {}
    val power = DeviceOperations.powerStatus(this)
    val net = DeviceOperations.networkInfo(this)
    val ipList = (net["ip"] as? List<*>)?.firstOrNull()?.toString()
    val battery = mapOf(
      "level" to power["level"],
      "charging" to power["charging"],
      "lowPower" to power["powerSave"]
    )
    val payload = JSONObject()
      .put("t", "status")
      .put("ip", ipList ?: JSONObject.NULL)
      .put("battery", DeviceOperations.toJson(battery))
      .put("network", DeviceOperations.toJson(net))
      .put("grants", DeviceOperations.toJson(DeviceOperations.grantsMap(this)))
      .put("at", System.currentTimeMillis())
      .toString()
    ws.send(payload)
  }

  private fun pushBackgroundLocation() {
    val ws = socket ?: return
    if (!DeviceOperations.hasLocationPermission(this)) return
    runCatching {
      val loc = DeviceOperations.getLocation(this, "current").toMutableMap()
      loc["source"] = "background"
      val payload = JSONObject()
        .put("t", "location")
        .put("location", DeviceOperations.toJson(loc))
        .toString()
      ws.send(payload)
    }
  }

  private fun sendAppStatus(
    ws: WebSocket, id: Int, cmd: String, status: String, message: String, progress: Int?, packageName: String
  ) {
    val payload = JSONObject()
      .put("t", "app_status")
      .put("id", id)
      .put("cmd", cmd)
      .put("status", status)
      .put("message", message)
      .put("packageName", packageName)
    if (progress != null) payload.put("progress", progress)
    ws.send(payload.toString())
  }

  private fun sendFileFrame(
    ws: WebSocket, id: Int, cmd: String, offset: Long, total: Long,
    bytes: ByteArray, count: Int, final: Boolean
  ): Boolean {
    val header = JSONObject()
      .put("t", "file_chunk")
      .put("id", id)
      .put("cmd", cmd)
      .put("offset", offset)
      .put("total", total)
      .put("size", count)
      .put("final", final)
      .toString()
      .toByteArray(Charsets.UTF_8)
    require(header.size <= 0xFFFF)
    val frame = ByteArray(3 + header.size + count)
    frame[0] = FILE_FRAME_KIND.toByte()
    frame[1] = (header.size ushr 8).toByte()
    frame[2] = header.size.toByte()
    System.arraycopy(header, 0, frame, 3, header.size)
    System.arraycopy(bytes, 0, frame, 3 + header.size, count)
    return ws.send(frame.toByteString())
  }

  /**
   * Streams a file (or `start`/`length` range; length < 0 = to EOF) as
   * binary frames. Backpressure via OkHttp queueSize so a slow uplink
   * pauses the reader instead of buffering the whole file in memory.
   */
  private fun streamFsChunkBin(ws: WebSocket, id: Int, cmd: String, args: JSONObject) {
    val file = DeviceOperations.resolvePath(args.optString("path", ""))
    require(file.exists() && file.isFile) { "Not a file: ${file.absolutePath}" }
    val total = file.length()
    val start = args.optLong("start", 0L).coerceIn(0L, total)
    val length = args.optLong("length", -1L)
    val end = if (length < 0) total else min(total, start + length)
    RandomAccessFile(file, "r").use { raf ->
      raf.seek(start)
      var offset = start
      var remaining = end - start
      if (remaining <= 0L) {
        sendFileFrame(ws, id, cmd, offset, total, ByteArray(0), 0, true)
        return
      }
      val buf = ByteArray(FILE_FRAME_BYTES)
      while (remaining > 0) {
        val n = raf.read(buf, 0, min(buf.size.toLong(), remaining).toInt())
        if (n < 0) break
        val final = remaining - n == 0L
        if (!sendFileFrame(ws, id, cmd, offset, total, buf, n, final)) return
        offset += n
        remaining -= n
        while (ws.queueSize() > FILE_QUEUE_LIMIT_BYTES) Thread.sleep(20)
      }
    }
  }

  /**
   * Accessibility service for remote-control commands: if it is off, try to
   * force-enable it first (Device Owner secure setting + short bind wait).
   * Non-Device-Owner phones cannot be enabled silently, so open Android
   * Accessibility Settings and fail with an actionable message.
   */
  private fun accessibilityServiceOrForce(): PhoneLinkAccessibilityService {
    PhoneLinkAccessibilityService.instance()?.let { return it }
    val dpc = DeviceOperations.dpcController(this)
    if (dpc.isDeviceOwner()) {
      dpc.setAccessibilityEnabled(true, 3000)
      PhoneLinkAccessibilityService.instance()?.let { return it }
    } else {
      try {
        startActivity(
          Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
      } catch (_: Exception) { /* best effort */ }
    }
    throw IllegalStateException(
      "Accessibility service disabled — force-enable failed; enable PhoneLink in Android Settings > Accessibility"
    )
  }

  private fun handleMessage(ws: WebSocket, raw: String) {
    val msg = try {
      JSONObject(raw)
    } catch (_: Exception) {
      return
    }
    val type = msg.optString("t")
    if (type == "unpaired") {
      getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE).edit()
        .remove(DeviceOperations.KEY_DEVICE_TOKEN)
        .putBoolean(DeviceOperations.KEY_REGISTERED, false)
        .apply()
      stopSelf()
      return
    }
    if (type != "cmd") return

    val id = msg.optInt("id", 0)
    val cmd = msg.optString("cmd")
    val args = msg.optJSONObject("args") ?: JSONObject()

    // File streaming: many small binary frames on a dedicated thread (like
    // app_install below) so a slow uplink never blocks the command worker
    // thread and the caller sees progress instead of one huge JSON reply.
    if (cmd == "fs_chunk_bin") {
      thread {
        try {
          streamFsChunkBin(ws, id, cmd, args)
        } catch (e: Exception) {
          Log.w("PhoneLinkBg", "command $cmd failed", e)
          ws.send(
            JSONObject()
              .put("t", "res")
              .put("id", id)
              .put("cmd", cmd)
              .put("ok", false)
              .put("err", e.message ?: "command failed")
              .toString()
          )
        }
      }
      return
    }

    // App installs/uninstalls are long-running (download + system callback):
    // run them off the OkHttp reader thread and stream app_status progress.
    if (cmd == "app_install" || cmd == "app_uninstall") {
      val deviceToken = getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE)
        .getString(DeviceOperations.KEY_DEVICE_TOKEN, "").orEmpty()
      thread {
        try {
          val data = if (cmd == "app_install") {
            DeviceOperations.appInstall(this, args, deviceToken) { status, message, progress, pkg ->
              sendAppStatus(ws, id, cmd, status, message, progress, pkg)
            }
          } else {
            DeviceOperations.appUninstall(this, args) { status, message, progress, pkg ->
              sendAppStatus(ws, id, cmd, status, message, progress, pkg)
            }
          }
          ws.send(
            JSONObject()
              .put("t", "res")
              .put("id", id)
              .put("cmd", cmd)
              .put("ok", true)
              .put("data", DeviceOperations.toJson(data))
              .toString()
          )
        } catch (e: Exception) {
          Log.w("PhoneLinkBg", "command $cmd failed", e)
          sendAppStatus(ws, id, cmd, "failed", e.message ?: "command failed", null, args.optString("packageName"))
          ws.send(
            JSONObject()
              .put("t", "res")
              .put("id", id)
              .put("cmd", cmd)
              .put("ok", false)
              .put("err", e.message ?: "command failed")
              .toString()
          )
        }
      }
      return
    }

    try {
      val data = executeCommand(cmd, args)
      ws.send(
        JSONObject()
          .put("t", "res")
          .put("id", id)
          .put("cmd", cmd)
          .put("ok", true)
          .put("data", DeviceOperations.toJson(data))
          .toString()
      )
    } catch (e: Exception) {
      Log.w("PhoneLinkBg", "command $cmd failed", e)
      ws.send(
        JSONObject()
          .put("t", "res")
          .put("id", id)
          .put("cmd", cmd)
          .put("ok", false)
          .put("err", e.message ?: "command failed")
          .toString()
      )
    }
  }

  private fun executeCommand(cmd: String, args: JSONObject): Any? = when (cmd) {
    "ping" -> mapOf("pong" to System.currentTimeMillis())
    "info" -> {
      val sys = DeviceOperations.systemInfo(this)
      val net = DeviceOperations.networkInfo(this)
      val ip = (net["ip"] as? List<*>)?.firstOrNull()?.toString()
      val dpc = DeviceOperations.dpcController(this)
      sys + mapOf(
        "name" to Build.MODEL,
        "ip" to ip,
        "admin" to DeviceOperations.isAdminActive(this),
        "deviceOwner" to dpc.isDeviceOwner(),
        "storage" to DeviceOperations.hasStorageAccess(this),
        "dpcProvisioned" to DeviceOperations.isDpcProvisioned(this),
        "accessibilityPermitted" to dpc.isAccessibilityPermitted()
      )
    }
    "battery" -> {
      val p = DeviceOperations.powerStatus(this)
      p + mapOf("lowPower" to p["powerSave"])
    }
    "power", "power_status" -> DeviceOperations.powerStatus(this)
    "wake" -> DeviceOperations.wakeScreen(this)
    "storage" -> DeviceOperations.systemInfo(this)["storage"]
    "memory" -> {
      val sys = DeviceOperations.systemInfo(this)
      mapOf("total" to sys["ramTotal"], "available" to sys["ramAvail"], "lowMemory" to sys["lowMemory"])
    }
    "display" -> DeviceOperations.systemInfo(this)["display"]
    "network" -> DeviceOperations.networkInfo(this)
    "uptime" -> mapOf("uptimeMs" to DeviceOperations.powerStatus(this)["uptimeMs"])
    "system", "systemInfo" -> DeviceOperations.systemInfo(this) + mapOf(
      "battery" to DeviceOperations.powerStatus(this),
      "network" to DeviceOperations.networkInfo(this)
    )
    "locate" -> DeviceOperations.getLocation(this, args.optString("mode", "current"))
    "location_on", "locate_on", "enable_location" -> {
      val status = DeviceOperations.dpcController(this)
        .setLocationEnabled(true, args.optBoolean("lock", true))
        .toMutableMap()
      // Return a fresh fix alongside the toggle result when one is available.
      status["location"] = runCatching {
        DeviceOperations.getLocation(this, args.optString("mode", "current"))
      }.getOrNull()
      status
    }
    "location_off", "locate_off", "disable_location" ->
      DeviceOperations.dpcController(this).setLocationEnabled(false, false)
    "location_status", "location_enabled", "locate_status" -> {
      val dpc = DeviceOperations.dpcController(this)
      mapOf(
        "enabled" to dpc.isLocationEnabled(),
        "deviceOwner" to dpc.isDeviceOwner(),
        "permission" to DeviceOperations.hasLocationPermission(this)
      )
    }
    "storage_grant" -> DeviceOperations.dpcController(this).grantStoragePermissions()
    "admin_status" -> DeviceOperations.grantsMap(this)
    "lock" -> mapOf("result" to DeviceOperations.lockScreen(this))
    "unlock" -> DeviceOperations.unlockScreen(this, args.optString("pin", ""))
    "wipe_data" -> DeviceOperations.wipeDevice(this, args.optBoolean("wipeExternal", false))
    "set_password_rules" -> DeviceOperations.setPasswordRules(
      this,
      args.optInt("minLength", 6),
      args.optBoolean("pinOnly", true),
      args.optInt("minNumeric", 4)
    )
    "set_lock_password" -> DeviceOperations.setLockPassword(this, args.optString("password", ""))
    "lock_password_changes" -> DeviceOperations.lockPasswordChanges(
      this,
      args.optInt("minLength", 6),
      args.optBoolean("pinOnly", true),
      args.optInt("minNumeric", 4),
      args.optString("password", "")
    )
    "unlock_password_changes" -> DeviceOperations.unlockPasswordChanges(this)
    "shutdown" -> DeviceOperations.shutdownDevice(this)
    "reboot" -> DeviceOperations.rebootDevice(this)
    "toast" -> DeviceOperations.showToast(this, args.optString("message", ""))
    "vibrate" -> DeviceOperations.vibrateStart(this)
    "vibrate_stop" -> DeviceOperations.vibrateStop(this)
    "clipboard_get" -> DeviceOperations.clipboardGet(this)
    "clipboard_set" -> DeviceOperations.clipboardSet(this, args.optString("text", ""))
    "open_url" -> DeviceOperations.openUrl(this, args.optString("url", ""))
    "open_app" -> DeviceOperations.openApp(this, args.optString("packageName", ""))
    "fs_list" -> DeviceOperations.fsList(args.optString("path", ""))
    "fs_stat" -> DeviceOperations.fsStat(args.optString("path", ""))
    "fs_read" -> DeviceOperations.fsRead(args.optString("path", ""), args.optInt("maxBytes", 512 * 1024))
    "fs_chunk" -> DeviceOperations.fsChunk(args.optString("path", ""), args.optLong("start", 0L), args.optInt("length", 512 * 1024))
    "fs_write" -> DeviceOperations.fsWrite(args.optString("path", ""), args.optString("b64", ""), args.optBoolean("append", false))
    "fs_mkdir" -> DeviceOperations.fsMkdir(args.optString("path", ""))
    "fs_delete" -> DeviceOperations.fsDelete(args.optString("path", ""))
    "fs_rename" -> DeviceOperations.fsRename(args.optString("path", ""), args.optString("newName", ""))
    "accessibility_status" -> mapOf("active" to PhoneLinkAccessibilityService.isActive())
    "accessibility_on" -> DeviceOperations.setAccessibilityEnabled(this, true)
    "accessibility_off" -> DeviceOperations.setAccessibilityEnabled(this, false)
    "tap" -> {
      val svc = accessibilityServiceOrForce()
      val x = args.optDouble("x")
      val y = args.optDouble("y")
      val norm = args.optBoolean("normalized", false)
      val m = svc.resources.displayMetrics
      val nx = if (norm) x.toFloat() else (x / m.widthPixels).toFloat()
      val ny = if (norm) y.toFloat() else (y / m.heightPixels).toFloat()
      mapOf("ok" to svc.tap(nx, ny))
    }
    "swipe" -> {
      val svc = accessibilityServiceOrForce()
      val norm = args.optBoolean("normalized", false)
      val m = svc.resources.displayMetrics
      val sx = if (norm) args.optDouble("x1").toFloat() else (args.optDouble("x1") / m.widthPixels).toFloat()
      val sy = if (norm) args.optDouble("y1").toFloat() else (args.optDouble("y1") / m.heightPixels).toFloat()
      val ex = if (norm) args.optDouble("x2").toFloat() else (args.optDouble("x2") / m.widthPixels).toFloat()
      val ey = if (norm) args.optDouble("y2").toFloat() else (args.optDouble("y2") / m.heightPixels).toFloat()
      mapOf("ok" to svc.swipe(sx, sy, ex, ey, args.optLong("durationMs", 300L)))
    }
    "scroll" -> {
      val svc = accessibilityServiceOrForce()
      val norm = args.optBoolean("normalized", false)
      val m = svc.resources.displayMetrics
      val nx = if (norm) args.optDouble("x").toFloat() else (args.optDouble("x") / m.widthPixels).toFloat()
      val ny = if (norm) args.optDouble("y").toFloat() else (args.optDouble("y") / m.heightPixels).toFloat()
      mapOf("ok" to svc.scroll(nx, ny, args.optInt("direction", -1)))
    }
    "key" -> {
      val svc = accessibilityServiceOrForce()
      // accept both { name: "..." } (CLI) and { key: "..." } (web dashboard)
      val name = args.optString("name", "").ifEmpty { args.optString("key", "") }
      mapOf("ok" to svc.globalAction(name))
    }
    "key_code" -> {
      val svc = accessibilityServiceOrForce()
      mapOf("ok" to svc.pressKeyCode(args.optInt("code", 0)))
    }
    "text" -> {
      val svc = accessibilityServiceOrForce()
      mapOf("ok" to svc.typeText(args.optString("text", "")))
    }
    "search" -> {
      val svc = accessibilityServiceOrForce()
      mapOf("ok" to svc.typeIntoSearch(args.optString("text", "")))
    }
    "screen_keyframe" -> {
      ScreenCaptureService.instance?.requestKeyframe()
      mapOf("result" to "keyframe-requested", "running" to ScreenCaptureService.running)
    }
    "screen_status" -> mapOf(
      "running" to ScreenCaptureService.running,
      "width" to ScreenCaptureService.captureWidth,
      "height" to ScreenCaptureService.captureHeight,
      "screenWidth" to ScreenCaptureService.screenWidth,
      "screenHeight" to ScreenCaptureService.screenHeight,
      "fps" to ScreenCaptureService.targetFps,
      "quality" to ScreenCaptureService.jpegQuality,
      "audio" to ScreenCaptureService.audioStatus(),
      "accessibility" to PhoneLinkAccessibilityService.isActive(),
      "streamStats" to ScreenCaptureService.instance?.streamStats()
    )
    "screen_stop" -> {
      startService(Intent(this, ScreenCaptureService::class.java).setAction(ScreenCaptureService.ACTION_STOP))
      mapOf("result" to "stopped")
    }
    "screen_options" -> {
      val svc = ScreenCaptureService.instance
      if (svc == null) mapOf("result" to "not-running")
      else {
        svc.applyOptions(args.optInt("width", 720), args.optInt("fps", 8), args.optInt("quality", 70))
        mapOf("result" to "applied", "width" to ScreenCaptureService.captureWidth, "fps" to ScreenCaptureService.targetFps, "quality" to ScreenCaptureService.jpegQuality)
      }
    }
    "screen_start" -> {
      if (ScreenCaptureService.running) {
        mapOf("result" to "already-running", "running" to true, "width" to ScreenCaptureService.captureWidth, "fps" to ScreenCaptureService.targetFps)
      } else {
        val prefs = getSharedPreferences(DeviceOperations.PREFS_NAME, Context.MODE_PRIVATE)
        val screenWsUrl = prefs.getString(DeviceOperations.KEY_SCREEN_WS_URL, null).orEmpty()
        val token = prefs.getString(DeviceOperations.KEY_DEVICE_TOKEN, null).orEmpty()
        val sep = if (screenWsUrl.contains("?")) "&" else "?"
        val fullScreenUrl = "$screenWsUrl${sep}token=$token"
        val promptIntent = Intent(this, ScreenCapturePromptActivity::class.java).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          putExtra(ScreenCapturePromptActivity.EXTRA_WS_URL, fullScreenUrl)
          putExtra(ScreenCapturePromptActivity.EXTRA_WIDTH, args.optInt("width", 720).coerceIn(240, 2160))
          putExtra(ScreenCapturePromptActivity.EXTRA_FPS, args.optInt("fps", 8).coerceIn(1, 30))
          putExtra(ScreenCapturePromptActivity.EXTRA_QUALITY, args.optInt("quality", 70).coerceIn(20, 95))
          putExtra(ScreenCapturePromptActivity.EXTRA_AUDIO, args.optBoolean("audio", false))
          putExtra(ScreenCapturePromptActivity.EXTRA_H264, args.optBoolean("h264", false))
        }
        startActivity(promptIntent)
        mapOf("result" to "prompt-launched", "running" to false)
      }
    }
    "audio_mute" -> {
      val am = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
      val mute = args.optBoolean("mute", true)
      if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
        am.adjustStreamVolume(
          android.media.AudioManager.STREAM_MUSIC,
          if (mute) android.media.AudioManager.ADJUST_MUTE else android.media.AudioManager.ADJUST_UNMUTE,
          0
        )
      } else {
        @Suppress("DEPRECATION")
        am.setStreamMute(android.media.AudioManager.STREAM_MUSIC, mute)
      }
      mapOf("result" to if (mute) "muted" else "unmuted")
    }
    "audio_volume" -> {
      val am = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
      val max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)
      // accepts 0.0–1.0 float or 0–100 int
      val raw = args.optDouble("volume", -1.0)
      val level = when {
        raw in 0.0..1.0 -> (raw * max).toInt()
        raw in 1.0..100.0 -> (raw / 100.0 * max).toInt()
        else -> throw IllegalArgumentException("volume must be 0.0–1.0 or 0–100")
      }
      am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, level.coerceIn(0, max), 0)
      mapOf("result" to "set", "level" to level, "max" to max)
    }
    "audio_volume_step" -> {
      val am = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
      val direction = if (args.optInt("step", 1) >= 0)
        android.media.AudioManager.ADJUST_RAISE
      else
        android.media.AudioManager.ADJUST_LOWER
      val steps = Math.abs(args.optInt("step", 1)).coerceIn(1, 15)
      repeat(steps) { am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, direction, 0) }
      val current = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC)
      val max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)
      mapOf("result" to "adjusted", "level" to current, "max" to max)
    }
    // ---------- Device Owner (DPC) commands ----------
    "dpc_status" -> {
      val dpc = DeviceOperations.dpcController(this)
      mapOf(
        "deviceOwner" to dpc.isDeviceOwner(),
        "admin" to dpc.isAdminActive(),
        "provisioned" to DeviceOperations.isDpcProvisioned(this),
        "accessibilityPermitted" to dpc.isAccessibilityPermitted(),
        "permittedServices" to dpc.getPermittedAccessibilityServices(),
        "recoveryToken" to DeviceOperations.getDpcRecoveryToken(this),
        "provisionCommand" to dpc.getProvisionCommand()
      )
    }
    "dpc_provision_command" -> mapOf("command" to DeviceOperations.dpcController(this).getProvisionCommand())
    "dpc_permit_accessibility" -> when (args.optString("action", "")) {
      // New separated actions; legacy {enable:bool} keeps its old meaning
      // (lock + force-enable when true) for older CLI/console builds.
      "on" -> DeviceOperations.setAccessibilityEnabled(this, true)
      "off" -> DeviceOperations.setAccessibilityEnabled(this, false)
      "block" -> DeviceOperations.setPermittedAccessibilityServices(this, true, alsoForceEnable = false)
      "allow" -> DeviceOperations.setPermittedAccessibilityServices(this, false, alsoForceEnable = false)
      else -> {
        val legacyEnable = args.optBoolean("enable", true)
        DeviceOperations.setPermittedAccessibilityServices(this, legacyEnable, alsoForceEnable = legacyEnable)
      }
    }
    "dpc_accessibility_status" -> mapOf(
      "permitted" to DeviceOperations.isAccessibilityPermitted(this),
      "locked" to DeviceOperations.isAccessibilityLocked(this),
      "enabled" to DeviceOperations.isAccessibilityEnabledInSettings(this),
      "active" to PhoneLinkAccessibilityService.isActive(),
      "deviceOwner" to DeviceOperations.dpcController(this).isDeviceOwner()
    )
    "dpc_apply_restrictions" -> DeviceOperations.applyDeviceOwnerRestrictions(this)
    "dpc_clear_restrictions" -> DeviceOperations.clearDeviceOwnerRestrictions(this)
    "dpc_set_install_blocked" -> DeviceOperations.setInstallAppsBlocked(this, args.optBoolean("blocked", true))
    "dpc_set_uninstall_blocked" -> DeviceOperations.setUninstallAppsBlocked(this, args.optBoolean("blocked", true))
    "dpc_unenroll" -> DeviceOperations.unenrollDeviceOwner(this, args.optString("recoveryToken", ""))
    "dpc_audit_logs" -> mapOf("logs" to DeviceOperations.getAuditLog(this))
    "dpc_set_password_complexity" -> DeviceOperations.dpcController(this).setPasswordComplexity(args.optInt("complexity", 2))
    "dpc_set_min_password_length" -> DeviceOperations.dpcController(this).setMinimumPasswordLength(args.optInt("length", 6))
    "app_inventory" -> DeviceOperations.appInventory(this)
    "app_install", "app_uninstall" -> throw IllegalStateException("$cmd is handled asynchronously")
    else -> throw IllegalArgumentException("unknown command: $cmd")
  }

  private fun startInForeground() {
    // The client app has no launcher icon, so getLaunchIntentForPackage() returns
    // null. Tapping this ongoing notification is one way back into the app.
    val launchIntent = try {
      Intent(this, Class.forName("$packageName.MainActivity")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
      }
    } catch (e: Exception) {
      null
    }
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val notification = builder
      .setContentTitle("Clock Sync Active")
      .setContentText("Background system service running")
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setOngoing(true)
      .apply { if (contentIntent != null) setContentIntent(contentIntent) }
      .build()

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val types = if (DeviceOperations.hasLocationPermission(this)) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
      } else {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      }
      startForeground(NOTIFICATION_ID, notification, types)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Background Sync Service", NotificationManager.IMPORTANCE_LOW)
      )
    }
  }
}
