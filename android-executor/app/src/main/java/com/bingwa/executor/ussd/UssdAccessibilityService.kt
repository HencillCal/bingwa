package com.bingwa.executor.ussd

import android.accessibilityservice.AccessibilityService
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicReference

/**
 * Reads the system USSD dialog and completes the pending execution.
 * Only one USSD session runs at a time; [UssdController] sets [pendingExecution].
 */
class UssdAccessibilityService : AccessibilityService() {

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        val pending = pendingExecution.get() ?: return
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            event.eventType != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
        ) return
        val root = rootInActiveWindow ?: return
        val dialogText = collectDialogText(root)
        if (dialogText.isBlank()) return
        if (!pending.seenTexts.add(dialogText)) return
        if (looksLikeUssdDialog(root, dialogText)) {
            pending.complete(UssdResponseClassifier.classify(dialogText))
            closeDialog(root)
        }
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
            findNodes(root, "android:id/button3").isNotEmpty()
        val looksUssd = text.contains(Regex("^\\*+\\d|ussd|m-pesa|safaricom", RegexOption.IGNORE_CASE))
        return hasMessageNode && (hasButton || looksUssd)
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

    private fun closeDialog(root: AccessibilityNodeInfo) {
        val ok = findNodes(root, "android:id/button1").firstOrNull()
            ?: findNodes(root, "android:id/button3").firstOrNull()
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
        val seenTexts: MutableSet<String> = mutableSetOf(),
    ) {
        val startedAt: Long = android.os.SystemClock.elapsedRealtime()
        private val deferred = CompletableDeferred<UssdResult>()
        fun complete(result: UssdResult) {
            if (!deferred.isCompleted) deferred.complete(result)
        }
        suspend fun await(timeoutMillis: Long): UssdResult =
            withTimeoutOrNull(timeoutMillis) { deferred.await() }
                ?: UssdResult.Unknown("No USSD dialog appeared within ${timeoutMillis / 1000}s.")
    }

    companion object {
        val pendingExecution = AtomicReference<PendingExecution?>()

        fun ensureEnabled(): Boolean {
            // The controller checks Settings.Secure ENABLED_ACCESSIBILITY_SERVICES separately;
            // this flag only confirms an execution slot is free. A slot older than its own
            // budget belongs to a run that died without cleaning up, so it is reclaimed.
            val current = pendingExecution.get() ?: return true
            if (android.os.SystemClock.elapsedRealtime() - current.startedAt <= current.budgetMillis) return false
            pendingExecution.compareAndSet(current, null)
            return true
        }
    }
}
