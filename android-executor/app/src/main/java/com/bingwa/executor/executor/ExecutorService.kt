package com.bingwa.executor.executor

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import com.bingwa.executor.MainActivity
import com.bingwa.executor.R
import com.bingwa.executor.api.DeviceApi
import com.bingwa.executor.api.DeviceApiAuthException
import com.bingwa.executor.api.DeviceApiException
import com.bingwa.executor.api.SellerSettingsState
import com.bingwa.executor.app.ExecutorLog
import com.bingwa.executor.sim.SimLines
import com.bingwa.executor.sms.BulkSmsSender
import com.bingwa.executor.ussd.UssdAccessibilityService
import com.bingwa.executor.ussd.UssdController
import com.bingwa.executor.ussd.UssdResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class ExecutorService : Service() {

    private val scope = CoroutineScope(Dispatchers.IO)
    private var loopJob: Job? = null
    private lateinit var api: DeviceApi
    private lateinit var ussd: UssdController
    private lateinit var sms: BulkSmsSender
    private var wakeLock: PowerManager.WakeLock? = null
    // Phase 16 — the shop's Advanced Setup settings, refreshed from
    // GET /api/device/status every 20 polls (and never allowed to break
    // the loop: a failed refresh keeps the last good settings, and no
    // settings at all means the server defaults — 40s timeout, NORMAL
    // speed, no delay). The poll interval follows the speed mode.
    // Phase 18 — Remote Control: when the seller turns it off on the
    // website, the phone stops accepting remote settings changes — the
    // cached settings are kept and the server's copy is ignored, so the
    // phone keeps working on its own settings. Cloud Sync: when off, the
    // phone stops uploading permission reports (and contacts, in
    // MainActivity); the server also rejects them.
    private var cachedSettings: SellerSettingsState? = null
    private var pollsSinceSettingsRefresh = 0
    private var lastReportedPermissions: Map<String, Boolean?>? = null

    override fun onCreate() {
        super.onCreate()
        api = DeviceApi(this)
        ussd = UssdController(this)
        sms = BulkSmsSender(this, api, SimLines(this))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, buildNotification(getString(R.string.notification_text)))
        if (loopJob?.isActive != true) loopJob = scope.launch { runLoop() }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        loopJob?.cancel()
        wakeLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    private suspend fun runLoop() {
        while (true) {
            if (!api.isConfigured) {
                updateNotification("Set the server URL and pairing token in the app.")
                delay(pollIntervalMs())
                continue
            }
            if (!ussd.isAccessibilityEnabled()) {
                updateNotification("Accessibility service is off — enable it in Android Settings.")
                delay(pollIntervalMs())
                continue
            }
            // Phase 16 — refresh Advanced Setup settings on schedule and
            // report permission states when they change, without ever
            // blocking the USSD loop on either.
            maybeRefreshSettings()
            maybeReportPermissions()
            try {
                acquireWakeLock()
                val response = api.nextJob()
                // Phase 12: the server returns no job when the seller has
                // no active plan and no tokens. Say so plainly instead of
                // polling silently, and never dial in that state.
                if (response.job == null && response.blockedReason == "SUBSCRIPTION_REQUIRED") {
                    releaseWakeLock()
                    updateNotification("Subscription required — USSD is paused until you subscribe or buy tokens.")
                    delay(pollIntervalMs())
                    continue
                }
                // Phase 17: the seller paused automation from the website
                // Profile page. Say so plainly, never dial, and do not
                // send bulk SMS either — the server already returns no
                // batch while paused, so the idle path below stays empty.
                if (response.job == null && response.blockedReason == "AUTOMATION_PAUSED") {
                    releaseWakeLock()
                    updateNotification("Automation paused from the website — resume it on your Profile page.")
                    delay(pollIntervalMs())
                    continue
                }
                val job = response.job
                if (job == null) {
                    // No USSD job right now — use the idle poll to send any
                    // queued bulk SMS, then wait for the next poll.
                    sendBulkSmsBatch()
                    releaseWakeLock()
                    delay(pollIntervalMs())
                    continue
                }
                // Phase 49 — notify-on-processing off keeps the idle
                // notification text while a job dials.
                if (cachedSettings?.notifyOnProcessing != false) {
                    updateNotification(getString(R.string.executing_text, job.orderReference))
                }
                // Phase 16 — Advanced Setup: wait out the seller's delay
                // after payment, then dial with their USSD timeout instead
                // of the old hard-coded 45 seconds.
                val delayAfterPaymentMs = (cachedSettings?.delayAfterPaymentSeconds ?: 0).coerceIn(0, 300) * 1_000L
                if (delayAfterPaymentMs > 0) delay(delayAfterPaymentMs)
                // Phase 49 — retry delay: a retry job waits before
                // re-dialling so the network settles.
                if (job.retryNumber > 0) {
                    val retryDelayMs = (cachedSettings?.retryDelaySeconds ?: 0).coerceIn(0, 120) * 1_000L
                    if (retryDelayMs > 0) delay(retryDelayMs)
                }
                val timeoutMs = (cachedSettings?.ussdTimeoutSeconds ?: 40).coerceIn(10, 120) * 1_000L
                val result = ussd.execute(job, timeoutMillis = timeoutMs)
                val (status, receipt, message) = when (result) {
                    is UssdResult.Success -> Triple("DELIVERED", extractReceipt(result.message), result.message)
                    is UssdResult.Failure -> Triple("FAILED", null, result.message)
                    // Phase 29 — the network answered with a menu that
                    // waits for a reply, so the dialled steps do not match
                    // the menu as it stands today and nothing was bought.
                    // Report FAILED with the menu text (in the report's
                    // message field, which the server stores as the
                    // attempt's errorMessage) instead of UNKNOWN, and
                    // dismiss the session — the service already cancelled
                    // the dialog before returning this result.
                    is UssdResult.Menu -> Triple(
                        "FAILED",
                        null,
                        "USSD stopped at a menu that needs a reply — the dialled steps do not match the current menu.\n${result.message}",
                    )
                    is UssdResult.Unknown -> Triple("UNKNOWN", null, result.message)
                }
                api.report(job.attemptKey, status, message, receipt)
                updateNotification("Order ${job.orderReference}: $status")
                ExecutorLog.append(this, "Order ${job.orderReference}: $status")
                // Phase 49 — failure alerts + vibration, both opt-in and
                // gated by the phone-notifications switch.
                if (status != "DELIVERED" && cachedSettings?.notifyOnFailed == true &&
                    cachedSettings?.pushNotifications != false
                ) {
                    alertNotification(
                        "Order ${job.orderReference} needs attention",
                        if (status == "FAILED") "Delivery failed — open Bingwa to see why."
                        else "The result could not be confirmed — check the order before re-sending.",
                    )
                }
                if (cachedSettings?.hapticFeedback == true) vibrate()
                // A delivered/failed job does not block bulk SMS: send one
                // queued batch (20 recipients) before the next poll.
                sendBulkSmsBatch()
            } catch (error: CancellationException) {
                throw error
            } catch (error: DeviceApiAuthException) {
                updateNotification("Pairing token rejected — generate a new one and save it in the app.")
                releaseWakeLock()
                delay(POLL_AUTH_MS)
            } catch (error: DeviceApiException) {
                updateNotification(error.message ?: "Server error.")
                releaseWakeLock()
                delay(POLL_ERROR_MS)
            } catch (error: Exception) {
                updateNotification("Error: ${error.message ?: "unknown"}")
                releaseWakeLock()
                delay(POLL_ERROR_MS)
            }
        }
    }

    private fun extractReceipt(message: String): String? =
        Regex("\\b[A-Z0-9]{8,12}\\b").find(message)?.value

    // ------------------------------------------------- Phase 16: settings + permissions
    //
    // Speed mode is the poll interval: SLOW 30s, NORMAL 15s (the previous
    // hard-coded interval), FAST 8s, ULTRA 5s. Unknown values fall back to
    // NORMAL so a bad stored value can never stall the executor.

    private fun pollIntervalMs(): Long = when (cachedSettings?.speedMode) {
        "SLOW" -> 30_000L
        "FAST" -> 8_000L
        "ULTRA" -> 5_000L
        else -> POLL_IDLE_MS
    }

    private fun maybeRefreshSettings() {
        pollsSinceSettingsRefresh += 1
        if (cachedSettings != null && pollsSinceSettingsRefresh < SETTINGS_REFRESH_EVERY_POLLS) return
        pollsSinceSettingsRefresh = 0
        // Phase 23 — a change made on the phone itself wins over the
        // server copy (Remote Control off must not block the seller's
        // own phone from applying its own change).
        settingsOverride?.let {
            cachedSettings = it
            settingsOverride = null
            applyUssdSettings(it)
            return
        }
        runCatching { api.status() }.onSuccess { status ->
            // Phase 18 — Remote Control off means the website cannot
            // reconfigure this phone: keep the last settings the phone
            // accepted (or the built-in defaults when there are none)
            // and ignore the server's copy.
            val fresh = status.settings ?: return@onSuccess
            if (!fresh.remoteControl && cachedSettings != null) return@onSuccess
            cachedSettings = fresh
            applyUssdSettings(fresh)
        }
    }

    /** Phase 49 — push USSD dialog settings into the accessibility service and prune the local log. */
    private fun applyUssdSettings(settings: SellerSettingsState) {
        UssdAccessibilityService.autoCloseDialogs = settings.autoCloseDialogs
        UssdAccessibilityService.keyInputDelayMs = settings.keyInputDelayMs
        ExecutorLog.prune(this, settings.autoDeleteDays)
    }

    private fun alertNotification(title: String, text: String) {
        val channelId = "executor-alerts"
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(channelId, "Bingwa alerts", NotificationManager.IMPORTANCE_DEFAULT)
        )
        val openApp = PendingIntent.getActivity(
            this, 1, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = Notification.Builder(this, channelId)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentIntent(openApp)
            .setAutoCancel(true)
            .build()
        manager.notify(ALERT_NOTIFICATION_ID, notification)
    }

    private fun vibrate() {
        runCatching {
            val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? android.os.Vibrator ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(android.os.VibrationEffect.createOneShot(200, android.os.VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(200)
            }
        }
    }

    private fun collectPermissions(): Map<String, Boolean?> {
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return mapOf(
            "accessibility" to ussd.isAccessibilityEnabled(),
            "callPhone" to (checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED),
            "sendSms" to (checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED),
            "readPhoneState" to (checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED),
            "readPhoneNumbers" to (
                Build.VERSION.SDK_INT < Build.VERSION_CODES.R ||
                    checkSelfPermission(Manifest.permission.READ_PHONE_NUMBERS) == PackageManager.PERMISSION_GRANTED
                ),
            "readContacts" to (checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED),
            "readSms" to (checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED),
            "receiveSms" to (checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED),
            "batteryUnrestricted" to powerManager.isIgnoringBatteryOptimizations(packageName),
            "notifications" to notificationManager.areNotificationsEnabled(),
        )
    }

    /** Reports permission states only when something changed since the last report. Phase 18 — Cloud Sync off means no upload at all. */
    private fun maybeReportPermissions() {
        if (cachedSettings?.cloudSync == false) return
        val current = runCatching { collectPermissions() }.getOrNull() ?: return
        if (current == lastReportedPermissions) return
        runCatching { api.reportPermissions(current) }.onSuccess { lastReportedPermissions = current }
    }

    /**
     * Phase 14 — Bulk SMS. Fetch one queued batch (at most 20 recipients)
     * and send it from this phone. Never throws and never blocks the USSD
     * loop: every failure is swallowed here (per-recipient failures are
     * reported to the server by BulkSmsSender), and bulk SMS is not gated
     * on a subscription — only USSD execution is.
     */
    private suspend fun sendBulkSmsBatch() {
        val batch = try {
            api.nextBulkSms()
        } catch (error: Exception) {
            return
        }
        val campaign = batch.campaign ?: return
        if (batch.recipients.isEmpty()) return
        updateNotification("Bulk SMS #${campaign.id}: sending ${batch.recipients.size} messages…")
        runCatching { sms.sendBatch(batch) }
        updateNotification("Bulk SMS #${campaign.id}: batch sent — see the website for results.")
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bingwa:executor").apply {
            acquire(10 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    private fun buildNotification(text: String): Notification {
        val channelId = "executor"
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(channelId, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW)
        )
        val openApp = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return Notification.Builder(this, channelId)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentIntent(openApp)
            .setOngoing(true)
            .build()
    }

    private fun updateNotification(text: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, buildNotification(text))
    }

    companion object {
        private const val NOTIFICATION_ID = 1001
        private const val ALERT_NOTIFICATION_ID = 1002
        private const val POLL_IDLE_MS = 15_000L
        private const val POLL_ERROR_MS = 30_000L
        private const val POLL_AUTH_MS = 60_000L
        private const val SETTINGS_REFRESH_EVERY_POLLS = 20

        /**
         * Phase 23 — a settings change made on the phone itself. The
         * service normally takes settings from the server, and ignores
         * the server's copy while Remote Control is off — but a change
         * the seller made on this phone is not remote control, so
         * MainActivity hands it over directly and the service applies
         * it on the next refresh. One-shot: the server copy already
         * holds the same values, so later refreshes converge.
         */
        @Volatile
        var settingsOverride: SellerSettingsState? = null

        fun start(context: Context) {
            val intent = Intent(context, ExecutorService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, ExecutorService::class.java))
        }
    }
}
