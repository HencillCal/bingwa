package com.bingwa.executor.api

import android.content.Context
import com.bingwa.executor.BuildConfig
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class DeviceApi(private val context: Context) {

    private val prefs = context.getSharedPreferences("bingwa_executor", Context.MODE_PRIVATE)
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    private val platformUrl = BuildConfig.PLATFORM_URL.trim().trimEnd('/')

    /**
     * Phase 46 — the platform address can only ever be one of Bingwa's
     * own HTTPS hosts. A changed address used to send the pairing token
     * to whatever server was typed in; now anything else is refused and
     * the compiled-in address wins.
     */
    var baseUrl: String
        get() {
            val stored = (prefs.getString(KEY_BASE_URL, "") ?: "").trim().trimEnd('/')
            return if (isAllowedPlatformUrl(stored)) stored else platformUrl
        }
        set(value) {
            val cleaned = value.trim().trimEnd('/')
            if (isAllowedPlatformUrl(cleaned)) {
                prefs.edit().putString(KEY_BASE_URL, cleaned).apply()
            }
        }

    /** Pairing token, encrypted at rest (Android KeyStore, AES-GCM). */
    var token: String
        get() = SecureTokenStore.read(context)
        set(value) = SecureTokenStore.write(context, value.trim())

    val isConfigured: Boolean get() = baseUrl.isNotBlank() && token.isNotBlank()

    fun clearCredentials() {
        SecureTokenStore.clear(context)
    }

    fun nextJob(): NextJobResponse {
        // Phase 22 — report the version this phone runs on every poll, so
        // the seller dashboard can show "Update available" when the phone
        // is behind the published build. The server ignores a missing or
        // malformed version, so this never breaks job claiming.
        val request = Request.Builder()
            .url("$baseUrl/api/device/next-job?appVersionCode=${BuildConfig.VERSION_CODE}&appVersionName=${BuildConfig.VERSION_NAME}")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) throw DeviceApiException("Server returned HTTP ${response.code}.")
            val body = response.body?.string().orEmpty()
            return NextJobResponse.fromJson(JSONObject(body))
        }
    }

    fun report(attemptKey: String, status: String, message: String?, receipt: String?) {
        val payload = JSONObject()
            .put("attemptKey", attemptKey)
            .put("status", status)
            .put("message", message ?: JSONObject.NULL)
            .put("receipt", receipt ?: JSONObject.NULL)
        val request = Request.Builder()
            .url("$baseUrl/api/device/report")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw DeviceApiException("Report failed with HTTP ${response.code}.")
        }
    }

    fun status(): DeviceStatus {
        val request = Request.Builder()
            .url("$baseUrl/api/device/status")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) throw DeviceApiException("Server returned HTTP ${response.code}.")
            val status = DeviceStatus.fromJson(JSONObject(response.body?.string().orEmpty()))
            // Phase 49 — cache settings + the OFFERS reply text so the SMS
            // receiver can act while the app is closed / briefly offline.
            status.settings?.let { cacheSettings(it, status.offersReplyText) }
            return status
        }
    }

    /** Last settings the server reported, for the SMS receiver. Null until first status. */
    fun cachedSettings(): SellerSettingsState? {
        val raw = prefs.getString(KEY_CACHED_SETTINGS, null) ?: return null
        return runCatching { SellerSettingsState.fromJson(JSONObject(raw)) }.getOrNull()
    }

    fun cachedOffersReply(): String? =
        prefs.getString(KEY_CACHED_OFFERS_REPLY, null)?.takeIf { it.isNotBlank() }

    private fun cacheSettings(settings: SellerSettingsState, offersReplyText: String?) {
        prefs.edit()
            .putString(KEY_CACHED_SETTINGS, settings.toJson().toString())
            .putString(KEY_CACHED_OFFERS_REPLY, offersReplyText ?: "")
            .apply()
    }

    /**
     * Phase 49 — M-PESA inbox sync. Posts payment SMS from verified
     * senders; the server re-checks the filter and dedupes, so reporting
     * the same message twice (live + missed scan) is safe.
     */
    fun syncMpesaInbox(messages: List<InboxSms>): InboxSyncResult {
        val array = org.json.JSONArray()
        for (message in messages) {
            array.put(
                JSONObject()
                    .put("sender", message.sender)
                    .put("body", message.body)
                    .put("receivedAt", message.receivedAtIso),
            )
        }
        val payload = JSONObject().put("messages", array)
        val request = Request.Builder()
            .url("$baseUrl/api/device/mpesa-inbox")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) throw DeviceApiException(errorMessage(body) ?: "M-PESA inbox sync failed with HTTP ${response.code}.")
            val json = JSONObject(body)
            return InboxSyncResult(
                inserted = json.optInt("inserted"),
                duplicates = json.optInt("duplicates"),
                rejectedSender = json.optInt("rejectedSender"),
            )
        }
    }

    /**
     * Phase 13 — Contacts sync. Sends the device contacts (name + phone
     * only) to the server so the Customers page can match names to the
     * phones that already bought. The server fills missing customer names
     * and creates rows for contacts it has never seen.
     */
    fun syncContacts(contacts: List<DeviceContact>): ContactsSyncResult {
        val array = org.json.JSONArray()
        for (contact in contacts) {
            array.put(JSONObject().put("phone", contact.phone).put("name", contact.name ?: JSONObject.NULL))
        }
        val payload = JSONObject().put("contacts", array)
        val request = Request.Builder()
            .url("$baseUrl/api/device/contacts-sync")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) throw DeviceApiException(errorMessage(body) ?: "Contacts sync failed with HTTP ${response.code}.")
            return ContactsSyncResult.fromJson(JSONObject(body))
        }
    }

    /**
     * Phase 14 — Bulk SMS. Fetches the next batch (at most 20 recipients)
     * of the oldest queued campaign, or a batch with a null campaign when
     * nothing is queued. The server marks the campaign RUNNING when the
     * first batch is handed out.
     */
    fun nextBulkSms(): BulkSmsBatch {
        val request = Request.Builder()
            .url("$baseUrl/api/device/next-bulk-sms")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) throw DeviceApiException(errorMessage(body) ?: "Bulk SMS batch failed with HTTP ${response.code}.")
            return BulkSmsBatch.fromJson(JSONObject(body))
        }
    }

    /** Phase 14 — Bulk SMS. Reports one recipient outcome. Safe to retry: the server ignores duplicates. */
    fun reportBulkSms(campaignId: Int, phone: String, status: String, error: String?) {
        val payload = JSONObject()
            .put("campaignId", campaignId)
            .put("phone", phone)
            .put("status", status)
            .put("error", error ?: JSONObject.NULL)
        val request = Request.Builder()
            .url("$baseUrl/api/device/bulk-sms-report")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw DeviceApiException("Bulk SMS report failed with HTTP ${response.code}.")
        }
    }

    /**
     * Phase 16 — Permissions. Reports which Android permissions and
     * services are granted on this phone so the website Permissions page
     * can show them. Values are true/false; a missing key means the phone
     * could not tell and the server stores null (Unknown). Best-effort:
     * callers swallow failures.
     */
    /**
     * Phase 23 — Settings sync, both ways. Saves the phone's Advanced
     * Setup changes to the server (the same validation runs as for the
     * website form) and returns the saved settings. The website reads
     * the same row, so a change made here shows there immediately.
     */
    fun updateSettings(patch: JSONObject): SellerSettingsState {
        val request = Request.Builder()
            .url("$baseUrl/api/device/settings")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(patch.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) {
                val message = runCatching { JSONObject(response.body?.string().orEmpty()).optString("error") }.getOrNull().orEmpty()
                throw DeviceApiException(message.ifBlank { "Settings could not be saved (HTTP ${response.code})." })
            }
            val saved = SellerSettingsState.fromJson(JSONObject(response.body?.string().orEmpty()))
            cacheSettings(saved, cachedOffersReply())
            return saved
        }
    }

    fun reportPermissions(permissions: Map<String, Boolean?>) {
        val json = JSONObject()
        for ((key, value) in permissions) {
            json.put(key, value ?: JSONObject.NULL)
        }
        val payload = JSONObject().put("permissions", json)
        val request = Request.Builder()
            .url("$baseUrl/api/device/permissions-report")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw DeviceApiException("Permissions report failed with HTTP ${response.code}.")
        }
    }

    fun reportLine(phoneNumber: String, simLabel: String?) {
        val payload = JSONObject()
            .put("phoneNumber", phoneNumber)
            .put("simLabel", simLabel ?: JSONObject.NULL)
        val request = Request.Builder()
            .url("$baseUrl/api/device/line")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw DeviceApiException("Line update failed with HTTP ${response.code}.")
        }
    }

    fun listPlans(): List<SellerPlan> {
        val request = Request.Builder()
            .url("$baseUrl/api/device/plans")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) {
                throw DeviceApiException(errorMessage(body) ?: "Plans could not be loaded (HTTP ${response.code}).")
            }
            val plans = mutableListOf<SellerPlan>()
            val array = JSONObject(body).optJSONArray("plans")
            if (array != null) {
                for (index in 0 until array.length()) {
                    val item = array.optJSONObject(index) ?: continue
                    plans.add(
                        SellerPlan(
                            id = item.optInt("id"),
                            name = item.optString("name"),
                            category = item.optString("category"),
                            value = item.optString("value"),
                            validity = item.optString("validity"),
                            priceKes = item.optInt("priceKes"),
                            available = item.optBoolean("available", true),
                            ussdCode = item.optString("ussdCode").takeIf { it.isNotBlank() && it != "null" },
                            executeSim = item.optString("executeSim").takeIf { it.isNotBlank() && it != "null" },
                        )
                    )
                }
            }
            return plans
        }
    }

    fun createPlan(name: String, category: String, value: String, validity: String, priceKes: Int, ussdCode: String, executeSim: String) {
        val payload = JSONObject()
            .put("name", name)
            .put("category", category)
            .put("value", value)
            .put("validity", validity)
            .put("description", JSONObject.NULL)
            .put("priceKes", priceKes)
            .put("available", true)
            .put("executeSim", executeSim)
        if (ussdCode.isBlank()) {
            payload.put("ussdCode", JSONObject.NULL)
        } else {
            payload.put("ussdCode", ussdCode)
        }
        val request = Request.Builder()
            .url("$baseUrl/api/device/plans")
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (response.code == 401) throw DeviceApiAuthException(AUTH_REJECTED_MESSAGE)
            if (!response.isSuccessful) {
                throw DeviceApiException(errorMessage(body) ?: "Plan could not be saved (HTTP ${response.code}).")
            }
        }
    }

    private fun errorMessage(body: String): String? = try {
        JSONObject(body).optString("error").takeIf { it.isNotBlank() }
    } catch (error: Exception) {
        null
    }

    fun latestBuild(): ExecutorBuild {
        val request = Request.Builder()
            .url("$baseUrl/api/executor/version")
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw DeviceApiException("Update check failed with HTTP ${response.code}.")
            return ExecutorBuild.fromJson(JSONObject(response.body?.string().orEmpty()))
        }
    }

    /** Streams the published APK to [target]; returns the number of bytes written. */
    fun downloadApk(url: String, target: java.io.File, onBytes: (Int) -> Unit): Long {
        // Phase 46 — updates only ever come from Bingwa's own HTTPS
        // hosts, never from an arbitrary URL the server response named.
        if (!isAllowedPlatformUrl(url)) {
            throw DeviceApiException("The update address is not a Bingwa address, so it was refused.")
        }
        val request = Request.Builder().url(url).get().build()
        // Phase 51 — never follow redirects on the update download: a
        // redirect could bounce the APK fetch to a host outside the
        // allowlist even though the starting URL was checked.
        val noRedirectClient = client.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
        noRedirectClient.newCall(request).execute().use { response ->
            if (response.isRedirect) throw DeviceApiException("The update download tried to redirect, so it was refused.")
            if (!response.isSuccessful) throw DeviceApiException("Update download failed with HTTP ${response.code}.")
            val body = response.body ?: throw DeviceApiException("The update download was empty.")
            val total = body.contentLength().toInt().coerceAtLeast(0)
            target.parentFile?.mkdirs()
            var written = 0L
            body.byteStream().use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        written += read
                        if (total > 0) onBytes(((written * 100) / total).toInt())
                    }
                }
            }
            return written
        }
    }

    companion object {
        val ALLOWED_HOSTS = setOf("bingwa.hencill.com", "bingwa.jinwiiltech.co.uk")

        fun isAllowedPlatformUrl(url: String): Boolean {
            val parsed = runCatching { java.net.URI(url.trim()) }.getOrNull() ?: return false
            return parsed.scheme?.lowercase() == "https" &&
                (parsed.host?.lowercase() in ALLOWED_HOSTS)
        }

        private const val KEY_BASE_URL = "base_url"
        private const val KEY_CACHED_SETTINGS = "cached_settings_json"
        private const val KEY_CACHED_OFFERS_REPLY = "cached_offers_reply"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}

