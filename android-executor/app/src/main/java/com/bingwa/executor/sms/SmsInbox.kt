package com.bingwa.executor.sms

import android.Manifest
import android.content.ContentProviderOperation
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract
import android.provider.Telephony
import com.bingwa.executor.api.DeviceApi
import com.bingwa.executor.api.InboxSms
import com.bingwa.executor.api.SellerSettingsState
import com.bingwa.executor.app.ExecutorLog
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Phase 49 — M-PESA inbox + OFFERS auto-reply helpers.
 *
 * Verified Senders: only SMS whose sender matches the shop's sender
 * filter is synced (the server checks again). OFFERS: an incoming SMS
 * containing the word OFFERS gets one price-list reply per sender per
 * hour, using the last reply text fetched from the server (cached in
 * DeviceApi) so it works while briefly offline.
 */
object SmsInbox {

    fun normalizeSender(raw: String): String =
        raw.uppercase().replace(Regex("[^A-Z0-9]"), "")

    fun senderIsVerified(sender: String, senderFilter: String): Boolean {
        val wanted = normalizeSender(sender)
        if (wanted.isEmpty()) return false
        return senderFilter.split(",")
            .map { normalizeSender(it) }
            .filter { it.isNotEmpty() }
            .contains(wanted)
    }

    fun isOffersKeyword(body: String): Boolean =
        Regex("\\boffers\\b", RegexOption.IGNORE_CASE).containsMatchIn(body)

    fun isoUtc(millis: Long): String {
        val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        format.timeZone = TimeZone.getTimeZone("UTC")
        return format.format(Date(millis))
    }

    /** Payer phone inside a payment SMS, canonical +254…, or null. */
    fun phoneInBody(body: String): String? {
        val match = Regex("(?:\\+?254|0)([17]\\d{8})\\b").find(body) ?: return null
        return "+254${match.groupValues[1]}"
    }

    /**
     * Settings for SMS handling: the cached copy first (works offline /
     * app closed), refreshed from the server when there is none.
     */
    fun settingsFor(context: Context, api: DeviceApi): SellerSettingsState? {
        api.cachedSettings()?.let { return it }
        if (!api.isConfigured) return null
        return runCatching { api.status().settings }.getOrNull()
    }

    /** Sync one verified-sender message. Returns true when handed to the server. */
    fun syncOne(context: Context, api: DeviceApi, settings: SellerSettingsState, sender: String, body: String, receivedAtMillis: Long): Boolean {
        if (!settings.mpesaInboxSync || !settings.cloudSync) return false
        if (!senderIsVerified(sender, settings.senderFilter)) return false
        if (!api.isConfigured) return false
        val outcome = runCatching {
            api.syncMpesaInbox(listOf(InboxSms(sender, body, isoUtc(receivedAtMillis))))
        }
        outcome.onSuccess {
            ExecutorLog.append(context, "M-PESA inbox sync from $sender: inserted=${it.inserted} duplicates=${it.duplicates}")
            maybeWriteClientContact(context, settings, body)
        }.onFailure {
            ExecutorLog.append(context, "M-PESA inbox sync failed: ${it.message}")
        }
        return outcome.isSuccess
    }

