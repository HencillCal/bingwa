package com.bingwa.executor.ussd

sealed class UssdResult {
    data class Success(val message: String) : UssdResult()
    data class Failure(val message: String) : UssdResult()
    data class Unknown(val message: String) : UssdResult()
    /**
     * Phase 29 — the network answered with a USSD menu that waits for a
     * reply instead of finishing the dialled code. The chained steps did
     * not match the menu as it stands today, so nothing was bought: the
     * executor reports FAILED with the menu text instead of UNKNOWN, and
     * the seller can read the exact screen in the order view.
     */
    data class Menu(val message: String) : UssdResult()
}

object UssdResponseClassifier {
    private val successPatterns = listOf(
        Regex("success", RegexOption.IGNORE_CASE),
        Regex("you have (purchased|bought|received)", RegexOption.IGNORE_CASE),
        Regex("confirmed", RegexOption.IGNORE_CASE),
        Regex("you will receive\\s", RegexOption.IGNORE_CASE),
        Regex("new balance", RegexOption.IGNORE_CASE),
    )
    private val failurePatterns = listOf(
        Regex("insufficient", RegexOption.IGNORE_CASE),
        Regex("failed", RegexOption.IGNORE_CASE),
        Regex("not (completed|successful)", RegexOption.IGNORE_CASE),
        Regex("invalid", RegexOption.IGNORE_CASE),
        Regex("invalid (choice|option|selection|input)", RegexOption.IGNORE_CASE),
        Regex("not a valid (choice|option)", RegexOption.IGNORE_CASE),
        Regex("wrong (choice|option|input)", RegexOption.IGNORE_CASE),
        Regex("timeout|timed out", RegexOption.IGNORE_CASE),
        Regex("cancelled", RegexOption.IGNORE_CASE),
    )

    /**
     * Classifies one USSD dialog. [hasInputField] is true when the dialog
     * waits for the seller to type a reply (an editable field, or a
     * CANCEL/SEND pair): with no success or failure wording, that is a
     * menu the dialled code stopped at, not a finished result.
     */
    fun classify(dialogText: String, hasInputField: Boolean = false): UssdResult {
        val normalized = dialogText.trim()
        if (failurePatterns.any { it.containsMatchIn(normalized) }) return UssdResult.Failure(normalized.take(400))
        if (successPatterns.any { it.containsMatchIn(normalized) }) return UssdResult.Success(normalized.take(400))
        if (hasInputField) return UssdResult.Menu(normalized.take(400))
        return UssdResult.Unknown(normalized.take(400))
    }
}