private const val AUTH_REJECTED_MESSAGE =
    "The server no longer recognises this phone's pairing token — it was revoked on the website, or the server is using a different database. Generate a new token in Executor phones and save it on this phone."

open class DeviceApiException(message: String) : Exception(message)

class DeviceApiAuthException(message: String) : DeviceApiException(message)

data class SellerPlan(
    val id: Int,
    val name: String,
    val category: String,
    val value: String,
    val validity: String,
    val priceKes: Int,
    val available: Boolean,
    val ussdCode: String?,
    val executeSim: String?,
)

data class ExecutorBuild(
    val versionName: String,
    val versionCode: Int,
    val apkUrl: String?,
) {
    companion object {
        fun fromJson(json: JSONObject): ExecutorBuild = ExecutorBuild(
            versionName = json.optString("versionName"),
            versionCode = json.optInt("versionCode"),
            apkUrl = json.optString("apkUrl").takeIf { it.isNotBlank() && it != "null" },
        )
    }
}

data class RecentAttempt(
    val orderReference: String,
    val status: String,
    val updatedAt: String?,
)

data class BulkSmsCampaign(
    val id: Int,
    val message: String,
    val simSlot: String,
)

data class BulkSmsRecipientItem(
    val id: Int,
    val phone: String,
)

data class BulkSmsBatch(
    val campaign: BulkSmsCampaign?,
    val recipients: List<BulkSmsRecipientItem>,
) {
    companion object {
        fun fromJson(json: JSONObject): BulkSmsBatch {
            val campaignJson = json.optJSONObject("campaign")
            val campaign = if (campaignJson == null) null else BulkSmsCampaign(
                id = campaignJson.optInt("id"),
                message = campaignJson.optString("message"),
                simSlot = campaignJson.optString("simSlot").takeIf { it.isNotBlank() } ?: "AUTO",
            )
            val recipients = mutableListOf<BulkSmsRecipientItem>()
            val array = json.optJSONArray("recipients")
            if (array != null) {
                for (index in 0 until array.length()) {
                    val item = array.optJSONObject(index) ?: continue
                    recipients.add(BulkSmsRecipientItem(id = item.optInt("id"), phone = item.optString("phone")))
                }
            }
            return BulkSmsBatch(campaign = campaign, recipients = recipients)
        }
    }
}

