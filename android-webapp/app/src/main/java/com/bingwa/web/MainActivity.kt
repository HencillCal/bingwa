package com.bingwa.web

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.Toast

class MainActivity : Activity() {

    private lateinit var urlInput: EditText
    private lateinit var webView: WebView
    private lateinit var addressBar: View
    private val prefs by lazy { getSharedPreferences("bingwa_web", MODE_PRIVATE) }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        urlInput = findViewById(R.id.urlInput)
        webView = findViewById(R.id.webView)
        addressBar = findViewById(R.id.addressBar)
        val goButton: Button = findViewById(R.id.goButton)

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.webViewClient = WebViewClient()

        val compiledUrl = BuildConfig.PLATFORM_URL.trim().trimEnd('/')
        val savedUrl = prefs.getString("server_url", "") ?: ""

        if (compiledUrl.isNotBlank()) {
            addressBar.visibility = View.GONE
            urlInput.setText(compiledUrl)
            webView.loadUrl(compiledUrl)
        } else if (savedUrl.isNotBlank()) {
            urlInput.setText(savedUrl)
            webView.loadUrl(savedUrl)
        }

        goButton.setOnClickListener {
            val url = urlInput.text.toString().trim().normalizedUrl()
            if (url == null) {
                Toast.makeText(this, "Enter a valid address, e.g. http://192.168.1.5:3000", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            prefs.edit().putString("server_url", url).apply()
            webView.loadUrl(url)
        }
    }

    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    private fun String.normalizedUrl(): String? {
        val value = trim().removeSuffix("/")
        if (value.isBlank()) return null
        val withScheme = if (value.startsWith("http://") || value.startsWith("https://")) value else "http://$value"
        val host = withScheme.removePrefix("http://").removePrefix("https://").substringBefore("/").substringBefore(":")
        if (host.isBlank()) return null
        return withScheme
    }
}
