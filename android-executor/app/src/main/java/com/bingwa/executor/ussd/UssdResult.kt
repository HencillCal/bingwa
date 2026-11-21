package com.bingwa.executor.ussd

sealed class UssdResult {
    data class Success(val message: String) : UssdResult()
    data class Failure(val message: String) : UssdResult()
    data class Unknown(val message: String) : UssdResult()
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
        Regex("timeout|timed out", RegexOption.IGNORE_CASE),
        Regex("cancelled", RegexOption.IGNORE_CASE),
    )

    fun classify(dialogText: String): UssdResult {
        val normalized = dialogText.trim()
        if (failurePatterns.any { it.containsMatchIn(normalized) }) return UssdResult.Failure(normalized.take(400))
        if (successPatterns.any { it.containsMatchIn(normalized) }) return UssdResult.Success(normalized.take(400))
        return UssdResult.Unknown(normalized.take(400))
    }
}