data class DeviceContact(
    val phone: String,
    val name: String?,
)

data class ContactsSyncResult(
    val created: Int,
    val updatedNames: Int,
    val skippedInvalid: Int,
    val totalReceived: Int,
    val lastSyncedAt: String?,
) {
    companion object {
        fun fromJson(json: JSONObject): ContactsSyncResult = ContactsSyncResult(
            created = json.optInt("created"),
            updatedNames = json.optInt("updatedNames"),
            skippedInvalid = json.optInt("skippedInvalid"),
            totalReceived = json.optInt("totalReceived"),
            lastSyncedAt = json.optString("lastSyncedAt").takeIf { it.isNotBlank() && it != "null" },
        )
    }
}

data class DeviceStatus(
    val storefrontName: String,
    val deviceLabel: String,
    val phoneNumber: String?,
    val pending: Int,
    val processing: Int,
    val delivered: Int,
    val failed: Int,
    val recent: List<RecentAttempt>,
    /** Phase 12 — subscription/token state, null until the server reports it. */
    val ussdAccess: UssdAccessState?,
    /** Phase 13 — true when the seller asked for a contacts sync on the website. */
    val contactsSyncRequested: Boolean,
    val contactsLastSyncedAt: String?,
    /** Phase 16 — the shop's Advanced Setup settings, null until the server reports them. */
    val settings: SellerSettingsState?,
    /** Phase 17 — true while the seller has paused automation from the website Profile page. */
    val automationPaused: Boolean,
    /** Phase 49 — OFFERS auto-reply text from the server (published plans), null when off. */
    val offersReplyText: String? = null,
) {
    companion object {
        fun fromJson(json: JSONObject): DeviceStatus {
            val counts = json.optJSONObject("counts")
            val recent = mutableListOf<RecentAttempt>()
            val array = json.optJSONArray("recent")
            if (array != null) {
                for (index in 0 until array.length()) {
                    val item = array.optJSONObject(index) ?: continue
                    recent.add(
                        RecentAttempt(
                            orderReference = item.optString("orderReference"),
                            status = item.optString("status"),
                            updatedAt = item.optString("updatedAt").takeIf { it.isNotBlank() && it != "null" },
                        )
                    )
                }
            }
            return DeviceStatus(
                storefrontName = json.optJSONObject("storefront")?.optString("name").orEmpty(),
                deviceLabel = json.optJSONObject("device")?.optString("label").orEmpty(),
                phoneNumber = json.optJSONObject("device")?.optString("phoneNumber")?.takeIf { it.isNotBlank() && it != "null" },
                pending = counts?.optInt("pending") ?: 0,
                processing = counts?.optInt("processing") ?: 0,
                delivered = counts?.optInt("delivered") ?: 0,
                failed = counts?.optInt("failed") ?: 0,
                recent = recent,
                ussdAccess = json.optJSONObject("ussdAccess")?.let(UssdAccessState::fromJson),
                contactsSyncRequested = json.optBoolean("contactsSyncRequested", false),
                contactsLastSyncedAt = json.optString("contactsLastSyncedAt").takeIf { it.isNotBlank() && it != "null" },
                settings = json.optJSONObject("settings")?.let(SellerSettingsState::fromJson),
                automationPaused = json.optBoolean("automationPaused", false),
                offersReplyText = json.optJSONObject("offersReply")
                    ?.takeIf { it.optBoolean("enabled", false) }
                    ?.optString("text")
                    ?.takeIf { it.isNotBlank() && it != "null" },
            )
        }
    }
}

