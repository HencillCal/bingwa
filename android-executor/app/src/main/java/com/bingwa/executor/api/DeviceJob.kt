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
) {
    companion object {
        fun fromJson(json: JSONObject): NextJobResponse = NextJobResponse(
            storefrontName = json.optJSONObject("storefront")?.optString("name") ?: "",
            job = json.optJSONObject("job")?.let(DeviceJob::fromJson),
        )
    }
}
