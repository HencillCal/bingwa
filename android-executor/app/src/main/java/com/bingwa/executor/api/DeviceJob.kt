package com.bingwa.executor.api

import org.json.JSONObject

data class DeviceJob(
    val attemptKey: String,
    val orderReference: String,
    val planName: String,
    val category: String,
    val value: String,
    val validity: String,
    val receivingPhone: String,
    val ussdCode: String,
    val executeSim: String,
    val notificationSim: String,
    val paymentMode: String,
    val retryNumber: Int,
) {
    companion object {
        fun fromJson(json: JSONObject): DeviceJob = DeviceJob(
            attemptKey = json.getString("attemptKey"),
            orderReference = json.getString("orderReference"),
            planName = json.getString("planName"),
            category = json.getString("category"),
            value = json.optString("value"),
            validity = json.optString("validity"),
            receivingPhone = json.getString("receivingPhone"),
            ussdCode = json.getString("ussdCode"),
            executeSim = json.optString("executeSim", "SIM1"),
            notificationSim = json.optString("notificationSim", "SIM1"),
            paymentMode = json.optString("paymentMode", "TILL_SIM"),
            retryNumber = json.optInt("retryNumber", 0),
        )
    }
}

data class NextJobResponse(
    val storefrontName: String,
    val job: DeviceJob?,
    /** "SUBSCRIPTION_REQUIRED" when the seller has no active plan and no tokens;
     *  "AUTOMATION_PAUSED" (Phase 17) while the seller has paused automation
     *  from the website Profile page. */
    val blockedReason: String?,
    val ussdAccess: UssdAccessState?,
) {
    companion object {
        fun fromJson(json: JSONObject): NextJobResponse = NextJobResponse(
            storefrontName = json.optJSONObject("storefront")?.optString("name") ?: "",
            job = json.optJSONObject("job")?.let(DeviceJob::fromJson),
            blockedReason = json.optString("blockedReason").takeIf { it.isNotBlank() && it != "null" },
            ussdAccess = json.optJSONObject("ussdAccess")?.let(UssdAccessState::fromJson),
        )
    }
}

/** Phase 12 — subscription/token state for this storefront, as reported by the server. */
data class UssdAccessState(
    val canUseUssd: Boolean,
    val tokenBalance: Int,
    val activeSubscriptionExpiresAt: String?,
    // Phase 29 — tokens held by reservations for claimed but undelivered
    // jobs, and what is actually spendable right now.
    val reservedTokens: Int,
    val availableTokens: Int,
) {
    companion object {
        fun fromJson(json: JSONObject): UssdAccessState = UssdAccessState(
            canUseUssd = json.optBoolean("canUseUssd", false),
            tokenBalance = json.optInt("tokenBalance", 0),
            activeSubscriptionExpiresAt = json.optJSONObject("activeSubscription")?.optString("expiresAt")?.takeIf { it.isNotBlank() && it != "null" },
            reservedTokens = json.optInt("reservedTokens", 0),
            availableTokens = json.optInt("availableTokens", json.optInt("tokenBalance", 0)),
        )
    }
}