/**
 * Phase 16 — Advanced Setup. The shop's settings as the server stores
 * them; only the fields the executor applies are read here, the rest are
 * carried so the app can show them. Missing fields fall back to the
 * server defaults (40s timeout, NORMAL speed, no delay, screen off).
 * Phase 18 — remoteControl and cloudSync gate what the phone accepts
 * from the server (settings changes) and what it uploads (permission
 * reports, contacts); both default to true, matching the server.
 */
data class SellerSettingsState(
    val ussdSim: String,
    val ussdTimeoutSeconds: Int,
    val delayAfterPaymentSeconds: Int,
    val speedMode: String,
    val keepScreenOn: Boolean,
    val remoteControl: Boolean,
    val cloudSync: Boolean,
    // Phase 49 — verified senders + inbox/OFFERS switches.
    val senderFilter: String = "MPESA,SAFARICOM,BINGWA-PAY,334",
    val mpesaInboxSync: Boolean = false,
    val scanMissedSmsOnLaunch: Boolean = false,
    val offersAutoReply: Boolean = false,
    // Phase 49 — USSD settings.
    val retryDelaySeconds: Int = 0,
    val keyInputDelayMs: Int = 0,
    val autoCloseDialogs: Boolean = true,
    val notifyOnFailed: Boolean = false,
    val notifyOnProcessing: Boolean = true,
    val hapticFeedback: Boolean = false,
    // Phase 49 — app settings.
    val theme: String = "SYSTEM",
    val autoDeleteDays: Int = 0,
    val clientToContactsSync: Boolean = false,
    val pushNotifications: Boolean = true,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("ussdSim", ussdSim)
        .put("ussdTimeoutSeconds", ussdTimeoutSeconds)
        .put("delayAfterPaymentSeconds", delayAfterPaymentSeconds)
        .put("speedMode", speedMode)
        .put("keepScreenOn", keepScreenOn)
        .put("remoteControl", remoteControl)
        .put("cloudSync", cloudSync)
        .put("senderFilter", senderFilter)
        .put("mpesaInboxSync", mpesaInboxSync)
        .put("scanMissedSmsOnLaunch", scanMissedSmsOnLaunch)
        .put("offersAutoReply", offersAutoReply)
        .put("retryDelaySeconds", retryDelaySeconds)
        .put("keyInputDelayMs", keyInputDelayMs)
        .put("autoCloseDialogs", autoCloseDialogs)
        .put("notifyOnFailed", notifyOnFailed)
        .put("notifyOnProcessing", notifyOnProcessing)
        .put("hapticFeedback", hapticFeedback)
        .put("theme", theme)
        .put("autoDeleteDays", autoDeleteDays)
        .put("clientToContactsSync", clientToContactsSync)
        .put("pushNotifications", pushNotifications)

    companion object {
        fun fromJson(json: JSONObject): SellerSettingsState = SellerSettingsState(
            ussdSim = json.optString("ussdSim").takeIf { it.isNotBlank() } ?: "AUTO",
            ussdTimeoutSeconds = json.optInt("ussdTimeoutSeconds", 40).coerceIn(10, 120),
            delayAfterPaymentSeconds = json.optInt("delayAfterPaymentSeconds", 0).coerceIn(0, 300),
            speedMode = json.optString("speedMode").takeIf { it.isNotBlank() } ?: "NORMAL",
            keepScreenOn = json.optBoolean("keepScreenOn", false),
            remoteControl = json.optBoolean("remoteControl", true),
            cloudSync = json.optBoolean("cloudSync", true),
            senderFilter = json.optString("senderFilter").takeIf { it.isNotBlank() }
                ?: "MPESA,SAFARICOM,BINGWA-PAY,334",
            mpesaInboxSync = json.optBoolean("mpesaInboxSync", false),
            scanMissedSmsOnLaunch = json.optBoolean("scanMissedSmsOnLaunch", false),
            offersAutoReply = json.optBoolean("offersAutoReply", false),
            retryDelaySeconds = json.optInt("retryDelaySeconds", 0).coerceIn(0, 120),
            keyInputDelayMs = json.optInt("keyInputDelayMs", 0).coerceIn(0, 5000),
            autoCloseDialogs = json.optBoolean("autoCloseDialogs", true),
            notifyOnFailed = json.optBoolean("notifyOnFailed", false),
            notifyOnProcessing = json.optBoolean("notifyOnProcessing", true),
            hapticFeedback = json.optBoolean("hapticFeedback", false),
            theme = json.optString("theme").takeIf { it == "LIGHT" || it == "DARK" } ?: "SYSTEM",
            autoDeleteDays = json.optInt("autoDeleteDays", 0).coerceIn(0, 3650),
            clientToContactsSync = json.optBoolean("clientToContactsSync", false),
            pushNotifications = json.optBoolean("pushNotifications", true),
        )
    }
}

data class InboxSms(
    val sender: String,
    val body: String,
    val receivedAtIso: String,
)

data class InboxSyncResult(
    val inserted: Int,
    val duplicates: Int,
    val rejectedSender: Int,
)
