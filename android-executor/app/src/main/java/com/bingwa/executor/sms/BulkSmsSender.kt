package com.bingwa.executor.sms

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.telephony.SmsManager
import com.bingwa.executor.api.BulkSmsBatch
import com.bingwa.executor.api.DeviceApi
import com.bingwa.executor.sim.SimLines
import kotlinx.coroutines.delay

/**
 * Phase 14 — Bulk SMS (Bingwa Auto APK port).
 *
 * Sends one queued campaign batch from this phone via Android SmsManager.
 * The server (GET /api/device/next-bulk-sms) hands out at most 20
 * recipients at a time; each outcome is reported back (POST
 * /api/device/bulk-sms-report) so the web progress view stays accurate
 * and a retried report is ignored server-side.
 *
 * Honest reporting: "SENT" means SmsManager accepted the message for the
 * carrier, not that the customer received it — delivery receipts are not
 * collected. A 1 second pause between sends avoids carrier throttling.
 * SMS is charged by the carrier; no USSD token is debited and no
 * subscription is required to send.
 */
class BulkSmsSender(
    private val context: Context,
    private val api: DeviceApi,
    private val lines: SimLines,
) {

    fun hasSmsPermission(): Boolean =
        context.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    /** Resolve the campaign's SIM choice to an Android subscription id, or null for the default line. */
    fun subscriptionIdFor(simSlot: String): Int? = when (simSlot) {
        "SIM1" -> lines.subscriptionIdForSlot(0)
        "SIM2" -> lines.subscriptionIdForSlot(1)
        else -> lines.selectedSubscriptionId.takeIf { it >= 0 }
    }

    /** Send one batch, reporting every recipient. Never throws: failures are reported per recipient. */
    suspend fun sendBatch(batch: BulkSmsBatch) {
        val campaign = batch.campaign ?: return
        if (!hasSmsPermission()) {
            for (recipient in batch.recipients) {
                runCatching { api.reportBulkSms(campaign.id, recipient.phone, "FAILED", "SEND_SMS permission not granted on this phone.") }
            }
            return
        }
        val subscriptionId = subscriptionIdFor(campaign.simSlot)
        if ((campaign.simSlot == "SIM1" || campaign.simSlot == "SIM2") && subscriptionId == null) {
            val slot = if (campaign.simSlot == "SIM1") "SIM 1" else "SIM 2"
            for (recipient in batch.recipients) {
                runCatching { api.reportBulkSms(campaign.id, recipient.phone, "FAILED", "No SIM in $slot on this phone.") }
            }
            return
        }
        val manager = if (subscriptionId != null) SmsManager.getSmsManagerForSubscriptionId(subscriptionId) else SmsManager.getDefault()
        for ((index, recipient) in batch.recipients.withIndex()) {
            if (index > 0) delay(SEND_DELAY_MS)
            val outcome = runCatching {
                val parts = manager.divideMessage(campaign.message)
                if (parts.size <= 1) {
                    manager.sendTextMessage(recipient.phone, null, campaign.message, null, null)
                } else {
                    manager.sendMultipartTextMessage(recipient.phone, null, parts, null, null)
                }
            }
            if (outcome.isFailure) {
                val error = outcome.exceptionOrNull()
                runCatching { api.reportBulkSms(campaign.id, recipient.phone, "FAILED", (error?.message ?: "Send failed.").take(255)) }
                continue
            }
            runCatching { api.reportBulkSms(campaign.id, recipient.phone, "SENT", null) }
        }
    }

    companion object {
        private const val SEND_DELAY_MS = 1_000L
    }
}
