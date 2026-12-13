package com.bingwa.executor.app

import android.content.Context
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Phase 49 — the executor's local log file. Job outcomes, inbox syncs
 * and OFFERS replies are appended with timestamps so the seller can
 * share the log for support (App settings → Share logs) or clear it.
 * Shared text is redacted: phone numbers are masked and anything that
 * looks like a pairing token is removed. Retention follows the shop's
 * auto-delete setting (0 = keep).
 */
object ExecutorLog {

    private const val FILE_NAME = "executor.log"
    private const val MAX_BYTES = 512 * 1024

    fun append(context: Context, message: String) {
        runCatching {
            val file = File(context.filesDir, FILE_NAME)
            val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
            file.appendText("$stamp  ${message.replace("\n", " ")}\n")
            if (file.length() > MAX_BYTES) {
                val lines = file.readLines()
                file.writeText(lines.takeLast(500).joinToString("\n") + "\n")
            }
        }
    }

    /** Drop log lines older than [autoDeleteDays]; 0 keeps everything. */
    fun prune(context: Context, autoDeleteDays: Int) {
        if (autoDeleteDays <= 0) return
        runCatching {
            val file = File(context.filesDir, FILE_NAME)
            if (!file.exists()) return
            val cutoff = System.currentTimeMillis() - autoDeleteDays * 86_400_000L
            val format = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
            val kept = file.readLines().filter { line ->
                val parsed = runCatching { format.parse(line.take(19))?.time }.getOrNull()
                parsed == null || parsed >= cutoff
            }
            file.writeText(if (kept.isEmpty()) "" else kept.joinToString("\n") + "\n")
        }
    }

    fun clear(context: Context) {
        runCatching { File(context.filesDir, FILE_NAME).delete() }
    }

    /** Log text safe to share: phone numbers masked, token-like strings removed. */
    fun redactedText(context: Context): String {
        val raw = runCatching { File(context.filesDir, FILE_NAME).readText() }.getOrDefault("")
        if (raw.isBlank()) return "Bingwa executor log is empty."
        return raw
            .replace(Regex("\\+?254[17]\\d{8}"), "+2547•••••••")
            .replace(Regex("\\b0[17]\\d{8}\\b"), "07•••••••")
            .replace(Regex("(?i)bearer\\s+\\S+"), "Bearer [removed]")
            .replace(Regex("\\bbwd_[A-Za-z0-9_-]+"), "[pairing token removed]")
    }
}
