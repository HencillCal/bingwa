package com.bingwa.executor.ussd

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicReference

/**
 * Reads the system USSD dialog and completes the pending execution.
 * Only one USSD session runs at a time; [UssdController] sets [pendingExecution].
 *
 * Phase 29 — two defects fixed here, both seen live on 2026-12-11
 * (order MB-3A638D4A6A7443748786, 250MB 24Hrs):
 *
 * 1. The service completed on the FIRST dialog that looked like USSD —
 *    including the phone's interim "USSD code running…" progress dialog.
 *    The run then reported UNKNOWN with that interim text, closed the
 *    in-flight session, and never saw the real final screen ("Invalid
 *    choice. Try again…"), which stayed open on the phone. Interim
 *    dialogs are now recorded in the transcript but never complete the
 *    run; only a terminal dialog does.
 * 2. Dismissing a dialog clicked the positive button first — SEND on an
 *    input dialog, which submits a (possibly empty) reply instead of
 *    ending the session. Input dialogs are now dismissed with CANCEL;
 *    message dialogs with OK; anything else with BACK.
 */
class UssdAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        val pending = pendingExecution.get() ?: return
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            event.eventType != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
        ) return
        val dialog = findUssdDialog() ?: return
        val dialogText = dialog.text
        if (dialogText.isBlank()) return
        pending.record(dialogText)
        if (isInterimDialog(dialogText)) {
            // The network is still working through the chained code (the
            // phone shows "USSD code running…" while it runs). Wait for
            // the real final screen instead of reporting this as UNKNOWN.
            return
        }
        if (!pending.seenTerminalTexts.add(dialogText)) return
        pending.complete(UssdResponseClassifier.classify(dialogText, dialog.hasInputField))
        // Phase 49 — auto-close + key input delay settings. With
        // auto-close off the finished dialog stays for the seller to
        // dismiss; the delay lets the dialog settle before closing.
        if (autoCloseDialogs) {
            val root = dialog.root
            val delayMs = keyInputDelayMs.coerceIn(0, 5000).toLong()
            if (delayMs > 0) {
                android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(
                    { runCatching { closeDialog(root) } },
                    delayMs,
                )
            } else {
                closeDialog(root)
            }
        }
    }

    /** One USSD dialog found among the windows, with its text and shape. */
    private data class UssdDialog(val root: AccessibilityNodeInfo, val text: String, val hasInputField: Boolean)

    /**
     * The USSD dialog is not always the active window: with the keyboard
     * open, the active window can be the input method instead. Scan the
     * active window first, then every window, and take the first node
     * tree that looks like a USSD dialog.
     */
    private fun findUssdDialog(): UssdDialog? {
        rootInActiveWindow?.let { root ->
            toUssdDialog(root)?.let { return it }
        }
        windows?.forEach { window ->
            if (window.type != AccessibilityWindowInfo.TYPE_APPLICATION) return@forEach
            window.root?.let { root ->
                toUssdDialog(root)?.let { return it }
            }
        }
        return null
    }

    private fun toUssdDialog(root: AccessibilityNodeInfo): UssdDialog? {
        val dialogText = collectDialogText(root)
        if (dialogText.isBlank()) return null
        if (!looksLikeUssdDialog(root, dialogText)) return null
        return UssdDialog(root, dialogText, hasInputField(root))
    }

    private fun collectDialogText(root: AccessibilityNodeInfo): String {
        val parts = mutableListOf<String>()
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.text != null) parts.add(node.text.toString())
            for (i in 0 until node.childCount) walk(node.getChild(i))
        }
        walk(root)
        return parts.joinToString("\n").trim()
    }

    private fun looksLikeUssdDialog(root: AccessibilityNodeInfo, text: String): Boolean {
        val hasMessageNode = findNodes(root, "android:id/message").isNotEmpty()
        val hasButton = findNodes(root, "android:id/button1").isNotEmpty() ||
            findNodes(root, "android:id/button2").isNotEmpty() ||
            findNodes(root, "android:id/button3").isNotEmpty()
        val looksUssd = text.contains(Regex("^\\*+\\d|ussd|m-pesa|safaricom", RegexOption.IGNORE_CASE))
        return hasMessageNode && (hasButton || looksUssd)
    }

    /** True when the dialog waits for the seller to type a reply. */
    private fun hasInputField(root: AccessibilityNodeInfo): Boolean {
        var found = false
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null || found) return
            if (node.isEditable || node.className == "android.widget.EditText") found = true
            for (i in 0 until node.childCount) walk(node.getChild(i))
        }
        walk(root)
        return found
    }

    /**
     * Progress text the phone shows while a chained USSD code is still
     * running. None of these is a result: completing on one hides the
     * real final screen that follows it.
     */
    private fun isInterimDialog(text: String): Boolean {
        val lower = text.lowercase()
        return INTERIM_MARKERS.any { lower.contains(it) }
    }

    private fun findNodes(root: AccessibilityNodeInfo, viewId: String): List<AccessibilityNodeInfo> {
        val found = mutableListOf<AccessibilityNodeInfo>()
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.viewIdResourceName == viewId) found.add(node)
            for (i in 0 until node.childCount) walk(node.getChild(i))
        }
        walk(root)
        return found
    }

    /**
     * Dismisses a finished USSD dialog. An input dialog is ended with
     * CANCEL (button2, the negative button) — clicking SEND (button1)
     * would submit a reply instead of closing the session. A plain
     * message dialog is dismissed with OK (button1).
     */
    private fun closeDialog(root: AccessibilityNodeInfo) {
        val cancel = findNodes(root, "android:id/button2").firstOrNull()
        val ok = findNodes(root, "android:id/button1").firstOrNull()
            ?: findNodes(root, "android:id/button3").firstOrNull()
        if (hasInputField(root)) {
            if (cancel != null && cancel.isClickable) {
                cancel.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                return
            }
            performGlobalAction(GLOBAL_ACTION_BACK)
            return
        }
        if (ok != null && ok.isClickable) {
            ok.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        } else {
            performGlobalAction(GLOBAL_ACTION_BACK)
        }
    }

    override fun onInterrupt() {
        pendingExecution.get()?.complete(UssdResult.Unknown("Accessibility service interrupted."))
    }

    class PendingExecution(
        val budgetMillis: Long,
        /** Terminal dialog texts already completed on, so a re-sent event cannot re-complete the run. */
        val seenTerminalTexts: MutableSet<String> = mutableSetOf(),
    ) {
        val startedAt: Long = android.os.SystemClock.elapsedRealtime()
        /** Every distinct dialog screen seen, in order — the transcript the seller reads in the USSD console. */
        val transcript: MutableList<String> = mutableListOf()
        /** The last dialog text seen (interim or terminal); the timeout report carries it so the failing screen is never lost. */
        var lastDialogText: String? = null
            private set
        /** True when the run ended on the timeout instead of a terminal dialog. */
        var timedOut: Boolean = false
            private set
        private val deferred = CompletableDeferred<UssdResult>()
        fun record(dialogText: String) {
            lastDialogText = dialogText
            if (!transcript.contains(dialogText)) transcript.add(dialogText)
        }
        fun complete(result: UssdResult) {
            if (!deferred.isCompleted) {
                lastTranscript = transcript.toList()
                deferred.complete(result)
            }
        }
        suspend fun await(timeoutMillis: Long): UssdResult {
            val result = withTimeoutOrNull(timeoutMillis) { deferred.await() }
            if (result != null) return result
            timedOut = true
            lastTranscript = transcript.toList()
            val last = lastDialogText
            return if (last.isNullOrBlank()) {
                UssdResult.Unknown("No USSD dialog appeared within ${timeoutMillis / 1000}s.")
            } else {
                UssdResult.Unknown("No final USSD result appeared within ${timeoutMillis / 1000}s. Last screen seen:\n$last")
            }
        }
    }

    companion object {
        val pendingExecution = AtomicReference<PendingExecution?>()

        /** Phase 49 — set from the shop's settings by ExecutorService/MainActivity. */
        @Volatile
        var autoCloseDialogs: Boolean = true

        @Volatile
        var keyInputDelayMs: Int = 0

        /** Screens seen during the most recent USSD run, in order — read by the USSD console. */
        @Volatile
        var lastTranscript: List<String> = emptyList()
            private set

        @Volatile
        private var instance: UssdAccessibilityService? = null

        /**
         * Ends any USSD dialog still open on the phone — used after a
         * timed-out run, so a failed session never leaves its dialog
         * (and keyboard) sitting open for the seller to find later.
         */
        fun dismissOpenDialog() {
            val service = instance ?: return
            val dialog = service.findUssdDialog()
            if (dialog != null) {
                service.closeDialog(dialog.root)
            } else {
                service.performGlobalAction(GLOBAL_ACTION_BACK)
            }
        }

        fun ensureEnabled(): Boolean {
            // The controller checks Settings.Secure ENABLED_ACCESSIBILITY_SERVICES separately;
            // this flag only confirms an execution slot is free. A slot older than its own
            // budget belongs to a run that died without cleaning up, so it is reclaimed.
            val current = pendingExecution.get() ?: return true
            if (android.os.SystemClock.elapsedRealtime() - current.startedAt <= current.budgetMillis) return false
            pendingExecution.compareAndSet(current, null)
            return true
        }

        private val INTERIM_MARKERS = listOf(
            "ussd code running",
            "please wait",
            "sending",
            "connecting",
            "loading",
            "dialling",
            "dialing",
            "processing your request",
            "request is being processed",
            "request received",
        )
    }
}
