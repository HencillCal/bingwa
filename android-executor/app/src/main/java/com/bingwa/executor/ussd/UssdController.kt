package com.bingwa.executor.ussd

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import com.bingwa.executor.api.DeviceJob

/**
 * Dials a USSD code on the SIM slot requested by the plan and reads the
 * resulting system USSD dialog through [UssdAccessibilityService].
 */
class UssdController(private val context: Context) {

    private val prefs = context.getSharedPreferences("bingwa_executor", Context.MODE_PRIVATE)

    fun isAccessibilityEnabled(): Boolean {
        val serviceClass = UssdAccessibilityService::class.java.name
        val expected = "${context.packageName}/$serviceClass"
        val expectedShort = "${context.packageName}/.${serviceClass.removePrefix("${context.packageName}.")}"
        val enabled = Settings.Secure.getString(
            context.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ) ?: return false
        return enabled.split(':').any {
            it.equals(expected, ignoreCase = true) ||
                it.equals(expectedShort, ignoreCase = true) ||
                it.endsWith("/$serviceClass", ignoreCase = true)
        }
    }

    suspend fun execute(job: DeviceJob, timeoutMillis: Long = 45_000): UssdResult =
        run(job.ussdCode, slotForSim(job.executeSim), timeoutMillis)

    /** Picks the plan's slot when that SIM is present, otherwise the line the seller selected. */
    fun slotForSim(sim: String): Int {
        val requested = if (sim == "SIM2") 1 else 0
        val active = activeSlots()
        if (active.isEmpty()) return requested
        if (requested in active) return requested
        val selected = prefs.getInt(KEY_SELECTED_SLOT, -1)
        if (selected in active) return selected
        return active.firstOrNull() ?: requested
    }

    suspend fun run(ussdCode: String, slotIndex: Int, timeoutMillis: Long = 30_000): UssdResult {
        val code = ussdCode.trim()
        if (!UssdCode.isValid(code)) return UssdResult.Failure("USSD codes start with * and end with # — for example *544#.")
        if (!isAccessibilityEnabled()) return UssdResult.Failure("Enable the Bingwa accessibility service in Settings first.")
        if (!UssdAccessibilityService.ensureEnabled()) return UssdResult.Failure("Another USSD session is still running. Give it a few seconds, then try again.")
        val pending = UssdAccessibilityService.PendingExecution(timeoutMillis)
        UssdAccessibilityService.pendingExecution.set(pending)
        return try {
            dial(code, slotIndex)
            val result = pending.await(timeoutMillis)
            if (result is UssdResult.Unknown) {
                // Phase 29 — a run that timed out leaves its USSD dialog
                // open on the phone (the 2026-12-11 "Invalid choice"
                // screen sat open with the keyboard up). End the session
                // cleanly instead of leaving it for the seller to find.
                if (pending.timedOut) UssdAccessibilityService.dismissOpenDialog()
                UssdResult.Unknown(silenceReason(result.message))
            } else result
        } catch (error: SecurityException) {
            UssdResult.Failure("CALL_PHONE permission was denied: ${error.message}")
        } catch (error: Exception) {
            UssdResult.Failure("Could not dial USSD code: ${error.message}")
        } finally {
            UssdAccessibilityService.pendingExecution.compareAndSet(pending, null)
        }
    }

    private fun activeSlots(): List<Int> {
        val manager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
            ?: return emptyList()
        return try {
            manager.activeSubscriptionInfoList?.map { it.simSlotIndex } ?: emptyList()
        } catch (error: SecurityException) {
            emptyList()
        }
    }

    private fun dial(ussdCode: String, slotIndex: Int) {
        val intent = Intent(Intent.ACTION_CALL, ussdUri(ussdCode)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            phoneAccountForSlot(slotIndex)?.let { handle ->
                putExtra(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
            }
        }
        context.startActivity(intent)
    }

    private fun ussdUri(ussdCode: String): Uri = Uri.parse(UssdCode.telUri(ussdCode))

    /** Explains a timed-out USSD session, including the case where the phone dialled a voice call. */
    private fun silenceReason(base: String): String {
        // Only blame a voice call when no USSD screen was seen at all:
        // when a dialog text is in the message, that screen is the
        // evidence and must not be replaced by a guess.
        if (base.startsWith("No USSD dialog appeared") && callState() != TelephonyManager.CALL_STATE_IDLE) {
            return "The phone placed a voice call instead of opening the USSD menu. End the call and try again."
        }
        return "$base Check the code, the chosen line and the signal."
    }

    @Suppress("MissingPermission", "DEPRECATION")
    private fun callState(): Int = try {
        (context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager)?.callState
            ?: TelephonyManager.CALL_STATE_IDLE
    } catch (error: SecurityException) {
        TelephonyManager.CALL_STATE_IDLE
    }

    private fun phoneAccountForSlot(slotIndex: Int): PhoneAccountHandle? {
        val telecomManager = context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
        val subscriptionManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as SubscriptionManager
        val handles = telecomManager.callCapablePhoneAccounts ?: emptyList()
        val subscription = subscriptionForSlot(subscriptionManager, slotIndex) ?: return handles.firstOrNull()
        val match = handles.firstOrNull { handle ->
            val accountId = telecomManager.getPhoneAccount(handle)?.accountHandle?.id
            accountId != null && (accountId == subscription.subscriptionId.toString() ||
                accountId.endsWith("subId${subscription.subscriptionId}") ||
                accountId.contains(subscription.subscriptionId.toString()))
        }
        return match ?: handles.firstOrNull()
    }

    @Suppress("MissingPermission")
    private fun subscriptionForSlot(subscriptionManager: SubscriptionManager, slotIndex: Int): SubscriptionInfo? {
        val subscriptions = subscriptionManager.activeSubscriptionInfoList ?: return null
        return subscriptions.firstOrNull { it.simSlotIndex == slotIndex }
            ?: subscriptions.getOrNull(slotIndex)
    }

    private companion object {
        const val KEY_SELECTED_SLOT = "selected_sim_slot"
    }
}
