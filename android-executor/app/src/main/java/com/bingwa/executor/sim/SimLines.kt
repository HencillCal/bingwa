package com.bingwa.executor.sim

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.telephony.SubscriptionManager

data class SimLine(
    val subscriptionId: Int,
    val slotIndex: Int,
    val carrier: String,
    val number: String?,
) {
    val title: String get() = "SIM ${slotIndex + 1} · $carrier"
}

/**
 * Reads the active SIM subscriptions on this phone and remembers which line the
 * seller picked. USSD is always dialled on that line unless a plan pins a slot.
 */
class SimLines(private val context: Context) {

    private val prefs = context.getSharedPreferences("bingwa_executor", Context.MODE_PRIVATE)

    val selectedSlot: Int get() = prefs.getInt(KEY_SLOT, -1)
    val selectedSubscriptionId: Int get() = prefs.getInt(KEY_SUB_ID, -1)
    val selectedLabel: String? get() = prefs.getString(KEY_LABEL, null)
    val ownNumber: String? get() = prefs.getString(KEY_NUMBER, null)

    fun hasPhonePermission(): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED

    /** The subscription id for a SIM slot (0 = SIM 1, 1 = SIM 2), or null when no SIM is in that slot. */
    fun subscriptionIdForSlot(slotIndex: Int): Int? =
        list().firstOrNull { it.slotIndex == slotIndex }?.subscriptionId

    @Suppress("MissingPermission")
    fun list(): List<SimLine> {
        if (!hasPhonePermission()) return emptyList()
        val manager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
            ?: return emptyList()
        val subscriptions = try {
            manager.activeSubscriptionInfoList
        } catch (error: SecurityException) {
            null
        } ?: return emptyList()
        return subscriptions.mapNotNull { info ->
            val carrier = info.carrierName?.toString()?.trim().orEmpty().ifBlank { "Line" }
            val number = try {
                info.number
            } catch (error: SecurityException) {
                null
            }
            SimLine(
                subscriptionId = info.subscriptionId,
                slotIndex = info.simSlotIndex,
                carrier = carrier,
                number = number?.trim()?.takeIf { it.isNotEmpty() },
            )
        }.sortedBy { it.slotIndex }
    }

    fun select(line: SimLine) {
        val editor = prefs.edit()
            .putInt(KEY_SLOT, line.slotIndex)
            .putInt(KEY_SUB_ID, line.subscriptionId)
            .putString(KEY_LABEL, line.title)
        if (prefs.getInt(KEY_SUB_ID, -1) != line.subscriptionId) {
            // A number read from one line must not be shown for another line.
            editor.remove(KEY_NUMBER)
        }
        editor.apply()
    }

    fun saveNumber(number: String) {
        prefs.edit().putString(KEY_NUMBER, number).apply()
    }

    fun clearNumber() {
        prefs.edit().remove(KEY_NUMBER).apply()
    }

    companion object {
        private const val KEY_SLOT = "selected_sim_slot"
        private const val KEY_SUB_ID = "selected_subscription_id"
        private const val KEY_LABEL = "selected_sim_label"
        private const val KEY_NUMBER = "own_msisdn"
    }
}

object PhoneNumbers {

    private val candidate = Regex("""(?:\+?254|0)(?:[\s-]?\d){9}""")

    /** Normalises a Kenyan mobile number to 2547XXXXXXXX / 2541XXXXXXXX, or null. */
    fun normalize(raw: String): String? {
        var digits = raw.filter { it.isDigit() }
        when {
            digits.startsWith("254") -> Unit
            digits.startsWith("0") -> digits = "254" + digits.drop(1)
            digits.length == 9 && (digits.startsWith("7") || digits.startsWith("1")) -> digits = "254$digits"
        }
        if (digits.length != 12 || !digits.startsWith("254")) return null
        val local = digits[3]
        return if (local == '7' || local == '1') digits else null
    }

    fun find(text: String): String? = candidate.findAll(text).mapNotNull { match -> normalize(match.value) }.firstOrNull()

    fun pretty(msisdn: String): String {
        val normalized = normalize(msisdn) ?: return msisdn
        return "0${normalized.substring(3, 6)} ${normalized.substring(6, 9)} ${normalized.substring(9, 12)}"
    }

    fun describe(line: SimLine): String = line.number?.let(::pretty) ?: "Number not shared by the SIM"
}
