package com.bingwa.executor.ussd

/**
 * Builds the dial string for a USSD code.
 *
 * A literal '#' inside a tel: URI starts the fragment, so `tel:*544#` reaches the
 * dialer as `*544` and the phone places a voice call instead of a USSD request.
 * Android decodes the scheme-specific part when it parses the URI, so sending '#'
 * as %23 arrives at the dialer intact and no fragment is ever produced.
 */
object UssdCode {

    private const val LITERAL = "*+/0123456789"
    private val HEX = "0123456789ABCDEF".toCharArray()

    fun isValid(code: String): Boolean {
        val trimmed = code.trim()
        if (trimmed.length < 3) return false
        if (!trimmed.startsWith("*") && !trimmed.startsWith("#")) return false
        if (!trimmed.endsWith("#")) return false
        return trimmed.all { it.isDigit() || it == '*' || it == '#' || it == '+' || it == '/' }
    }

    fun telUri(code: String): String = "tel:" + encode(code.trim())

    fun encode(code: String): String {
        val out = StringBuilder(code.length + 8)
        for (ch in code) {
            if (ch in LITERAL) {
                out.append(ch)
            } else {
                for (byte in ch.toString().toByteArray(Charsets.UTF_8)) {
                    val value = byte.toInt() and 0xFF
                    out.append('%').append(HEX[value shr 4]).append(HEX[value and 0xF])
                }
            }
        }
        return out.toString()
    }
}
