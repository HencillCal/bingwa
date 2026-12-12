package com.bingwa.executor.api

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Phase 46 — the pairing token is stored encrypted with a key that
 * never leaves the Android KeyStore (AES-256-GCM), instead of plain
 * SharedPreferences. A copied prefs file or a rooted-phone file dump
 * no longer reveals the token. Existing plain tokens are migrated on
 * first read and the plain copy is erased.
 */
object SecureTokenStore {
    private const val KEY_ALIAS = "bingwa_executor_token_key"
    private const val PREFS = "bingwa_executor"
    private const val KEY_TOKEN_ENC = "device_token_enc"
    private const val KEY_TOKEN_PLAIN = "device_token"

    private fun secretKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    fun read(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val encrypted = prefs.getString(KEY_TOKEN_ENC, "") ?: ""
        if (encrypted.isNotBlank()) {
            return runCatching {
                val raw = Base64.decode(encrypted, Base64.NO_WRAP)
                val iv = raw.copyOfRange(0, 12)
                val cipherText = raw.copyOfRange(12, raw.size)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
                String(cipher.doFinal(cipherText), Charsets.UTF_8)
            }.getOrDefault("")
        }
        // Migrate a pre-Phase-46 plain token, then erase the plain copy.
        val plain = prefs.getString(KEY_TOKEN_PLAIN, "") ?: ""
        if (plain.isNotBlank()) {
            write(context, plain)
            prefs.edit().remove(KEY_TOKEN_PLAIN).apply()
        }
        return plain
    }

    fun write(context: Context, token: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (token.isBlank()) {
            prefs.edit().remove(KEY_TOKEN_ENC).remove(KEY_TOKEN_PLAIN).apply()
            return
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val combined = cipher.iv + cipher.doFinal(token.toByteArray(Charsets.UTF_8))
        prefs.edit()
            .putString(KEY_TOKEN_ENC, Base64.encodeToString(combined, Base64.NO_WRAP))
            .remove(KEY_TOKEN_PLAIN)
            .apply()
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().remove(KEY_TOKEN_ENC).remove(KEY_TOKEN_PLAIN).apply()
    }
}
