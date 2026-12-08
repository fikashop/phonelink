package expo.modules.phonelink

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.KeyguardManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Path
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * Performs gestures and text insertion on behalf of the paired PC.
 *
 * This service is only active after the user explicitly enables PhoneLink under
 * Android Settings > Accessibility. It cannot capture the screen on its own and
 * it cannot read arbitrary app content beyond the focused input node.
 */
class PhoneLinkAccessibilityService : AccessibilityService() {
  companion object {
    @Volatile private var activeInstance: PhoneLinkAccessibilityService? = null

    fun isActive(): Boolean = activeInstance != null

    fun instance(): PhoneLinkAccessibilityService? = activeInstance

    // Samsung One UI shows THREE levels for shutdown/restart:
    //   Level 1 — power menu:            "Power off"  |  "Restart"  |  …
    //   Level 2 — action picker dialog:  "Power off"  |  "Restart"
    //   Level 3 — final confirm dialog:  "Power off"  (or just "OK" / "Confirm")
    //
    // STEP1_* = what to click in the initial power menu
    // STEP2_SHUTDOWN / STEP2_RESTART = what to click in the action-picker dialog
    // STEP3_CONFIRM = what to click in the final confirmation dialog

    val STEP1_SHUTDOWN = listOf("power off", "shut down", "shutdown", "turn off", "switch off")
    val STEP1_RESTART  = listOf("restart", "reboot")

    // On Samsung the action-picker reuses the same labels — same as step 1
    val STEP2_SHUTDOWN = listOf("power off", "shut down", "shutdown", "turn off", "switch off")
    val STEP2_RESTART  = listOf("restart", "reboot")

    // Final confirm: may be a labelled button or a generic OK/Confirm
    val STEP3_CONFIRM  = listOf(
      "power off", "shut down", "shutdown", "turn off", "switch off",
      "restart", "reboot",
      "ok", "confirm", "yes", "done"
    )

    // Keep old names as aliases so DeviceOperations compiles unchanged
    val SHUTDOWN_CONFIRM_TARGETS get() = STEP3_CONFIRM
    val RESTART_CONFIRM_TARGETS  get() = STEP3_CONFIRM
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    activeInstance = this
    try {
      // If admin locked accessibility to PhoneLink, re-assert policy on (re)connect.
      val ctx = applicationContext
      if (DeviceOperations.isAccessibilityLocked(ctx)) {
        DeviceOperations.enforceAccessibilityLock(ctx)
      }
    } catch (_: Exception) {}
  }

  override fun onDestroy() {
    mainHandler.post { removeBanner() }
    if (activeInstance === this) activeInstance = null
    super.onDestroy()
  }

  override fun onInterrupt() {
    // Nothing to interrupt.
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // PhoneLink does not inspect notification or app content through this service.
  }

  // ---------- 30-second on-screen message ----------

  private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
  private var bannerView: View? = null
  private var bannerRemoval: Runnable? = null

  /**
   * Shows a toast-like banner over other apps using TYPE_ACCESSIBILITY_OVERLAY,
   * so no SYSTEM_ALERT_WINDOW permission is needed.
   */
  fun showBanner(text: String, durationMs: Long): Boolean {
    if (text.isBlank()) return false
    val body = text.trim()
    val duration = durationMs.coerceIn(1_000L, 60_000L)
    mainHandler.post {
      removeBanner()
      try {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val density = resources.displayMetrics.density
        fun dp(value: Float) = (value * density).toInt()

        val message = TextView(this).apply {
          this.text = body
          setTextColor(Color.WHITE)
          textSize = 15f
          maxLines = 5
          ellipsize = TextUtils.TruncateAt.END
          setPadding(dp(18f), dp(12f), dp(18f), dp(12f))
          background = GradientDrawable().apply {
            cornerRadius = dp(16f).toFloat()
            setColor(Color.parseColor("#F0202124"))
          }
          elevation = dp(6f).toFloat()
        }

        val container = FrameLayout(this).apply {
          setPadding(dp(16f), dp(56f), dp(16f), 0)
          addView(
            message,
            FrameLayout.LayoutParams(
              FrameLayout.LayoutParams.MATCH_PARENT,
              FrameLayout.LayoutParams.WRAP_CONTENT
            )
          )
        }

        val params = WindowManager.LayoutParams(
          WindowManager.LayoutParams.MATCH_PARENT,
          WindowManager.LayoutParams.WRAP_CONTENT,
          WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
          PixelFormat.TRANSLUCENT
        ).apply {
          gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        }

        wm.addView(container, params)
        bannerView = container
        bannerRemoval = Runnable { removeBanner() }.also {
          mainHandler.postDelayed(it, duration)
        }
      } catch (e: Exception) {
        Log.w("PhoneLink", "showBanner failed", e)
      }
    }
    return true
  }

