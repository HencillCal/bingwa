package com.bingwa.executor.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import com.bingwa.executor.api.DeviceApi

/**
 * Phase 49 — incoming SMS receiver.
 *
 * Two jobs, both gated by the shop's settings (cached from the last
 * device-status fetch, so they work while the app is closed):
 * 1. A message from a verified sender is synced to the M-PESA inbox.
 * 2. A customer text containing OFFERS gets the price-list auto-reply
 *    (max once per hour per sender).
 * Everything else is ignored. Network work runs on a background thread
 * via goAsync so the broadcast never blocks the phone.
 */
class SmsReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (messages.isEmpty()) return
        // Multipart SMS arrives as several PDUs from one sender — join them.
        val bySender = LinkedHashMap<String, StringBuilder>()
        var receivedAt = System.currentTimeMillis()
        for (message in messages) {
            val sender = message.originatingAddress?.trim().orEmpty()
            if (sender.isEmpty()) continue
            bySender.getOrPut(sender) { StringBuilder() }.append(message.messageBody.orEmpty())
            if (message.timestampMillis > 0) receivedAt = message.timestampMillis
        }
        if (bySender.isEmpty()) return
        val pending = goAsync()
        val appContext = context.applicationContext
        Thread {
            try {
                val api = DeviceApi(appContext)
                val settings = SmsInbox.settingsFor(appContext, api) ?: return@Thread
                for ((sender, bodyBuilder) in bySender) {
                    val body = bodyBuilder.toString()
                    SmsInbox.syncOne(appContext, api, settings, sender, body, receivedAt)
                    SmsInbox.maybeReplyOffers(appContext, api, settings, sender, body)
                }
            } catch (error: Exception) {
                // A failed sync/reply must never crash the phone's SMS path;
                // the missed-messages scan on next launch catches payments.
            } finally {
                pending.finish()
            }
        }.start()
    }
}