    /**
     * Missed-messages scan (app launch): read the SMS inbox for the last
     * 7 days and sync verified-sender messages the live receiver missed.
     * The server dedupes, so re-scanning is safe. Needs READ_SMS.
     */
    fun scanMissed(context: Context, api: DeviceApi, settings: SellerSettingsState): Int {
        if (!settings.mpesaInboxSync || !settings.cloudSync || !api.isConfigured) return 0
        if (context.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) return 0
        val since = System.currentTimeMillis() - 7 * 86_400_000L
        val messages = mutableListOf<InboxSms>()
        val cursor = runCatching {
            context.contentResolver.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
                "${Telephony.Sms.DATE} >= ?",
                arrayOf(since.toString()),
                "${Telephony.Sms.DATE} DESC",
            )
        }.getOrNull() ?: return 0
        cursor.use {
            val addressIndex = it.getColumnIndex(Telephony.Sms.ADDRESS)
            val bodyIndex = it.getColumnIndex(Telephony.Sms.BODY)
            val dateIndex = it.getColumnIndex(Telephony.Sms.DATE)
            while (it.moveToNext() && messages.size < 200) {
                val sender = if (addressIndex >= 0) it.getString(addressIndex).orEmpty() else continue
                val body = if (bodyIndex >= 0) it.getString(bodyIndex).orEmpty() else continue
                val date = if (dateIndex >= 0) it.getLong(dateIndex) else continue
                if (sender.isBlank() || body.isBlank()) continue
                if (!senderIsVerified(sender, settings.senderFilter)) continue
                messages.add(InboxSms(sender, body, isoUtc(date)))
            }
        }
        if (messages.isEmpty()) return 0
        val outcome = runCatching { api.syncMpesaInbox(messages) }
        outcome.onSuccess {
            ExecutorLog.append(context, "Missed-messages scan: sent=${messages.size} inserted=${it.inserted} duplicates=${it.duplicates}")
        }.onFailure {
            ExecutorLog.append(context, "Missed-messages scan failed: ${it.message}")
        }
        return if (outcome.isSuccess) messages.size else 0
    }

    /**
     * OFFERS auto-reply: at most one reply per sender per hour. The reply
     * text is the last one fetched from the server (published plans +
     * how to pay); when there is no cached copy we fetch status once.
     * Needs SEND_SMS. Returns true when a reply was handed to the carrier.
     */
    fun maybeReplyOffers(context: Context, api: DeviceApi, settings: SellerSettingsState, sender: String, body: String): Boolean {
        if (!settings.offersAutoReply) return false
        if (!isOffersKeyword(body)) return false
        // Never reply to a verified payment sender — OFFERS comes from customers.
        if (senderIsVerified(sender, settings.senderFilter)) return false
        if (context.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) return false
        val prefs = context.getSharedPreferences("bingwa_executor", Context.MODE_PRIVATE)
        val key = "offers_reply_${normalizeSender(sender)}"
        val last = prefs.getLong(key, 0L)
        val now = System.currentTimeMillis()
        if (now - last < 60 * 60 * 1000L) return false
        var text = api.cachedOffersReply()
        if (text == null && api.isConfigured) {
            text = runCatching { api.status().offersReplyText }.getOrNull()
        }
        if (text.isNullOrBlank()) {
            ExecutorLog.append(context, "OFFERS text received but no price list is cached yet — no reply sent.")
            return false
        }
        val outcome = runCatching {
            val manager = android.telephony.SmsManager.getDefault()
            val parts = manager.divideMessage(text)
            if (parts.size <= 1) {
                manager.sendTextMessage(sender, null, text, null, null)
            } else {
                manager.sendMultipartTextMessage(sender, null, parts, null, null)
            }
        }
        if (outcome.isSuccess) {
            prefs.edit().putLong(key, now).apply()
            ExecutorLog.append(context, "OFFERS reply sent to a customer.")
        } else {
            ExecutorLog.append(context, "OFFERS reply failed: ${outcome.exceptionOrNull()?.message}")
        }
        return outcome.isSuccess
    }

    /**
     * Save clients to phone contacts: when the seller turned it on and
     * granted WRITE_CONTACTS, the payer number in a synced payment SMS
     * is written as a contact (once). Without the permission nothing is
     * written — the setting simply does nothing until granted.
     */
    fun maybeWriteClientContact(context: Context, settings: SellerSettingsState, body: String) {
        if (!settings.clientToContactsSync) return
        if (context.checkSelfPermission(Manifest.permission.WRITE_CONTACTS) != PackageManager.PERMISSION_GRANTED) return
        val phone = phoneInBody(body) ?: return
        runCatching {
            val lookupUri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(phone),
            )
            val existing = context.contentResolver.query(
                lookupUri,
                arrayOf(ContactsContract.PhoneLookup._ID),
                null, null, null,
            )
            val alreadyThere = existing?.use { it.moveToFirst() } ?: false
            if (alreadyThere) return
            val operations = arrayListOf(
                ContentProviderOperation.newInsert(ContactsContract.RawContacts.CONTENT_URI)
                    .withValue(ContactsContract.RawContacts.ACCOUNT_TYPE, null)
                    .withValue(ContactsContract.RawContacts.ACCOUNT_NAME, null)
                    .build(),
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(
                        ContactsContract.Data.MIMETYPE,
                        ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE,
                    )
                    .withValue(
                        ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME,
                        "Bingwa customer $phone",
                    )
                    .build(),
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(
                        ContactsContract.Data.MIMETYPE,
                        ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE,
                    )
                    .withValue(ContactsContract.CommonDataKinds.Phone.NUMBER, phone)
                    .withValue(
                        ContactsContract.CommonDataKinds.Phone.TYPE,
                        ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE,
                    )
                    .build(),
            )
            context.contentResolver.applyBatch(ContactsContract.AUTHORITY, operations)
            ExecutorLog.append(context, "Saved a client number to phone contacts.")
        }
    }
}