  private fun removeBanner() {
    bannerRemoval?.let(mainHandler::removeCallbacks)
    bannerRemoval = null
    bannerView?.let { view ->
      runCatching {
        (getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(view)
      }
    }
    bannerView = null
  }

  fun tap(normalizedX: Float, normalizedY: Float): Boolean {
    val metrics = resources.displayMetrics
    val x = (normalizedX.coerceIn(0f, 1f) * (metrics.widthPixels - 1)).toFloat()
    val y = (normalizedY.coerceIn(0f, 1f) * (metrics.heightPixels - 1)).toFloat()
    return dispatchTap(x, y)
  }

  private fun dispatchTap(x: Float, y: Float): Boolean {
    val path = Path().apply { moveTo(x, y) }
    return dispatch(path, 60L)
  }

  fun swipe(
    startX: Float,
    startY: Float,
    endX: Float,
    endY: Float,
    durationMs: Long
  ): Boolean {
    val metrics = resources.displayMetrics
    val path = Path().apply {
      moveTo(startX.coerceIn(0f, 1f) * (metrics.widthPixels - 1), startY.coerceIn(0f, 1f) * (metrics.heightPixels - 1))
      lineTo(endX.coerceIn(0f, 1f) * (metrics.widthPixels - 1), endY.coerceIn(0f, 1f) * (metrics.heightPixels - 1))
    }
    return dispatch(path, durationMs.coerceIn(40L, 3000L))
  }

  fun scroll(normalizedX: Float, normalizedY: Float, direction: Int): Boolean {
    val delta = if (direction >= 0) 0.35f else -0.35f
    val endY = (normalizedY + delta).coerceIn(0.02f, 0.98f)
    return swipe(normalizedX, normalizedY, normalizedX, endY, 220L)
  }

  fun typeText(text: String): Boolean {
    for (node in editableNodes()) {
      if (applyText(node, text)) return true
    }
    Log.d("PhoneLink", "typeText: no editable node accepted the text")
    return false
  }

  /**
   * Finds the visible search field and types into it without a manual tap.
   * Search boxes are detected by id/hint/class, falling back to the focused field.
   */
  fun typeIntoSearch(text: String): Boolean {
    val nodes = editableNodes()
    if (nodes.isEmpty()) return false

    val search = nodes.firstOrNull { it.isFocused && isSearchField(it) }
      ?: nodes.firstOrNull(::isSearchField)
      ?: nodes.firstOrNull { it.isFocused }
      ?: nodes.first()

    search.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    val ok = applyText(search, text)
    Log.d("PhoneLink", "searchText: id=${search.viewIdResourceName} class=${search.className} ok=$ok")
    return ok
  }

  private fun isSearchField(node: AccessibilityNodeInfo): Boolean {
    val id = node.viewIdResourceName?.lowercase().orEmpty()
    val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      node.hintText?.toString()?.lowercase().orEmpty()
    } else {
      ""
    }
    val cls = node.className?.toString()?.lowercase().orEmpty()
    return id.contains("search") || hint.contains("search") || cls.contains("search")
  }

  private fun applyText(node: AccessibilityNodeInfo, text: String): Boolean {
    val args = Bundle().apply {
      putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
    }
    if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true
    node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true

    // Some React Native / OEM fields reject ACTION_SET_TEXT but accept a paste.
    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    clipboard?.setPrimaryClip(ClipData.newPlainText("PhoneLink", text))
    return node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
  }

  /**
   * The IME can be the active window while a field is focused, so include every
   * window. findFocus(FOCUS_INPUT) is unreliable for React Native inputs, so
   * collect editable nodes by walking each tree.
   */
  private fun editableNodes(): List<AccessibilityNodeInfo> {
    val roots = buildList {
      rootInActiveWindow?.let(::add)
      windows
        .sortedByDescending { it.type == android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION }
        .mapNotNullTo(this) { it.root }
    }

    val editable = mutableListOf<AccessibilityNodeInfo>()
    for (root in roots) {
      root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.let {
        if (it.isEditable) editable.add(it)
      }
      val queue = ArrayDeque<AccessibilityNodeInfo>()
      queue.add(root)
      while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        if (node.isEditable && editable.none { existing -> existing == node }) {
          editable.add(node)
        }
        for (i in 0 until node.childCount) {
          node.getChild(i)?.let(queue::add)
        }
      }
    }
    return editable.sortedByDescending { it.isFocused }
  }

  // ---------- lock screen unlock ----------

  /**
   * Wakes the keyguard bouncer and enters [pin] without user interaction.
   * Uses the numeric keypad when present, otherwise writes into the password
   * field and submits with the keyboard Enter key. The credential is never
   * written to the clipboard or logged.
   */
  fun unlockWithPin(pin: String): Map<String, Any?> {
    if (pin.isEmpty()) return mapOf("result" to "missing-pin")
    if (!isKeyguardLocked()) return mapOf("result" to "already-unlocked")

    // Swipe up to reveal the secure bouncer if it is not already showing.
    if (keyguardEditable() == null && !hasKeyguardKeypad()) {
      swipe(0.5f, 0.9f, 0.5f, 0.25f, 300L)
      SystemClock.sleep(250L)
    }

    val deadline = SystemClock.uptimeMillis() + 3_000L
    var textTried = false
    var keypadTried = false

    while (SystemClock.uptimeMillis() < deadline) {
      if (!isKeyguardLocked()) return mapOf("result" to "unlocked", "method" to "already")

      // Numeric keyguard: tap the PIN pad, then its OK key. Do not also write
      // into the PIN field or the digits are duplicated.
      if (!keypadTried && hasKeyguardKeypad()) {
        keypadTried = true
        if (tapKeyguardDigits(pin)) {
          submitKeyguard()
          if (awaitUnlock(2_000L)) return mapOf("result" to "unlocked", "method" to "keypad")
        }
        continue
      }

      if (!textTried && !keypadTried) {
        val field = keyguardEditable()
        if (field != null) {
          textTried = true
          if (setKeyguardText(field, pin)) {
            submitKeyguard()
            if (awaitUnlock(2_000L)) return mapOf("result" to "unlocked", "method" to "text")
          }
        }
      }

      SystemClock.sleep(120L)
    }

    return mapOf(
      "result" to if (!isKeyguardLocked()) "unlocked" else "failed",
      "reason" to "could not enter the PIN on the lock screen",
      "method" to when {
        textTried -> "text"
        keypadTried -> "keypad"
        else -> "none"
      }
    )
  }

  private fun keyguardManager(): KeyguardManager? =
    getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager

  private fun isKeyguardLocked(): Boolean = keyguardManager()?.isKeyguardLocked ?: false

  private fun awaitUnlock(timeoutMs: Long): Boolean {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    while (SystemClock.uptimeMillis() < deadline) {
      if (!isKeyguardLocked()) return true
      SystemClock.sleep(100L)
    }
    return !isKeyguardLocked()
  }

  private fun keyguardRoots(): List<AccessibilityNodeInfo> {
    val system = windows
      .filter { it.type == android.view.accessibility.AccessibilityWindowInfo.TYPE_SYSTEM }
      .mapNotNull { it.root }
    if (system.isNotEmpty()) return system
    return listOfNotNull(rootInActiveWindow)
  }

  private fun keyguardEditable(): AccessibilityNodeInfo? {
    val nodes = mutableListOf<AccessibilityNodeInfo>()
    for (root in keyguardRoots()) {
      root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.let { if (it.isEditable) nodes.add(it) }
      val queue = ArrayDeque<AccessibilityNodeInfo>()
      queue.add(root)
      while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        if (node.isVisibleToUser && node.isEditable && nodes.none { it == node }) nodes.add(node)
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
      }
    }
    return nodes.firstOrNull { it.isFocused } ?: nodes.firstOrNull()
  }

  private fun hasKeyguardKeypad(): Boolean =
    findKeyguardNode { node -> node.isClickable && hasExactLabel(node, "1") } != null &&
      findKeyguardNode { node -> node.isClickable && hasExactLabel(node, "0") } != null

  private fun tapKeyguardDigits(pin: String): Boolean {
    if (!pin.all(Char::isDigit)) return false
    for (digit in pin) {
      val node = findKeyguardNode { it.isClickable && hasExactLabel(it, digit.toString()) }
        ?: return false
      if (!clickNode(node)) return false
      SystemClock.sleep(60L)
    }
    return true
  }

  private fun hasExactLabel(node: AccessibilityNodeInfo, value: String): Boolean =
    node.text?.toString()?.trim() == value ||
      node.contentDescription?.toString()?.trim() == value

  private fun submitKeyguard(): Boolean {
    val field = keyguardEditable()
    if (field != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
      field.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
    ) {
      return true
    }
    // Samsung and many OEM keyguards have no visible submit button; the IME
    // Enter/Done key performs the unlock. Make sure the keyboard is showing.
    awaitKeyguardKeyboard(900L)
    if (tapImeKey(enterLabels)) return true
    val labels = listOf("enter", "unlock", "confirm", "done", "ok", "check", "→", "✓")
    val node = findKeyguardNode { candidate ->
      candidate.isClickable && labels.any { nodeLabel(candidate).contains(it) }
    }
    return node != null && clickNode(node)
  }

  private fun keyguardKeyboardVisible(): Boolean =
    windows.any { it.type == android.view.accessibility.AccessibilityWindowInfo.TYPE_INPUT_METHOD }

  private fun awaitKeyguardKeyboard(timeoutMs: Long): Boolean {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    while (SystemClock.uptimeMillis() < deadline) {
      if (keyguardKeyboardVisible()) return true
      SystemClock.sleep(80L)
    }
    return keyguardKeyboardVisible()
  }

  private fun nodeLabel(node: AccessibilityNodeInfo): String =
    listOfNotNull(node.text?.toString(), node.contentDescription?.toString())
      .joinToString(" ")
      .trim()
      .lowercase()

  private fun findKeyguardNode(predicate: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
    for (root in keyguardRoots()) {
      val queue = ArrayDeque<AccessibilityNodeInfo>()
      queue.add(root)
      while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        if (node.isVisibleToUser && predicate(node)) return node
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
      }
    }
    return null
  }

  private fun clickNode(node: AccessibilityNodeInfo): Boolean {
    if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
    val bounds = Rect()
    node.getBoundsInScreen(bounds)
    return bounds.width() > 0 && bounds.height() > 0 &&
      dispatchTap(bounds.exactCenterX(), bounds.exactCenterY())
  }

  private fun setKeyguardText(node: AccessibilityNodeInfo, text: String): Boolean {
    // Tapping the field raises the IME, which supplies the Enter/Done key used
    // by password keyguards (they have no separate submit button).
    if (!keyguardKeyboardVisible()) {
      clickNode(node)
      awaitKeyguardKeyboard(700L)
    }
    node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    val args = Bundle().apply {
      putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
    }
    return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
  }

  // ---------- Android key codes ----------

  private val enterLabels = listOf("enter", "return", "done", "go", "send", "search", "next")
  private val deleteLabels = listOf("delete", "backspace", "key_del", "key_backspace")
  private val spaceLabels = listOf("space", "key_space")
  private var shiftPressed = false
  private var capsLock = false

  fun pressKeyCode(code: Int): Boolean {
    return when (code) {
      KeyEvent.KEYCODE_HOME -> performGlobalAction(GLOBAL_ACTION_HOME)
      KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> performGlobalAction(GLOBAL_ACTION_BACK)
      KeyEvent.KEYCODE_APP_SWITCH -> performGlobalAction(GLOBAL_ACTION_RECENTS)
      KeyEvent.KEYCODE_NOTIFICATION -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
      KeyEvent.KEYCODE_SEARCH -> focusSearchField()
      KeyEvent.KEYCODE_VOLUME_UP -> adjustVolume(AudioManager.ADJUST_RAISE)
      KeyEvent.KEYCODE_VOLUME_DOWN -> adjustVolume(AudioManager.ADJUST_LOWER)
      KeyEvent.KEYCODE_VOLUME_MUTE -> adjustVolume(AudioManager.ADJUST_MUTE)
      KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> pressEnter()
      KeyEvent.KEYCODE_DEL -> tapImeKey(deleteLabels) || deleteText(forward = false)
      KeyEvent.KEYCODE_FORWARD_DEL -> deleteText(forward = true)
      KeyEvent.KEYCODE_TAB -> tapImeKey(listOf("tab", "key_tab")) || insertText("\t")
      KeyEvent.KEYCODE_SPACE -> tapImeKey(spaceLabels) || insertText(" ")
      KeyEvent.KEYCODE_DPAD_LEFT -> moveCursor(-1)
      KeyEvent.KEYCODE_DPAD_RIGHT -> moveCursor(1)
      KeyEvent.KEYCODE_MOVE_HOME -> moveCursorTo(0)
      KeyEvent.KEYCODE_MOVE_END -> moveCursorTo(Int.MAX_VALUE)
      KeyEvent.KEYCODE_SHIFT_LEFT, KeyEvent.KEYCODE_SHIFT_RIGHT -> {
        shiftPressed = !shiftPressed
        true
      }
      KeyEvent.KEYCODE_CAPS_LOCK -> {
        capsLock = !capsLock
        true
      }
      in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z -> {
        val letter = 'a' + (code - KeyEvent.KEYCODE_A)
        val upper = shiftPressed xor capsLock
        shiftPressed = false
        insertText(if (upper) letter.uppercaseChar().toString() else letter.toString())
      }
      in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> insertText((code - KeyEvent.KEYCODE_0).toString())
      KeyEvent.KEYCODE_COMMA -> insertText(",")
      KeyEvent.KEYCODE_PERIOD -> insertText(".")
      KeyEvent.KEYCODE_MINUS -> insertText("-")
      KeyEvent.KEYCODE_EQUALS -> insertText("=")
      KeyEvent.KEYCODE_LEFT_BRACKET -> insertText("[")
      KeyEvent.KEYCODE_RIGHT_BRACKET -> insertText("]")
      KeyEvent.KEYCODE_BACKSLASH -> insertText("\\")
      KeyEvent.KEYCODE_SEMICOLON -> insertText(";")
      KeyEvent.KEYCODE_APOSTROPHE -> insertText("'")
      KeyEvent.KEYCODE_SLASH -> insertText("/")
      KeyEvent.KEYCODE_AT -> insertText("@")
      KeyEvent.KEYCODE_PLUS -> insertText("+")
      KeyEvent.KEYCODE_GRAVE -> insertText("`")
      else -> false
    }
  }

  private fun pressEnter(): Boolean {
    val node = focusedEditable()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
      node?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) == true
    ) {
      return true
    }
    if (tapImeKey(enterLabels)) return true
    return node != null && insertText("\n")
  }

  private fun focusSearchField(): Boolean {
    val node = editableNodes().firstOrNull(::isSearchField) ?: return false
    node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    return node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
  }

  /** Taps a key on the soft keyboard (IME window) by its accessible label/id. */
  private fun tapImeKey(labels: List<String>): Boolean {
    val roots = windows
      .filter { it.type == android.view.accessibility.AccessibilityWindowInfo.TYPE_INPUT_METHOD }
      .mapNotNull { it.root }
    for (root in roots) {
      val queue = ArrayDeque<AccessibilityNodeInfo>()
      queue.add(root)
      while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        val label = listOfNotNull(
          node.contentDescription?.toString(),
          node.text?.toString(),
          node.viewIdResourceName
        ).joinToString(" ").lowercase()
        if (labels.any { label.contains(it) } && tapNode(node)) return true
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
      }
    }
    // Some keyboards draw the Enter key without an accessible label. The
    // Enter/action key is the bottom-right most clickable key.
    return tapImeEnterFallback(roots)
  }

  private fun tapNode(node: AccessibilityNodeInfo): Boolean {
    if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
    val bounds = Rect()
    node.getBoundsInScreen(bounds)
    return bounds.width() > 0 && bounds.height() > 0 &&
      dispatchTap(bounds.exactCenterX(), bounds.exactCenterY())
  }

  private fun tapImeEnterFallback(roots: List<AccessibilityNodeInfo>): Boolean {
    val metrics = resources.displayMetrics
    val maxKeyHeight = metrics.heightPixels / 3
    var best: AccessibilityNodeInfo? = null
    var bestBounds: Rect? = null
    var bestScore = Int.MIN_VALUE
    for (root in roots) {
      val queue = ArrayDeque<AccessibilityNodeInfo>()
      queue.add(root)
      while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        // Ignore the keyboard container/root; keys are small lower-screen nodes.
        if (bounds.width() > 0 && bounds.height() in 1..maxKeyHeight &&
          bounds.bottom > metrics.heightPixels / 2
        ) {
          val score = bounds.bottom + bounds.right
          if (score > bestScore) {
            best = node
            bestBounds = bounds
            bestScore = score
          }
        }
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
      }
    }
    val node = best ?: return false
    val bounds = bestBounds ?: return false
    if (node.isClickable && node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
    return dispatchTap(bounds.exactCenterX(), bounds.exactCenterY())
  }

  private fun focusedEditable(): AccessibilityNodeInfo? =
    editableNodes().firstOrNull { it.isFocused } ?: editableNodes().firstOrNull()

  private fun selectedRange(node: AccessibilityNodeInfo, length: Int): Pair<Int, Int> {
    val start = node.textSelectionStart
    val end = node.textSelectionEnd
    if (start < 0 || end < 0) return length to length
    return start.coerceIn(0, length) to end.coerceIn(0, length)
  }

  private fun insertText(value: String): Boolean {
    val node = focusedEditable() ?: return false
    val current = node.text?.toString().orEmpty()
    val (start, end) = selectedRange(node, current.length)
    val updated = current.substring(0, start) + value + current.substring(end)
    if (!applyText(node, updated)) return false
    val cursor = start + value.length
    moveSelection(node, cursor)
    return true
  }

  private fun deleteText(forward: Boolean): Boolean {
    val node = focusedEditable() ?: return false
    val current = node.text?.toString().orEmpty()
    val (start, end) = selectedRange(node, current.length)
    val from: Int
    val to: Int
    when {
      start != end -> { from = start; to = end }
      forward -> {
        if (end >= current.length) return false
        from = end; to = (end + 1).coerceAtMost(current.length)
      }
      else -> {
        if (start <= 0) return false
        from = start - 1; to = start
      }
    }
    val updated = current.removeRange(from, to)
    if (!applyText(node, updated)) return false
    moveSelection(node, from)
    return true
  }

  private fun moveCursor(delta: Int): Boolean {
    val node = focusedEditable() ?: return false
    val current = node.text?.toString().orEmpty()
    val (start, end) = selectedRange(node, current.length)
    val position = if (start != end) {
      if (delta < 0) start else end
    } else {
      start
    }
    return moveSelection(node, (position + delta).coerceIn(0, current.length))
  }

  private fun moveCursorTo(position: Int): Boolean {
    val node = focusedEditable() ?: return false
    val length = node.text?.toString()?.length ?: 0
    return moveSelection(node, position.coerceIn(0, length))
  }

  private fun moveSelection(node: AccessibilityNodeInfo, position: Int): Boolean {
    val args = Bundle().apply {
      putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, position)
      putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, position)
    }
    return node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args)
  }

  private fun adjustVolume(direction: Int): Boolean {
    val audio = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
    audio.adjustStreamVolume(
      AudioManager.STREAM_MUSIC,
      direction,
      AudioManager.FLAG_SHOW_UI
    )
    return true
  }

  fun globalAction(name: String): Boolean {
    val action = when (name.lowercase()) {
      "back" -> GLOBAL_ACTION_BACK
      "home" -> GLOBAL_ACTION_HOME
      "recents", "recent" -> GLOBAL_ACTION_RECENTS
      "notifications", "notification" -> GLOBAL_ACTION_NOTIFICATIONS
      "quicksettings", "quick" -> GLOBAL_ACTION_QUICK_SETTINGS
      "power_dialog" -> GLOBAL_ACTION_POWER_DIALOG
      "lock" -> if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
        GLOBAL_ACTION_LOCK_SCREEN
      } else {
        return false
      }
      else -> return false
    }
    return performGlobalAction(action)
  }

  /**
   * Samsung One UI three-step shutdown (no manual tap needed):
   *   900 ms  → click "Power off" in the power menu        (step 1)
   *   +700 ms → click "Power off" in the action picker     (step 2, retried up to 4×)
   *   +700 ms → click the final confirmation button        (step 3, retried up to 4×)
   */
  fun openPowerDialogAndShutdown(): Boolean {
    if (!performGlobalAction(GLOBAL_ACTION_POWER_DIALOG)) return false
    mainHandler.postDelayed({
      clickNodeMatching(STEP1_SHUTDOWN)
      // Step 2: action-picker dialog ("Power off" | "Restart")
      retryClick(STEP2_SHUTDOWN, attempts = 4, intervalMs = 700L) {
        // Step 3: final confirmation dialog
        retryClick(STEP3_CONFIRM, attempts = 4, intervalMs = 700L)
      }
    }, 900L)
    return true
  }

  /**
   * Samsung One UI three-step restart (no manual tap needed):
   *   900 ms  → click "Restart" in the power menu          (step 1)
   *   +700 ms → click "Restart" in the action picker       (step 2, retried up to 4×)
   *   +700 ms → click the final confirmation button        (step 3, retried up to 4×)
   */
  fun openPowerDialogAndRestart(): Boolean {
    if (!performGlobalAction(GLOBAL_ACTION_POWER_DIALOG)) return false
    mainHandler.postDelayed({
      clickNodeMatching(STEP1_RESTART)
      // Step 2: action-picker dialog ("Power off" | "Restart")
      retryClick(STEP2_RESTART, attempts = 4, intervalMs = 700L) {
        // Step 3: final confirmation dialog
        retryClick(STEP3_CONFIRM, attempts = 4, intervalMs = 700L)
      }
    }, 900L)
    return true
  }

  /**
   * Retries [clickNodeMatching] every [intervalMs] ms up to [attempts] times.
   * Stops as soon as a click lands, then fires [onSuccess] (if provided).
   * If all attempts are exhausted without a click, [onSuccess] still fires so
   * the next step runs regardless (handles ROMs that need no extra confirmation).
   */
  private fun retryClick(
    targets: List<String>,
    attempts: Int,
    intervalMs: Long,
    onSuccess: (() -> Unit)? = null
  ) {
    if (attempts <= 0) {
      onSuccess?.invoke()
      return
    }
    mainHandler.postDelayed({
      if (clickNodeMatching(targets)) {
        onSuccess?.invoke()
      } else {
        retryClick(targets, attempts - 1, intervalMs, onSuccess)
      }
    }, intervalMs)
  }

  /**
   * Walks every visible accessibility window and clicks the first node whose text or
   * content-description contains any of the given [targets] (case-insensitive).
   * Returns true if a node was clicked.
   */
  private fun clickNodeMatching(targets: List<String>): Boolean {
    val roots = buildList {
      rootInActiveWindow?.let(::add)
      windows.mapNotNullTo(this) { it.root }
    }
    for (root in roots) {
      val queue = ArrayDeque<AccessibilityNodeInfo>()
      queue.add(root)
      while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        val label = listOfNotNull(
          node.text?.toString(),
          node.contentDescription?.toString()
        ).joinToString(" ").lowercase()
        if (targets.any { label.contains(it) }) {
          if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
          val bounds = Rect()
          node.getBoundsInScreen(bounds)
          if (bounds.width() > 0 && bounds.height() > 0) {
            dispatchTap(bounds.exactCenterX(), bounds.exactCenterY())
            return true
          }
        }
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
      }
    }
    return false
  }

  private fun dispatch(path: Path, durationMs: Long): Boolean {
    val gesture = GestureDescription.Builder()
      .addStroke(GestureDescription.StrokeDescription(path, 0L, abs(durationMs)))
      .build()
    return dispatchGesture(gesture, null, null)
  }
}
