package com.bingwa.executor

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.res.Configuration
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.ContactsContract
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.bingwa.executor.api.DeviceApi
import com.bingwa.executor.api.DeviceApiAuthException
import com.bingwa.executor.api.DeviceContact
import com.bingwa.executor.api.DeviceStatus
import com.bingwa.executor.api.SellerPlan
import com.bingwa.executor.api.SellerSettingsState
import com.bingwa.executor.app.ExecutorLog
import com.bingwa.executor.app.Ui
import com.bingwa.executor.sms.SmsInbox
import com.bingwa.executor.executor.ExecutorService
import com.bingwa.executor.sim.PhoneNumbers
import com.bingwa.executor.sim.SimLine
import com.bingwa.executor.sim.SimLines
import com.bingwa.executor.ussd.UssdAccessibilityService
import com.bingwa.executor.ussd.UssdCode
import com.bingwa.executor.ussd.UssdController
import com.bingwa.executor.ussd.UssdResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : Activity() {

    private lateinit var api: DeviceApi
    private lateinit var ussd: UssdController
    private lateinit var lines: SimLines
    private lateinit var prefs: SharedPreferences

    private lateinit var screenHost: FrameLayout
    private lateinit var titleView: TextView
    private lateinit var subtitleView: TextView
    private lateinit var drawerRoot: FrameLayout
    private lateinit var drawerPanel: LinearLayout
    private lateinit var drawerScrim: View

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var web: WebView? = null
    private var screen = "home"
    private var webRoute = "/seller/dashboard"
    private var status: DeviceStatus? = null
    private var statusError: String? = null
    private var refreshing = false
    private var lastChecked: String? = null
    private var lineResult: String? = null
    private var lineResultOk = false
    private var consoleResult: String? = null
    private var consoleResultOk = false
    // Phase 29 — every USSD screen seen during the last console dial, in
    // order, so the seller can read each menu the network showed.
    private var consoleTranscript: List<String> = emptyList()
    private var profileMessage: String? = null
    private var profileMessageOk = false
    private var plans: List<SellerPlan> = emptyList()
    private var plansError: String? = null
    private var plansMessage: String? = null
    private var plansMessageOk = false
    private var plansLoading = false
    private var plansLoaded = false
    private var planCategory = "Data"
    private var planSim = "SIM1"
    private var updateMessage: String? = null
    private var updateTone = Ui.MUTED
    private var updateApkUrl: String? = null
    private var updateDownloading = false
    // Automatic update check runs once per launch (see onResume): the phone
    // alerts the seller on the home screen when a newer build is published.
    private var updateCheckedThisLaunch = false
    private var versionTaps = 0
    private var pairingEditing = false
    private var pairingNotice: String? = null
    private var pairingNoticeOk = true
    private var tokenRejected = false
    private var pendingSecureAction: (() -> Unit)? = null
    // Phase 13 — Contacts sync. contactsSyncRequestedSeen tracks the last
    // server flag so a sync is only triggered once per request, not on
    // every status refresh.
    private var contactsSyncing = false
    private var contactsSyncMessage: String? = null
    private var contactsSyncMessageOk = false
    private var contactsSyncRequestedSeen = false
    // Phase 18 — Cloud Sync: the last cloudSync value from device status.
    // When off, this phone uploads nothing (no permission reports, no
    // contacts); the server also rejects both uploads.
    private var cloudSyncEnabled = true
    private var pendingContactsSync = false
    // Phase 49 — SMS features run once per launch: permission ask and
    // the missed-messages scan.
    private var smsPermissionAskedThisLaunch = false
    private var smsScanDoneThisLaunch = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Ui.BG
        window.navigationBarColor = Ui.BG
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = 0

        api = DeviceApi(this)
        // Phase 49 — start in the shop's cached theme so the first
        // screen already matches the setting.
        api.cachedSettings()?.let { applyTheme(it.theme) }
        window.statusBarColor = Ui.BG
        window.navigationBarColor = Ui.BG
        ussd = UssdController(this)
        lines = SimLines(this)
        prefs = getSharedPreferences("bingwa_executor", Context.MODE_PRIVATE)

        setContentView(buildRoot())
        requestStartupPermissions()
        // Everyone lands on the seller sign-in until a session exists.
        show(if (hasSession()) "home" else "web:/login")
        if (api.isConfigured) ExecutorService.start(this)
    }

    override fun onResume() {
        super.onResume()
        when (screen) {
            "home" -> renderHome(fetch = false)
            "settings" -> renderSettings()
            "profile" -> renderProfile()
            "lines" -> renderLines()
            "checklist" -> renderChecklist()
            "device" -> renderDevice()
        }
        // Automatic update check, once per launch: ask the server for the
        // latest build and alert on the home screen when one is available.
        // Manual "Check for updates" on the Updates screen keeps the old
        // behaviour (it downloads immediately); the automatic check only
        // alerts, so it never interrupts a seller mid-task.
        if (api.isConfigured && !updateCheckedThisLaunch) {
            updateCheckedThisLaunch = true
            checkUpdate(auto = true)
        }
    }

    override fun onDestroy() {
        scope.cancel()
        web?.destroy()
        super.onDestroy()
    }

    @Deprecated("Android calls onBackPressed for this activity.")
    override fun onBackPressed() {
        if (drawerRoot.visibility == View.VISIBLE) {
            closeDrawer()
            return
        }
        if (web?.canGoBack() == true) {
            web?.goBack()
            return
        }
        if (screen == "web" && !hasSession()) {
            // Signed out at the login gate: back leaves the app instead of skipping it.
            super.onBackPressed()
            return
        }
        if (screen != "home") {
            show("home")
            return
        }
        super.onBackPressed()
    }

    // ---------------------------------------------------------------- shell

    private fun buildRoot(): View {
        val root = FrameLayout(this).apply { setBackgroundColor(Ui.BG) }

        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(10), dp(12), dp(8))
            setBackgroundColor(Ui.BG)
        }

        val menuButton = Ui.text(this, "☰", 22f, Ui.TEXT).apply {
            setPadding(dp(12), dp(8), dp(12), dp(8))
            isClickable = true
            setOnClickListener { openDrawer() }
        }
        bar.addView(menuButton)

        val titleBlock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(6), 0, 0, 0)
        }
        titleView = Ui.text(this, "Bingwa", 18f, Ui.TEXT, bold = true)
        subtitleView = Ui.text(this, "USSD Automation", 11f, Ui.MUTED)
        titleBlock.addView(titleView)
        titleBlock.addView(subtitleView)
        bar.addView(titleBlock, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        val profileButton = Ui.text(this, "PROFILE", 10.5f, Ui.GOLD, bold = true).apply {
            letterSpacing = 0.12f
            setPadding(dp(10), dp(8), dp(10), dp(8))
            isClickable = true
            setOnClickListener { show("profile") }
        }
        bar.addView(profileButton)

        content.addView(bar)
        content.addView(Ui.divider(this))
        screenHost = FrameLayout(this)
        content.addView(screenHost, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        drawerRoot = buildDrawerOverlay()
        root.addView(drawerRoot, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        return root
    }

    private fun buildDrawerOverlay(): FrameLayout {
        val overlay = FrameLayout(this).apply { visibility = View.GONE }
        drawerScrim = View(this).apply {
            setBackgroundColor(Color.parseColor("#B3000000"))
            alpha = 0f
            isClickable = true
            setOnClickListener { closeDrawer() }
        }
        overlay.addView(drawerScrim, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        drawerPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Ui.CARD)
            translationX = -dp(300).toFloat()
        }
        val params = FrameLayout.LayoutParams(dp(300), ViewGroup.LayoutParams.MATCH_PARENT).apply { gravity = Gravity.START }
        overlay.addView(drawerPanel, params)
        return overlay
    }

    private fun buildDrawer() {
        drawerPanel.removeAllViews()
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(26), dp(20), dp(18))
        }
        header.addView(Ui.text(this, "Bingwa", 22f, Ui.TEXT, bold = true))
        header.addView(Ui.text(this, "USSD Automation", 12f, Ui.MUTED))
        header.addView(Ui.pill(this, "v$versionName", Ui.GOLD, Color.parseColor("#2A2213")).apply {
            (layoutParams as? LinearLayout.LayoutParams)?.topMargin = dp(10)
        })
        drawerPanel.addView(header)
        drawerPanel.addView(Ui.divider(this))

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = true
            isScrollbarFadingEnabled = false
        }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(6), 0, dp(18)) }
        list.addView(sectionLabel("Modules"))
        list.addView(drawerItem("Home", "home", Ui.GREEN))
        list.addView(drawerItem("Setup checklist", "checklist", Ui.GREEN))
        list.addView(drawerItem("Online Store", "web:/seller/dashboard", Ui.GREEN))
        list.addView(drawerItem("Subscription", "web:/seller/subscription", Ui.GREEN))
        list.addView(drawerItem("Data plans", "plans", Ui.GREEN))
        list.addView(drawerItem("Till & payments", "web:/seller/till", Ui.GREEN))
        list.addView(drawerItem("Your shop", "web:/seller/shop", Ui.GREEN))
        list.addView(drawerItem("Executor & pairing", "device", Ui.GREEN))
        list.addView(drawerItem("SIM lines", "lines", Ui.GREEN))
        list.addView(drawerItem("USSD console", "console", Ui.GREEN))
        list.addView(sectionLabel("Account & Help"))
        if (!hasSession()) {
            list.addView(drawerItem("Sign in", "web:/login", Ui.GOLD))
            list.addView(drawerItem("Create account", "web:/signup", Ui.GOLD))
        }
        list.addView(drawerItem("Profile", "profile", Ui.GOLD))
        list.addView(drawerItem("Executor phones", "web:/seller/devices", Ui.GOLD))
        list.addView(drawerItem("App settings", "settings", Ui.GOLD))
        list.addView(drawerItem("Updates", "updates", Ui.GOLD))
        scroll.addView(list)
        drawerPanel.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    }

    private fun drawerItem(label: String, target: String, accent: Int): View {
        val row = Ui.row(this).apply {
            isClickable = true
            setPadding(dp(20), dp(13), dp(18), dp(13))
            setOnClickListener {
                closeDrawer()
                show(target)
            }
        }
        val dot = View(this).apply { background = Ui.rounded(this@MainActivity, accent, 999) }
        row.addView(dot, LinearLayout.LayoutParams(dp(7), dp(7)).apply { rightMargin = dp(14) })
        row.addView(Ui.text(this, label, 14.5f, Ui.TEXT), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(Ui.text(this, "›", 16f, Ui.MUTED))
        return row
    }

    private fun sectionLabel(value: String): TextView =
        Ui.text(this, value.uppercase(), 10f, Ui.MUTED, bold = true).apply {
            letterSpacing = 0.16f
            setPadding(dp(20), dp(18), dp(20), dp(6))
        }

    private fun openDrawer() {
        buildDrawer()
        drawerRoot.visibility = View.VISIBLE
        drawerScrim.animate().alpha(1f).setDuration(180).start()
        drawerPanel.animate().translationX(0f).setDuration(200).start()
    }

    private fun closeDrawer() {
        drawerScrim.animate().alpha(0f).setDuration(160).start()
        drawerPanel.animate().translationX(-dp(300).toFloat()).setDuration(200).withEndAction {
            drawerRoot.visibility = View.GONE
        }.start()
    }

    private fun show(target: String) {
        web?.destroy()
        web = null
        lineResult = null
        consoleResult = null
        when {
            target.startsWith("web:") -> {
                screen = "web"
                webRoute = target.removePrefix("web:")
                renderWeb()
            }
            target == "checklist" -> {
                screen = "checklist"
                renderChecklist()
            }
            target == "device" -> {
                screen = "device"
                renderDevice()
            }
            target == "plans" -> {
                screen = "plans"
                renderPlans()
            }
            target == "lines" -> {
                screen = "lines"
                renderLines()
            }
            target == "console" -> {
                screen = "console"
                renderConsole()
            }
            target == "profile" -> {
                screen = "profile"
                renderProfile()
            }
            target == "settings" -> {
                screen = "settings"
                renderSettings()
            }
            target == "updates" -> {
                screen = "updates"
                renderUpdates()
            }
            else -> {
                screen = "home"
                renderHome(fetch = true)
            }
        }
        updateHeader()
    }

    private fun updateHeader() {
        titleView.text = when (screen) {
            "home" -> "Bingwa"
            "checklist" -> "Setup checklist"
            "device" -> "Executor & pairing"
            "plans" -> "Data plans"
            "lines" -> "SIM lines"
            "console" -> "USSD console"
            "profile" -> "Profile"
            "settings" -> "App settings"
            "updates" -> "Updates"
            "web" -> when (webRoute) {
                "/login" -> "Sign in"
                "/signup" -> "Create account"
                "/seller/dashboard" -> "Online store"
                "/seller/subscription" -> "Subscription"
                "/seller/plans" -> "Data plans"
                "/seller/till" -> "Till & payments"
                "/seller/shop" -> "Your shop"
                "/seller/orders" -> "Orders"
                "/seller/billing" -> "Billing"
                "/seller/devices" -> "Executor phones"
                "/seller/profile" -> "Profile"
                else -> "Bingwa"
            }
            else -> "Bingwa"
        }
        subtitleView.text = status?.storefrontName?.takeIf { it.isNotBlank() } ?: "USSD Automation"
    }

    private fun setScreen(view: View) {
        screenHost.removeAllViews()
        screenHost.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun page(build: LinearLayout.() -> Unit): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(28))
            build()
        }
        // Phase 29 — sellers could not tell these pages scrolled: the
        // scrollbar faded out and nothing hinted at more below. Keep the
        // scrollbar visible and show a "Scroll for more" pill while the
        // page is at the top with more below it; it hides once the
        // seller starts scrolling.
        val scroll = ScrollView(this).apply {
            addView(box)
            isVerticalScrollBarEnabled = true
            isScrollbarFadingEnabled = false
        }
        val hint = Ui.text(this, "↓  Scroll for more", 11.5f, Ui.MUTED, bold = true).apply {
            background = Ui.rounded(this@MainActivity, Ui.CARD_ALT, 999, Ui.BORDER)
            setPadding(dp(14), dp(7), dp(14), dp(7))
            visibility = View.GONE
            isClickable = false
        }
        val frame = FrameLayout(this).apply {
            addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(hint, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(12)
            })
        }
        scroll.setOnScrollChangeListener { _, _, scrollY, _, _ ->
            hint.visibility = if (scroll.canScrollVertically(1) && scrollY <= dp(8)) View.VISIBLE else View.GONE
        }
        scroll.post {
            hint.visibility = if (scroll.canScrollVertically(1)) View.VISIBLE else View.GONE
        }
        return frame
    }

    // ----------------------------------------------------------------- home

    private fun renderHome(fetch: Boolean) {
        setScreen(page {
            addView(homeBanner())
            addView(Ui.sectionLabel(this@MainActivity, "Line"))
            addView(lineCard(), cardParams())
            addView(Ui.sectionLabel(this@MainActivity, "Executor"))
            addView(executorCard(), cardParams())
            addView(Ui.sectionLabel(this@MainActivity, "Shortcuts"))
            addView(shortcutGrid(), cardParams())
            addView(Ui.sectionLabel(this@MainActivity, "Recent"))
            addView(recentCard(), cardParams())
        })
        if (fetch && api.isConfigured) refreshStatus()
        updateHeader()
    }

    private fun cardParams(): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(2)
        }

    private fun homeBanner(): View {
        val batteryLimited = !isIgnoringBatteryOptimizations()
        val banner = when {
            api.baseUrl.isBlank() -> bannerCard(
                "Bingwa address missing",
                "This build has no platform address yet.",
                Ui.DANGER,
                "Set address",
            ) { showAddressDialog() }
            !hasSession() -> bannerCard(
                "Sign in to Bingwa",
                "Sign in to manage your plans, orders and executor phone.",
                Ui.GOLD,
                "Sign in",
            ) { show("web:/login") }
            !api.isConfigured -> bannerCard(
                "Pair this phone",
                "Get a pairing token from the Bingwa website, then paste it in the app.",
                Ui.GOLD,
                "Set up",
            ) { show("device") }
            !ussd.isAccessibilityEnabled() -> bannerCard(
                "Accessibility is off — sales will fail",
                "Bingwa needs the accessibility service to read USSD results.",
                Ui.DANGER,
                "Turn on",
            ) { promptAccessibility() }
            // Phase 17: automation paused from the website Profile page.
            // Shown before the subscription banner: a paused shop stays
            // paused even with an active plan, until the seller resumes it.
            status?.automationPaused == true -> bannerCard(
                "Automation paused",
                "You paused automation on the website — USSD and Bulk SMS are off until you resume it on your Profile page.",
                Ui.GOLD,
                "Open website",
            ) { show("web:/seller/profile") }
            // Phase 12: the server reports no active plan and no tokens.
            status?.ussdAccess?.canUseUssd == false -> bannerCard(
                "Subscription required",
                "USSD automation is paused — subscribe or buy tokens to sell again.",
                Ui.GOLD,
                "Subscribe",
            ) { show("web:/seller/subscription") }
            statusError != null -> bannerCard(
                "Cannot reach Bingwa",
                statusError ?: "Check your connection and try again.",
                Ui.DANGER,
                "Retry",
            ) { refreshStatus() }
            // Automatic update check found a newer published build: alert
            // on the home screen (the check itself never downloads).
            updateApkUrl != null -> bannerCard(
                "Update available",
                updateMessage ?: "A new Bingwa build is ready to install.",
                Ui.GOLD,
                "Download update",
            ) { show("updates") }
            else -> bannerCard(
                "Ready to sell",
                "The executor is polling for paid orders.",
                Ui.GREEN,
                "Refresh",
            ) { refreshStatus() }
        }
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(banner)
        if (batteryLimited) {
            column.addView(bannerCard(
                "Battery optimisation may stop the executor",
                "Allow no battery limits so Bingwa keeps working with the screen off.",
                Ui.WARN,
                "Fix",
            ) { requestIgnoreBatteryOptimizations() }, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) })
        }
        return column
    }

    private fun bannerCard(title: String, body: String, tone: Int, actionLabel: String, onAction: () -> Unit): View {
        val card = Ui.card(this).apply { background = Ui.rounded(this@MainActivity, Ui.CARD, 18, tone) }
        val row = Ui.row(this)
        val dot = View(this).apply { background = Ui.rounded(this@MainActivity, tone, 999) }
        row.addView(dot, LinearLayout.LayoutParams(dp(8), dp(8)))

        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(Ui.text(this, title, 13.5f, tone, bold = true))
        column.addView(Ui.text(this, body, 12f, Ui.MUTED))
        row.addView(column, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(12) })

        val button = Ui.action(this, actionLabel, tone, if (tone == Ui.DANGER) Color.WHITE else Color.parseColor("#07110C")).apply {
            textSize = 12f
            minHeight = dp(38)
            minWidth = 0
            setPadding(dp(12), 0, dp(12), 0)
        }
        button.setOnClickListener { onAction() }
        row.addView(button, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            leftMargin = dp(8)
        })
        card.addView(row)
        return card
    }

    private fun lineCard(): View {
        val card = Ui.card(this)
        if (!lines.hasPhonePermission()) {
            card.addView(Ui.text(this, "Phone access needed", 15f, Ui.TEXT, bold = true))
            card.addView(Ui.text(this, "Allow phone access so Bingwa can list this phone's SIM lines and read the number.", 12.5f, Ui.MUTED))
            card.addView(Ui.action(this, "Allow phone access").apply {
                setOnClickListener { requestPhonePermissions() }
            }, buttonParams())
            return card
        }
        val label = lines.selectedLabel ?: "No line selected"
        card.addView(Ui.text(this, label, 16f, Ui.TEXT, bold = true))
        val number = lines.ownNumber ?: lines.list().firstOrNull { it.slotIndex == lines.selectedSlot }?.number
        card.addView(Ui.text(
            this,
            number?.let(PhoneNumbers::pretty) ?: "Choose the line that should dial USSD.",
            12.5f,
            Ui.MUTED,
        ))
        card.addView(Ui.action(this, if (lines.selectedSlot >= 0) "Change line" else "Choose line", Ui.CARD_ALT, Ui.TEXT).apply {
            setOnClickListener { show("lines") }
        }, buttonParams())
        return card
    }

    private fun executorCard(): View {
        val card = Ui.card(this)
        val snapshot = status
        card.addView(Ui.text(this, snapshot?.storefrontName ?: "Not connected", 16f, Ui.TEXT, bold = true))
        card.addView(Ui.text(
            this,
            snapshot?.deviceLabel?.takeIf { it.isNotBlank() } ?: "Pair this phone from Executor & pairing",
            12.5f,
            Ui.MUTED,
        ))
        val stats = Ui.row(this)
        stats.addView(statBlock("Pending", snapshot?.pending ?: 0, Ui.GOLD))
        stats.addView(statBlock("Fulfilled", snapshot?.delivered ?: 0, Ui.GREEN))
        stats.addView(statBlock("Failed", snapshot?.failed ?: 0, Ui.DANGER))
        card.addView(stats, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(14)
        })
        // Phase 29 — tokens are the seller's balance: show them big and
        // tappable, instead of a small grey line. The server sends the
        // available-vs-held split with the device status, so the card
        // shows what is spendable right now and what is held by jobs
        // still running.
        snapshot?.ussdAccess?.let { access ->
            val tokenCard = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = Ui.rounded(this@MainActivity, Ui.CARD_ALT, 16, if (access.canUseUssd) Ui.GREEN else Ui.DANGER)
                setPadding(dp(16), dp(14), dp(16), dp(14))
                isClickable = true
                setOnClickListener { show("web:/seller/subscription") }
            }
            val tokenRow = Ui.row(this)
            tokenRow.addView(Ui.text(
                this,
                access.tokenBalance.toString(),
                30f,
                if (access.canUseUssd) Ui.GREEN else Ui.DANGER,
                bold = true,
            ))
            val tokenLabel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            tokenLabel.addView(Ui.text(this, "USSD tokens", 13f, Ui.TEXT, bold = true))
            tokenLabel.addView(Ui.text(
                this,
                if (access.activeSubscriptionExpiresAt != null) "Subscription active"
                else if (access.canUseUssd) "in balance · ${access.availableTokens} available" + if (access.reservedTokens > 0) " · ${access.reservedTokens} held" else ""
                else "USSD is paused",
                11.5f,
                Ui.MUTED,
            ))
            tokenRow.addView(tokenLabel, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(12) })
            tokenRow.addView(Ui.text(this, "›", 20f, Ui.MUTED))
            tokenCard.addView(tokenRow)
            tokenCard.addView(Ui.text(
                this,
                if (access.canUseUssd) "1 token = 1 USSD execution. Tap for available vs held, and to buy more."
                else "Subscribe or buy tokens to sell again. Tap to open Subscription.",
                11.5f,
                Ui.MUTED,
            ).apply { setPadding(0, dp(8), 0, 0) })
            card.addView(tokenCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(14)
            })
        }
        val footer = Ui.row(this)
        val detail = when {
            !api.isConfigured -> "Not paired yet"
            statusError != null -> statusError ?: "Unreachable"
            lastChecked != null -> "Checked $lastChecked"
            else -> "Checking…"
        }
        footer.addView(Ui.text(this, detail, 11.5f, if (statusError != null) Ui.DANGER else Ui.MUTED), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        footer.addView(Ui.small(this, "Refresh") { refreshStatus() })
        card.addView(footer, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(12)
        })
        return card
    }

    private fun statBlock(label: String, value: Int, tone: Int): View {
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(Ui.text(this, value.toString(), 22f, tone, bold = true))
        column.addView(Ui.text(this, label, 10.5f, Ui.MUTED).apply { letterSpacing = 0.08f })
        return column.apply { layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }
    }

    private fun shortcutGrid(): View {
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(shortcutRow("Setup checklist" to "checklist", "USSD console" to "console"))
        column.addView(shortcutRow("SIM lines" to "lines", "Open store" to "web:/seller/dashboard"))
        return column
    }

    private fun shortcutRow(vararg items: Pair<String, String>): View {
        val row = Ui.row(this)
        items.forEach { (label, target) ->
            val button = Ui.action(this, label, Ui.CARD_ALT, Ui.TEXT).apply {
                textSize = 13f
                minHeight = dp(48)
                setOnClickListener { show(target) }
            }
            row.addView(button, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(dp(2), dp(4), dp(2), dp(2))
            })
        }
        return row
    }

    private fun recentCard(): View {
        val card = Ui.card(this)
        val items = status?.recent.orEmpty()
        if (items.isEmpty()) {
            card.addView(Ui.text(this, "No fulfilment attempts yet", 14f, Ui.TEXT, bold = true))
            card.addView(Ui.text(this, "Paid orders appear here after the executor dials their USSD code.", 12.5f, Ui.MUTED))
            return card
        }
        items.forEachIndexed { index, attempt ->
            if (index > 0) card.addView(Ui.divider(this), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply {
                topMargin = dp(10)
                bottomMargin = dp(10)
            })
            val row = Ui.row(this)
            val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            column.addView(Ui.text(this, attempt.orderReference, 13f, Ui.TEXT, bold = true, mono = true))
            column.addView(Ui.text(this, relativeTime(attempt.updatedAt), 11f, Ui.MUTED))
            row.addView(column, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Ui.pill(this, attempt.status, statusTone(attempt.status), statusPillBackground(attempt.status)))
            card.addView(row)
        }
        return card
    }

    // ------------------------------------------------------------ checklist

    private fun renderChecklist() {
        val checks = listOf(
            Check(
                "Seller account",
                if (hasSession()) "Signed in to Bingwa." else "Sign in to your seller account.",
                hasSession(),
            ) { show("web:/login") },
            Check(
                "Phone pairing",
                when {
                    tokenRejected -> "The server rejected the saved token. Generate a new one and replace it."
                    api.isConfigured -> "The pairing token is saved."
                    else -> "Generate a token on the website, then paste it on Pair phone."
                },
                api.isConfigured && !tokenRejected,
            ) { show("device") },
            Check(
                "Accessibility for USSD",
                if (ussd.isAccessibilityEnabled()) "Bingwa can read USSD dialogs." else "Android switches it off after some updates.",
                ussd.isAccessibilityEnabled(),
            ) { promptAccessibility() },
            Check(
                "SIM line selected",
                lines.selectedLabel?.let { "$it will dial USSD." } ?: "Pick the line that should dial USSD.",
                lines.selectedSlot >= 0,
            ) { show("lines") },
            Check(
                "Battery unrestricted",
                if (isIgnoringBatteryOptimizations()) "Bingwa can keep working with the screen off." else "Allow no battery limits so the executor keeps polling.",
                isIgnoringBatteryOptimizations(),
            ) { requestIgnoreBatteryOptimizations() },
            Check(
                "Notifications allowed",
                if (notificationsAllowed()) "Executor progress is visible." else "Allow notifications so you can see executor progress.",
                notificationsAllowed(),
            ) { openNotificationSettings() },
            Check(
                "Server reachable",
                when {
                    api.baseUrl.isBlank() -> "This build has no Bingwa address."
                    !api.isConfigured -> "Pair this phone first."
                    statusError != null -> statusError ?: "Could not reach the server."
                    status != null -> "Connected to ${status?.storefrontName ?: "your shop"}."
                    else -> "Tap refresh to check the connection."
                },
                api.isConfigured && status != null && statusError == null,
            ) { refreshStatus() },
        )
        val done = checks.count { it.ok }
        setScreen(page {
            val summary = Ui.card(this@MainActivity).apply {
                background = Ui.rounded(this@MainActivity, Ui.CARD, 20, if (done == checks.size) Ui.GREEN else Ui.BORDER)
            }
            summary.addView(Ui.text(this@MainActivity, if (done == checks.size) "Ready to sell" else "$done of ${checks.size} checks done", 18f, if (done == checks.size) Ui.GREEN else Ui.TEXT, bold = true))
            summary.addView(Ui.text(this@MainActivity, "Payments are only sold automatically when every check passes.", 12.5f, Ui.MUTED))
            addView(summary)
            checks.forEach { check ->
                addView(checkRow(check), LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(10) })
            }
        })
        if (api.isConfigured && status == null && statusError == null) refreshStatus()
        updateHeader()
    }

    private data class Check(
        val title: String,
        val body: String,
        val ok: Boolean,
        val fix: () -> Unit,
    )

    private fun checkRow(check: Check): View {
        val card = Ui.card(this)
        val row = Ui.row(this)
        val badge = Ui.text(
            this,
            if (check.ok) "✓" else "✕",
            13f,
            if (check.ok) Color.parseColor("#07110C") else Color.WHITE,
            bold = true,
        ).apply {
            gravity = Gravity.CENTER
            background = Ui.rounded(this@MainActivity, if (check.ok) Ui.GREEN else Ui.DANGER, 999)
        }
        row.addView(badge, LinearLayout.LayoutParams(dp(26), dp(26)))
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(Ui.text(this, check.title, 14f, Ui.TEXT, bold = true))
        column.addView(Ui.text(this, check.body, 12f, Ui.MUTED))
        row.addView(column, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(12) })
        if (!check.ok) {
            val fix = Ui.action(this, "Fix", Ui.CARD_ALT, Ui.TEXT).apply {
                textSize = 12f
                minHeight = dp(36)
                minWidth = 0
                setPadding(dp(14), 0, dp(14), 0)
                setOnClickListener { check.fix() }
            }
            row.addView(fix, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                leftMargin = dp(8)
            })
        }
        card.addView(row)
        return card
    }

    // --------------------------------------------------------------- device

    private fun renderDevice() {
        setScreen(page {
            val intro = Ui.card(this@MainActivity).apply { background = Ui.rounded(this@MainActivity, Ui.CARD, 20, Ui.BORDER) }
            intro.addView(Ui.text(this@MainActivity, "Pair this executor phone", 17f, Ui.TEXT, bold = true))
            intro.addView(Ui.text(
                this@MainActivity,
                "Pairing starts on the Bingwa website. Create your seller account there, generate a token on the Executor phones page, then paste it below.",
                12.5f,
                Ui.MUTED,
            ))
            intro.addView(stepLine("1", "Create your seller account on the website."))
            intro.addView(stepLine("2", "Open Executor phones and generate a pairing token."))
            intro.addView(stepLine("3", "Copy the token, come back here and paste it below."))
            if (hasSession()) {
                intro.addView(Ui.action(this@MainActivity, "Get a pairing token").apply {
                    setOnClickListener { openAccount("web:/seller/devices") }
                }, buttonParams())
            } else {
                val account = Ui.row(this@MainActivity)
                account.addView(Ui.action(this@MainActivity, "Create account").apply {
                    setOnClickListener { openAccount("web:/signup") }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(4) })
                account.addView(Ui.action(this@MainActivity, "Sign in", Ui.CARD_ALT, Ui.TEXT).apply {
                    setOnClickListener { openAccount("web:/login") }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(4) })
                intro.addView(account, buttonParams())
            }
            addView(intro)

            if (api.baseUrl.isBlank()) {
                val missing = Ui.card(this@MainActivity).apply {
                    background = Ui.rounded(this@MainActivity, Ui.CARD, 20, Ui.DANGER)
                }
                missing.addView(Ui.text(this@MainActivity, "Bingwa address missing", 15f, Ui.DANGER, bold = true))
                missing.addView(Ui.text(this@MainActivity, "This build has no platform address, so pairing cannot start.", 12.5f, Ui.MUTED))
                missing.addView(Ui.action(this@MainActivity, "Set address", Ui.CARD_ALT, Ui.TEXT).apply {
                    setOnClickListener { showAddressDialog() }
                }, buttonParams())
                addView(missing, cardParams())
            }

            if (api.token.isNotBlank() && !pairingEditing && tokenRejected) {
                val rejected = Ui.card(this@MainActivity).apply {
                    background = Ui.rounded(this@MainActivity, Ui.CARD, 20, Ui.DANGER)
                }
                rejected.addView(Ui.text(this@MainActivity, "This phone's token was rejected", 15f, Ui.DANGER, bold = true))
                rejected.addView(Ui.text(
                    this@MainActivity,
                    "The server does not recognise the saved token any more — it was revoked on the website, or this phone was pointed at a different Bingwa server. The token is kept on this phone. Generate a new one, then tap Edit token below and save it.",
                    12.5f,
                    Ui.MUTED,
                ))
                rejected.addView(Ui.action(this@MainActivity, "Get a new token").apply {
                    setOnClickListener { openAccount("web:/seller/devices") }
                }, buttonParams())
                addView(rejected, cardParams())
            }

            val savedToken = api.token
            if (savedToken.isNotBlank() && !pairingEditing) {
                val locked = fieldCard(this@MainActivity, "Pairing token (saved)", savedToken, "")
                locked.second.isEnabled = false
                locked.second.isFocusable = false
                locked.second.setTextColor(Ui.MUTED)
                addView(locked.first, cardParams())
                addView(Ui.text(
                    this@MainActivity,
                    "Saved on this phone. Changing or removing the token needs your fingerprint or screen lock.",
                    11.5f,
                    Ui.MUTED,
                ), cardParams())

                val actions = Ui.row(this@MainActivity)
                actions.addView(Ui.action(this@MainActivity, "Edit token", Ui.CARD_ALT, Ui.TEXT).apply {
                    setOnClickListener {
                        requireDeviceAuth("Confirm it's you to change the pairing token.") {
                            pairingEditing = true
                            pairingNotice = "Token unlocked. Enter the new token and save."
                            pairingNoticeOk = true
                            renderDevice()
                        }
                    }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(4) })
                actions.addView(Ui.action(this@MainActivity, "Remove", Ui.DANGER, Color.WHITE).apply {
                    setOnClickListener {
                        requireDeviceAuth("Confirm it's you to remove the pairing token.") {
                            api.clearCredentials()
                            ExecutorService.stop(this@MainActivity)
                            status = null
                            statusError = null
                            tokenRejected = false
                            pairingEditing = false
                            pairingNotice = "Pairing token removed. This phone stops dialling until you pair it again."
                            pairingNoticeOk = false
                            renderDevice()
                        }
                    }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(4) })
                addView(actions, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(10)
                })
            } else {
                val tokenInput = fieldCard(
                    this@MainActivity,
                    "Pairing token",
                    api.token,
                    "bwd_…",
                )
                addView(tokenInput.first, cardParams())

                val statusText = Ui.text(this@MainActivity, statusSummary(), 12f, if (statusError != null) Ui.DANGER else Ui.MUTED)
                addView(statusText, cardParams())

                val save = Ui.action(this@MainActivity, "Save and start executor").apply {
                    setOnClickListener {
                        val token = tokenInput.second.text.toString().trim()
                        if (api.baseUrl.isBlank()) {
                            statusText.text = "This build has no Bingwa address. Set one first."
                            statusText.setTextColor(Ui.DANGER)
                            return@setOnClickListener
                        }
                        if (token.isBlank()) {
                            statusText.text = "Paste the pairing token from Executor phones."
                            statusText.setTextColor(Ui.DANGER)
                            return@setOnClickListener
                        }
                        api.token = token
                        ExecutorService.start(this@MainActivity)
                        pairingEditing = false
                        tokenRejected = false
                        pairingNotice = "Saved. Executor is running and will check for orders."
                        pairingNoticeOk = true
                        refreshStatus()
                        renderDevice()
                        if (!ussd.isAccessibilityEnabled()) promptAccessibility()
                    }
                }
                addView(save, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(16)
                })
                if (pairingEditing) {
                    addView(Ui.action(this@MainActivity, "Cancel", Ui.CARD_ALT, Ui.TEXT).apply {
                        setOnClickListener {
                            pairingEditing = false
                            pairingNotice = null
                            renderDevice()
                        }
                    }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                        topMargin = dp(8)
                    })
                }
            }

            pairingNotice?.let { notice ->
                addView(Ui.text(this@MainActivity, notice, 12.5f, if (pairingNoticeOk) Ui.GREEN else Ui.DANGER, bold = true), cardParams())
            }
            addView(Ui.text(this@MainActivity, "The token stays on this phone, including after an app update. Uninstalling the app, clearing its storage or tapping Remove deletes it — generate a new token after that.", 11f, Ui.MUTED), cardParams())

            // Phase 13 — Contacts sync. The website asks for a sync from the
            // Customers page; this phone reads its contacts and sends names
            // + numbers to the server so buyers get names.
            val contactsCard = Ui.card(this@MainActivity)
            contactsCard.addView(Ui.text(this@MainActivity, "Contacts sync", 15f, Ui.TEXT, bold = true))
            contactsCard.addView(Ui.text(
                this@MainActivity,
                "Matches the names in this phone's contacts to the customers who bought from your shop.",
                12.5f,
                Ui.MUTED,
            ))
            val lastSynced = status?.contactsLastSyncedAt
            contactsCard.addView(Ui.text(
                this@MainActivity,
                if (lastSynced != null) "Last synced: $lastSynced" else "Contacts have not been synced yet.",
                12.5f,
                Ui.MUTED,
            ))
            if (!hasContactsPermission()) {
                contactsCard.addView(Ui.text(this@MainActivity, "Contacts access needed to read names.", 12.5f, Ui.MUTED))
                contactsCard.addView(Ui.action(this@MainActivity, "Allow contacts access").apply {
                    setOnClickListener { requestContactsPermission() }
                }, buttonParams())
            } else {
                contactsCard.addView(Ui.action(this@MainActivity, if (contactsSyncing) "Syncing…" else "Sync contacts now").apply {
                    isEnabled = !contactsSyncing
                    setOnClickListener { syncContactsNow() }
                }, buttonParams())
            }
            contactsSyncMessage?.let { message ->
                contactsCard.addView(Ui.text(this@MainActivity, message, 12.5f, if (contactsSyncMessageOk) Ui.GREEN else Ui.DANGER, bold = true))
            }
            addView(contactsCard, cardParams())

            addView(Ui.sectionLabel(this@MainActivity, "Permissions"))
            addView(permissionRow("CALL_PHONE", checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED) { requestStartupPermissions() })
            addView(permissionRow("READ_PHONE_STATE", lines.hasPhonePermission()) { requestPhonePermissions() })
            addView(permissionRow("READ_CONTACTS", hasContactsPermission()) { requestContactsPermission() })
            // Phase 14 — Bulk SMS sends campaign messages from this phone via
            // SmsManager. Without it the executor reports every recipient
            // FAILED and the website shows the reason.
            addView(permissionRow("SEND_SMS", hasSmsPermission()) { requestSmsPermission() })
            // Phase 49 — M-PESA inbox sync + OFFERS auto-reply.
            addView(permissionRow("READ_SMS", hasReadSmsPermission()) { requestSmsReadPermissions() })
            addView(permissionRow("RECEIVE_SMS", hasReceiveSmsPermission()) { requestSmsReadPermissions() })
            addView(permissionRow("Accessibility service", ussd.isAccessibilityEnabled()) { promptAccessibility() })
        })
        updateHeader()
    }

    private fun stepLine(number: String, text: String): View {
        val row = Ui.row(this)
        val badge = Ui.text(this, number, 11f, Ui.GOLD, bold = true).apply {
            gravity = Gravity.CENTER
            background = Ui.rounded(this@MainActivity, Color.parseColor("#2A2213"), 999)
        }
        row.addView(badge, LinearLayout.LayoutParams(dp(22), dp(22)))
        row.addView(
            Ui.text(this, text, 12.5f, Ui.MUTED),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(10) },
        )
        return row.apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
    }

    private fun fieldCard(context: Context, label: String, value: String, hint: String): Pair<View, EditText> {
        val card = Ui.card(context)
        card.addView(Ui.text(context, label, 12f, Ui.MUTED, bold = true))
        val edit = EditText(context).apply {
            setText(value)
            this.hint = hint
            setTextColor(Ui.TEXT)
            setHintTextColor(Ui.MUTED)
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            background = Ui.rounded(context, Ui.CARD_ALT, 14, Ui.BORDER)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setSingleLine(true)
        }
        card.addView(edit, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(8)
        })
        return card to edit
    }

    private fun permissionRow(label: String, granted: Boolean, fix: () -> Unit): View {
        val card = Ui.card(this, 14)
        val row = Ui.row(this)
        row.addView(Ui.text(this, if (granted) "✓" else "✕", 12f, if (granted) Ui.GREEN else Ui.DANGER, bold = true))
        row.addView(Ui.text(this, label, 13f, Ui.TEXT), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(10) })
        if (!granted) row.addView(Ui.small(this, "Fix") { fix() })
        card.addView(row)
        return card.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(8)
            }
        }
    }

    private fun statusSummary(): String = when {
        !api.isConfigured -> "Not paired yet."
        statusError != null -> statusError ?: "Could not reach the server."
        status != null -> "Connected to ${status?.storefrontName ?: "your shop"}${lastChecked?.let { " · checked $it" }.orEmpty()}."
        else -> "Checking the connection…"
    }

    // ---------------------------------------------------------------- lines

    private fun renderLines() {
        val sims = lines.list()
        setScreen(page {
            addView(Ui.text(this@MainActivity, "USSD runs on the line you pick here. The executor still follows each plan's SIM choice when that SIM is present.", 12.5f, Ui.MUTED).apply {
                setPadding(dp(4), dp(4), dp(4), dp(12))
            })

            if (!lines.hasPhonePermission()) {
                val card = Ui.card(this@MainActivity)
                card.addView(Ui.text(this@MainActivity, "Phone access needed", 15f, Ui.TEXT, bold = true))
                card.addView(Ui.text(this@MainActivity, "Android only reveals SIM lines and numbers to apps with phone permission.", 12.5f, Ui.MUTED))
                card.addView(Ui.action(this@MainActivity, "Allow phone access").apply {
                    setOnClickListener { requestPhonePermissions() }
                }, buttonParams())
                addView(card)
            } else if (sims.isEmpty()) {
                val card = Ui.card(this@MainActivity)
                card.addView(Ui.text(this@MainActivity, "No active SIM detected", 15f, Ui.TEXT, bold = true))
                card.addView(Ui.text(this@MainActivity, "Insert a SIM, wait for network signal, then refresh.", 12.5f, Ui.MUTED))
                card.addView(Ui.action(this@MainActivity, "Refresh", Ui.CARD_ALT, Ui.TEXT).apply {
                    setOnClickListener { renderLines() }
                }, buttonParams())
                addView(card)
            } else {
                sims.forEach { line ->
                    addView(lineRow(line), LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(8) })
                }
            }

            addView(Ui.sectionLabel(this@MainActivity, "Read this line's number"))
            val readCard = Ui.card(this@MainActivity)
            readCard.addView(Ui.text(this@MainActivity, "USSD menus differ by carrier. *100# and *100*4*1*1# are common ways to show your own number — try the one your line answers.", 12.5f, Ui.MUTED))
            val codeInput = EditText(this@MainActivity).apply {
                setText(prefs.getString(KEY_READ_CODE, "*100#") ?: "*100#")
                setTextColor(Ui.TEXT)
                setHintTextColor(Ui.MUTED)
                hint = "*100#"
                inputType = android.text.InputType.TYPE_CLASS_PHONE
                background = Ui.rounded(this@MainActivity, Ui.CARD_ALT, 14, Ui.BORDER)
                setPadding(dp(14), dp(12), dp(14), dp(12))
                setSingleLine(true)
            }
            readCard.addView(codeInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(12)
            })
            val run = Ui.action(this@MainActivity, "Dial on ${lines.selectedLabel ?: "SIM 1"}").apply {
                setOnClickListener {
                    val code = codeInput.text.toString().trim()
                    if (!UssdCode.isValid(code)) {
                        lineResult = "That is not a USSD code. Use the full code, for example *100#."
                        lineResultOk = false
                        renderLines()
                        return@setOnClickListener
                    }
                    prefs.edit().putString(KEY_READ_CODE, code).apply()
                    lineResult = "Dialling $code…"
                    lineResultOk = true
                    renderLines()
                    runOnSelectedLine(code) { result -> handleLineResult(result) }
                }
            }
            readCard.addView(run, buttonParams())
            lineResult?.let { result ->
                readCard.addView(Ui.text(this@MainActivity, result, 12.5f, if (lineResultOk) Ui.TEXT else Ui.DANGER), cardParams())
            }
            lines.ownNumber?.let { number ->
                readCard.addView(Ui.text(this@MainActivity, "Saved number: ${PhoneNumbers.pretty(number)}", 12.5f, Ui.GREEN))
            }
            addView(readCard)

            addView(Ui.text(this@MainActivity, "The number is saved on this phone. When the executor is paired it is also shown to your seller dashboard.", 11f, Ui.MUTED).apply {
                setPadding(dp(4), dp(12), dp(4), 0)
            })
        })
        updateHeader()
    }

    private fun lineRow(line: SimLine): View {
        val selected = lines.selectedSlot == line.slotIndex
        val card = Ui.card(this).apply {
            background = Ui.rounded(this@MainActivity, Ui.CARD, 18, if (selected) Ui.GREEN else Ui.BORDER)
            isClickable = true
            setOnClickListener {
                lines.select(line)
                lineResult = null
                renderLines()
            }
        }
        val row = Ui.row(this)
        val mark = Ui.text(this, if (selected) "●" else "○", 14f, if (selected) Ui.GREEN else Ui.MUTED, bold = true)
        row.addView(mark, LinearLayout.LayoutParams(dp(24), ViewGroup.LayoutParams.WRAP_CONTENT))
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(Ui.text(this, line.title, 14f, Ui.TEXT, bold = true))
        column.addView(Ui.text(this, PhoneNumbers.describe(line), 12f, Ui.MUTED))
        row.addView(column, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (selected) row.addView(Ui.pill(this, "USSD line", Color.parseColor("#07110C"), Ui.GREEN))
        card.addView(row)
        return card
    }

    private fun handleLineResult(result: UssdResult) {
        val message = when (result) {
            is UssdResult.Success -> result.message
            is UssdResult.Failure -> result.message
            // A menu is a reply the number reader did not expect: show
            // the screen so the seller can see where the code stopped.
            is UssdResult.Menu -> result.message
            is UssdResult.Unknown -> result.message
        }
        val number = PhoneNumbers.find(message)
        lineResultOk = result is UssdResult.Success || number != null
        lineResult = message
        if (number != null) {
            lines.saveNumber(number)
            if (api.isConfigured && api.token.isNotBlank()) {
                val label = lines.selectedLabel
                scope.launch {
                    withContext(Dispatchers.IO) {
                        runCatching { api.reportLine(number, label) }
                    }
                }
            }
        }
        if (screen == "lines") renderLines()
    }

    private fun runOnSelectedLine(code: String, onResult: (UssdResult) -> Unit) {
        if (!ussd.isAccessibilityEnabled()) {
            onResult(UssdResult.Failure("Enable the Bingwa accessibility service first, then try again."))
            return
        }
        if (!UssdAccessibilityService.ensureEnabled()) {
            onResult(UssdResult.Failure("Another USSD session is still running. Give it a few seconds, then try again."))
            return
        }
        val slot = if (lines.selectedSlot >= 0) lines.selectedSlot else 0
        scope.launch {
            val result = withContext(Dispatchers.Default) { ussd.run(code, slot, 30_000) }
            onResult(result)
        }
    }

    // -------------------------------------------------------------- console

    private fun renderConsole() {
        // Phase 12: Quick Dial is disabled while the seller has no active
        // plan and no tokens. The server also returns no jobs in that
        // state, so this is the on-device half of the same gate.
        val access = status?.ussdAccess
        if (access != null && !access.canUseUssd) {
            setScreen(page {
                val card = Ui.card(this@MainActivity)
                card.addView(Ui.text(this@MainActivity, "Subscription required", 16f, Ui.TEXT, bold = true))
                card.addView(Ui.text(this@MainActivity, "Quick Dial is disabled until you subscribe. Buy a daily, weekly or monthly plan, or a token pack — USSD runs again as soon as payment is confirmed.", 12.5f, Ui.MUTED))
                card.addView(Ui.action(this@MainActivity, "Subscribe").apply {
                    setOnClickListener { show("web:/seller/subscription") }
                }, buttonParams())
                addView(card)
            })
            updateHeader()
            return
        }
        if (access == null && api.isConfigured) refreshStatus()
        setScreen(page {
            val card = Ui.card(this@MainActivity)
            card.addView(Ui.text(this@MainActivity, "Send a USSD code", 16f, Ui.TEXT, bold = true))
            card.addView(Ui.text(this@MainActivity, "The dialog is read automatically and closed. Nothing is bought by this screen.", 12.5f, Ui.MUTED))
            val codeInput = EditText(this@MainActivity).apply {
                setText(prefs.getString(KEY_CONSOLE_CODE, "*100#") ?: "*100#")
                setTextColor(Ui.TEXT)
                setHintTextColor(Ui.MUTED)
                hint = "*100#"
                inputType = android.text.InputType.TYPE_CLASS_PHONE
                background = Ui.rounded(this@MainActivity, Ui.CARD_ALT, 14, Ui.BORDER)
                setPadding(dp(14), dp(12), dp(14), dp(12))
                setSingleLine(true)
            }
            card.addView(codeInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(12)
            })
            card.addView(Ui.action(this@MainActivity, "Dial on ${lines.selectedLabel ?: "SIM 1"}").apply {
                setOnClickListener {
                    val code = codeInput.text.toString().trim()
                    if (!UssdCode.isValid(code)) {
                        consoleResult = "That is not a USSD code. Use the full code, for example *100#."
                        consoleResultOk = false
                        renderConsole()
                        return@setOnClickListener
                    }
                    prefs.edit().putString(KEY_CONSOLE_CODE, code).apply()
                    consoleResult = "Dialling $code…"
                    consoleResultOk = true
                    consoleTranscript = emptyList()
                    renderConsole()
                    runOnSelectedLine(code) { result -> handleConsoleResult(result) }
                }
            }, buttonParams())
            addView(card)

            consoleResult?.let { result ->
                addView(Ui.sectionLabel(this@MainActivity, "Response"))
                val output = Ui.card(this@MainActivity)
                output.addView(Ui.text(this@MainActivity, result, 12.5f, if (consoleResultOk) Ui.TEXT else Ui.DANGER, mono = true))
                val number = PhoneNumbers.find(result)
                if (number != null) {
                    output.addView(Ui.text(this@MainActivity, "Detected number: ${PhoneNumbers.pretty(number)}", 12.5f, Ui.GREEN, bold = true))
                    output.addView(Ui.action(this@MainActivity, "Save as my number", Ui.CARD_ALT, Ui.TEXT).apply {
                        setOnClickListener {
                            lines.saveNumber(number)
                            if (api.isConfigured && api.token.isNotBlank()) {
                                val label = lines.selectedLabel
                                scope.launch { withContext(Dispatchers.IO) { runCatching { api.reportLine(number, label) } } }
                            }
                            consoleResult = "$result\n\nSaved ${PhoneNumbers.pretty(number)} as this line's number."
                            consoleResultOk = true
                            renderConsole()
                        }
                    }, buttonParams())
                }
                addView(output)
            }

            // Phase 29 — every screen the network showed during the dial,
            // in order. When a chained code fails, the screen it stopped
            // on is here instead of being lost.
            if (consoleTranscript.isNotEmpty()) {
                addView(Ui.sectionLabel(this@MainActivity, "Screens seen"))
                consoleTranscript.forEachIndexed { index, screenText ->
                    val screenCard = Ui.card(this@MainActivity)
                    screenCard.addView(Ui.text(this@MainActivity, "Screen ${index + 1}", 11f, Ui.MUTED, bold = true))
                    screenCard.addView(Ui.text(this@MainActivity, screenText, 12.5f, Ui.TEXT, mono = true).apply {
                        setPadding(0, dp(6), 0, 0)
                    })
                    addView(screenCard, LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(8) })
                }
            }

            // Phase 29 — *180# menu test. The 250MB 24Hrs offer dials
            // *180*5*2*<number>*2*1#, and on 2026-12-11 the network
            // answered "Invalid choice" — Safaricom moves menu items, so
            // the steps in a saved code can go stale. This dials *180#
            // on its own (it buys nothing) and shows the real top menu
            // above, so the seller can read the current options. Walk it
            // by hand once as well: dial *180#, write down the number for
            // the data/bundle list, then for "buy for another number",
            // then for the 250MB 24Hrs bundle, then for the payment /
            // confirm step — and compare those numbers with 5 → 2 →
            // number → 2 → 1. If any differ, the offer's USSD code needs
            // the new numbers, not a guess.
            addView(Ui.sectionLabel(this@MainActivity, "Check the *180# menu"))
            val menuCard = Ui.card(this@MainActivity)
            menuCard.addView(Ui.text(this@MainActivity, "Is the offer's menu path still right?", 15f, Ui.TEXT, bold = true))
            menuCard.addView(Ui.text(
                this@MainActivity,
                "Dials *180# and shows the real menu. It buys nothing — it only reads the screen, so you can check the steps a saved offer dials.",
                12.5f,
                Ui.MUTED,
            ))
            menuCard.addView(Ui.action(this@MainActivity, "Show the *180# menu", Ui.CARD_ALT, Ui.TEXT).apply {
                setOnClickListener {
                    consoleResult = "Dialling *180#…"
                    consoleResultOk = true
                    consoleTranscript = emptyList()
                    renderConsole()
                    runOnSelectedLine("*180#") { result -> handleConsoleResult(result) }
                }
            }, buttonParams())
            addView(menuCard)

            addView(Ui.text(this@MainActivity, "Examples: *100#, *100*4*1*1#. Only run codes your carrier supports.", 11f, Ui.MUTED).apply {
                setPadding(dp(4), dp(14), dp(4), 0)
            })
        })
        updateHeader()
    }

    /** One place for console results: keeps the transcript of every screen the dial showed. */
    private fun handleConsoleResult(result: UssdResult) {
        val message = when (result) {
            is UssdResult.Success -> result.message
            is UssdResult.Failure -> result.message
            // A menu is a successful read in the console: the seller
            // asked to see the screen, and here it is.
            is UssdResult.Menu -> result.message
            is UssdResult.Unknown -> result.message
        }
        // Showing a menu counts as a read, not an error, in test mode.
        consoleResultOk = result is UssdResult.Success || result is UssdResult.Menu
        consoleResult = message
        consoleTranscript = UssdAccessibilityService.lastTranscript
        if (screen == "console") renderConsole()
    }

    // -------------------------------------------------------------- profile

    private fun renderProfile() {
        val signedIn = hasSession()
        val lineNumber = lines.ownNumber ?: lines.list().firstOrNull { it.slotIndex == lines.selectedSlot }?.number
        setScreen(page {
            addView(Ui.sectionLabel(this@MainActivity, "Seller account"))
            val account = Ui.card(this@MainActivity)
            account.addView(Ui.text(this@MainActivity, "Your shop profile", 16f, Ui.TEXT, bold = true))
            account.addView(Ui.text(
                this@MainActivity,
                if (signedIn) {
                    "You are signed in. Your shop name, contact email, notification phone and password live in your profile."
                } else {
                    "Sign in to manage your plans, orders and executor phone. New to Bingwa? Create a seller account."
                },
                12.5f,
                Ui.MUTED,
            ))
            if (signedIn) {
                account.addView(Ui.action(this@MainActivity, "Open my profile").apply {
                    setOnClickListener { openAccount("web:/seller/profile") }
                }, buttonParams())
                account.addView(Ui.action(this@MainActivity, "Sign out", Ui.CARD_ALT, Ui.TEXT).apply {
                    setOnClickListener { signOut() }
                }, buttonParams())
            } else {
                val session = Ui.row(this@MainActivity)
                session.addView(Ui.action(this@MainActivity, "Sign in", Ui.CARD_ALT, Ui.TEXT).apply {
                    setOnClickListener { openAccount("web:/login") }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(4) })
                session.addView(Ui.action(this@MainActivity, "Create account").apply {
                    setOnClickListener { openAccount("web:/signup") }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(4) })
                account.addView(session, LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(12) })
            }
            profileMessage?.let { message ->
                account.addView(Ui.text(this@MainActivity, message, 12f, if (profileMessageOk) Ui.GREEN else Ui.DANGER), cardParams())
            }
            addView(account)

            addView(Ui.sectionLabel(this@MainActivity, "This executor phone"))
            addView(detailRow("Device", "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}"), cardParams())
            addView(detailRow("Executor line", lines.selectedLabel ?: "No line chosen"), cardParams())
            addView(detailRow("Phone number", lineNumber?.let(PhoneNumbers::pretty) ?: "Not read yet"), cardParams())
            addView(detailRow("Pairing", statusSummary()), cardParams())
            addView(detailRow("App version", "v$versionName (build $versionCode)"), cardParams())

            addView(Ui.action(this@MainActivity, "Read this line's number", Ui.CARD_ALT, Ui.TEXT).apply {
                setOnClickListener { show("lines") }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(12)
            })
            addView(Ui.text(this@MainActivity, "The seller dashboard shows this phone's line and number once it is paired.", 11f, Ui.MUTED).apply {
                setPadding(dp(4), dp(12), dp(4), 0)
            })
        })
        if (screen == "profile" && api.isConfigured && status == null && statusError == null) refreshStatus()
        updateHeader()
    }

    private fun openAccount(route: String) {
        if (api.baseUrl.isBlank()) {
            showAddressDialog()
            return
        }
        show(route)
    }

    /** True when the seller pages already hold a signed-in session cookie. */
    private fun hasSession(): Boolean {
        val url = api.baseUrl
        if (url.isBlank()) return false
        val cookies = CookieManager.getInstance().getCookie(url) ?: return false
        return cookies.split(';').any { it.trim().startsWith("$SESSION_COOKIE=") }
    }

    private fun signOut() {
        val manager = CookieManager.getInstance()
        // Drop the session cookie synchronously so the next hasSession() sees the sign-out.
        manager.setCookie(api.baseUrl.trimEnd('/'), "$SESSION_COOKIE=; Max-Age=0; path=/")
        manager.removeAllCookies { manager.flush() }
        profileMessage = "Signed out. Sign in again to manage your shop."
        profileMessageOk = true
        renderProfile()
    }

    /** Hidden developer tier: the platform address is never shown in the normal screens. */
    private fun showAddressDialog() {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(6), dp(22), 0)
        }
        box.addView(Ui.text(this, "Only change this if your developer gives you a new Bingwa address.", 12.5f, Ui.MUTED))
        val input = EditText(this).apply {
            setText(api.baseUrl)
            setTextColor(Ui.TEXT)
            setHintTextColor(Ui.MUTED)
            hint = "https://…"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            background = Ui.rounded(this@MainActivity, Ui.CARD_ALT, 14, Ui.BORDER)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setSingleLine(true)
        }
        box.addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(12)
        })
        AlertDialog.Builder(this)
            .setTitle("Platform address")
            .setView(box)
            .setPositiveButton("Save") { _, _ ->
                val url = input.text.toString().trim().trimEnd('/')
                if (!com.bingwa.executor.api.DeviceApi.isAllowedPlatformUrl(url)) {
                    profileMessage = "Only Bingwa's own secure addresses are allowed (bingwa.hencill.com)."
                    profileMessageOk = false
                    Toast.makeText(this@MainActivity, profileMessage, Toast.LENGTH_LONG).show()
                    if (screen == "profile") renderProfile()
                    return@setPositiveButton
                }
                api.baseUrl = url
                profileMessage = "Platform address saved."
                profileMessageOk = true
                refreshCurrent()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun detailRow(title: String, value: String): View {
        val card = Ui.card(this, 14)
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(Ui.text(this, title, 11f, Ui.MUTED, bold = true))
        column.addView(Ui.text(this, value, 13.5f, Ui.TEXT))
        card.addView(column)
        return card
    }

    // ---------------------------------------------------------- settings

    private fun renderSettings() {
        val accessibilityOn = ussd.isAccessibilityEnabled()
        val batteryOn = isIgnoringBatteryOptimizations()
        val notificationsOn = notificationsAllowed()
        val allOn = accessibilityOn && batteryOn && notificationsOn
        setScreen(page {
            addView(Ui.sectionLabel(this@MainActivity, "Services"))
            if (allOn) {
                val ready = Ui.card(this@MainActivity).apply {
                    background = Ui.rounded(this@MainActivity, Ui.CARD, 20, Ui.GREEN)
                    isClickable = true
                    setOnClickListener { allSetDialog("Services", "All three services are on.") }
                }
                ready.addView(Ui.text(this@MainActivity, "Everything is set", 16f, Ui.GREEN, bold = true))
                ready.addView(Ui.text(
                    this@MainActivity,
                    "Accessibility, battery and notifications are all on. This phone is ready to execute USSD.",
                    12.5f,
                    Ui.MUTED,
                ))
                addView(ready)
            }
            addView(settingRow(
                "Accessibility service",
                if (accessibilityOn) "On — Bingwa can read USSD dialogs." else "Off — USSD results cannot be read.",
                !accessibilityOn,
            ) {
                if (accessibilityOn) {
                    allSetDialog("Accessibility service", "Bingwa can read USSD dialogs.")
                } else {
                    promptAccessibility()
                }
            })
            addView(settingRow(
                "Battery optimisation",
                if (batteryOn) "Unrestricted — the executor keeps polling." else "Restricted — Android may pause the executor.",
                !batteryOn,
            ) {
                if (batteryOn) {
                    allSetDialog("Battery optimisation", "The executor keeps polling with the screen off.")
                } else {
                    requestIgnoreBatteryOptimizations()
                }
            })
            addView(settingRow(
                "Notifications",
                if (notificationsOn) "On — executor progress is visible." else "Blocked — you will not see executor progress.",
                !notificationsOn,
            ) {
                if (notificationsOn) {
                    allSetDialog("Notifications", "Executor progress is visible in the notification shade.")
                } else {
                    openNotificationSettings()
                }
            })
            // Phase 23 — Automation settings, settable from anywhere.
            // These are the same Advanced Setup settings the website
            // edits: the phone reads them from the server (status) and
            // can now change them too — a change made here saves to the
            // shop and shows on the website straight away, and a change
            // made on the website is picked up here on the next refresh.
            addView(Ui.sectionLabel(this@MainActivity, "Automation settings"))
            val automation = status?.settings
            if (automation == null) {
                addView(settingRow(
                    "Automation settings",
                    if (!api.isConfigured) "Pair this phone first — settings belong to the shop it is paired to."
                    else "Not loaded yet — tap to load them from your shop.",
                    !api.isConfigured,
                ) {
                    if (api.isConfigured) {
                        Toast.makeText(this@MainActivity, "Loading settings…", Toast.LENGTH_SHORT).show()
                        refreshStatus()
                    }
                })
            } else {
                addView(settingRow("SIM to run USSDs", simSettingLabel(automation.ussdSim), false) {
                    chooseAutomationOption(
                        "SIM to run USSDs",
                        arrayOf("Auto — the line picked in the app", "SIM 1", "SIM 2"),
                        simSettingIndex(automation.ussdSim),
                    ) { which -> saveAutomationSetting(JSONObject().put("ussdSim", arrayOf("AUTO", "SIM1", "SIM2")[which])) }
                })
                addView(settingRow("Speed", speedSettingLabel(automation.speedMode), false) {
                    chooseAutomationOption(
                        "Speed",
                        arrayOf("Slow — checks every 30 seconds", "Normal — checks every 15 seconds", "Fast — checks every 8 seconds", "Ultra — checks every 5 seconds"),
                        speedSettingIndex(automation.speedMode),
                    ) { which -> saveAutomationSetting(JSONObject().put("speedMode", arrayOf("SLOW", "NORMAL", "FAST", "ULTRA")[which])) }
                })
                addView(settingRow("USSD timeout", "${automation.ussdTimeoutSeconds} seconds — how long the phone waits for a USSD dialog.", false) {
                    editAutomationNumber("USSD timeout", automation.ussdTimeoutSeconds, 10, 120, "seconds") { value ->
                        saveAutomationSetting(JSONObject().put("ussdTimeoutSeconds", value))
                    }
                })
                addView(settingRow("Delay after payment", if (automation.delayAfterPaymentSeconds == 0) "No delay — dials straight after a job is claimed." else "${automation.delayAfterPaymentSeconds} seconds — waits after claiming before dialling.", false) {
                    editAutomationNumber("Delay after payment", automation.delayAfterPaymentSeconds, 0, 300, "seconds") { value ->
                        saveAutomationSetting(JSONObject().put("delayAfterPaymentSeconds", value))
                    }
                })
                addView(settingRow("Keep screen on", if (automation.keepScreenOn) "On — the screen stays awake while the executor runs." else "Off — the screen can sleep.", false) {
                    saveAutomationSetting(JSONObject().put("keepScreenOn", !automation.keepScreenOn))
                })
                addView(settingRow("Remote Control", if (automation.remoteControl) "On — the website can change these settings." else "Off — only this phone can change them.", !automation.remoteControl) {
                    saveAutomationSetting(JSONObject().put("remoteControl", !automation.remoteControl))
                })
                addView(settingRow("Cloud Sync", if (automation.cloudSync) "On — this phone uploads permission reports and contacts." else "Off — nothing is uploaded from this phone.", !automation.cloudSync) {
                    saveAutomationSetting(JSONObject().put("cloudSync", !automation.cloudSync))
                })
                // Phase 49 — M-PESA inbox, OFFERS reply, theme, alerts.
                addView(settingRow("Sync M-PESA messages", if (automation.mpesaInboxSync) "On — payment messages from verified senders sync to M-PESA Messages." else "Off — payment messages stay on this phone only.", false) {
                    if (!automation.mpesaInboxSync && !hasReceiveSmsPermission()) requestSmsReadPermissions()
                    saveAutomationSetting(JSONObject().put("mpesaInboxSync", !automation.mpesaInboxSync))
                })
                addView(settingRow("Scan missed messages on launch", if (automation.scanMissedSmsOnLaunch) "On — opening the app checks the inbox for missed payment messages." else "Off — only messages received while the app runs are synced.", false) {
                    if (!automation.scanMissedSmsOnLaunch && !hasReadSmsPermission()) requestSmsReadPermissions()
                    saveAutomationSetting(JSONObject().put("scanMissedSmsOnLaunch", !automation.scanMissedSmsOnLaunch))
                })
                addView(settingRow("OFFERS auto-reply", if (automation.offersAutoReply) "On — a customer who texts OFFERS gets your price list (once per hour each)." else "Off — OFFERS texts get no reply.", false) {
                    if (!automation.offersAutoReply && !hasReceiveSmsPermission()) requestSmsReadPermissions()
                    saveAutomationSetting(JSONObject().put("offersAutoReply", !automation.offersAutoReply))
                })
                addView(settingRow("Theme", when (automation.theme) { "LIGHT" -> "Light"; "DARK" -> "Dark"; else -> "System — follow the phone" }, false) {
                    chooseAutomationOption(
                        "Theme",
                        arrayOf("System — follow the phone", "Light", "Dark"),
                        when (automation.theme) { "LIGHT" -> 1; "DARK" -> 2; else -> 0 },
                    ) { which -> saveAutomationSetting(JSONObject().put("theme", arrayOf("SYSTEM", "LIGHT", "DARK")[which])) }
                })
                addView(settingRow("Notify on failed", if (automation.notifyOnFailed) "On — failed jobs post a phone notification." else "Off — failures only show in the app.", false) {
                    saveAutomationSetting(JSONObject().put("notifyOnFailed", !automation.notifyOnFailed))
                })
                addView(settingRow("Vibration", if (automation.hapticFeedback) "On — the phone vibrates when a job finishes." else "Off.", false) {
                    saveAutomationSetting(JSONObject().put("hapticFeedback", !automation.hapticFeedback))
                })
            }
            // Phase 49 — local log share/clear (redacted before sharing).
            addView(Ui.sectionLabel(this@MainActivity, "Logs"))
            addView(settingRow("Share logs", "Send the executor log for support. Phone numbers are masked first.", false) {
                val share = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, "Bingwa executor log")
                    putExtra(Intent.EXTRA_TEXT, ExecutorLog.redactedText(this@MainActivity))
                }
                startActivity(Intent.createChooser(share, "Share executor log"))
            })
            addView(settingRow("Clear logs", "Delete the executor log stored on this phone.", false) {
                ExecutorLog.clear(this@MainActivity)
                Toast.makeText(this@MainActivity, "Logs cleared.", Toast.LENGTH_SHORT).show()
            })
            addView(Ui.sectionLabel(this@MainActivity, "Connection"))
            addView(settingRow(
                "Pairing",
                when {
                    tokenRejected -> "Token rejected — replace it."
                    api.isConfigured -> "This phone is paired."
                    else -> "Not paired yet."
                },
                !api.isConfigured || tokenRejected,
            ) { show("device") })
            addView(settingRow(
                "Seller account",
                if (hasSession()) "Signed in to Bingwa." else "Not signed in. Sign in to manage your shop.",
                !hasSession(),
            ) { if (hasSession()) show("profile") else openAccount("web:/login") })
            addView(settingRow("Open seller dashboard", "Till, plans, executor phones and profile.", false) { show("web:/seller/dashboard") })
            addView(Ui.sectionLabel(this@MainActivity, "This phone"))
            addView(settingRow("Android app settings", "Permissions, notifications and storage.", false) { openAppSettings() })
            addView(settingRow("App version", "v$versionName (build $versionCode)", false) {
                // Hidden tier: seven taps reveal the platform address for developers.
                versionTaps += 1
                if (versionTaps >= 7) {
                    versionTaps = 0
                    showAddressDialog()
                }
            })
        })
        updateHeader()
    }

    // ------------------------------------------------- automation settings
    // Phase 23 — the Advanced Setup settings, editable on the phone.
    // A change saves to the shop on the server (POST /api/device/settings)
    // and the website reads the same row, so both sides always agree.

    private fun simSettingLabel(value: String): String = when (value) {
        "SIM1" -> "SIM 1"
        "SIM2" -> "SIM 2"
        else -> "Auto — the line picked in the app"
    }

    private fun simSettingIndex(value: String): Int = when (value) {
        "SIM1" -> 1
        "SIM2" -> 2
        else -> 0
    }

    private fun speedSettingLabel(value: String): String = when (value) {
        "SLOW" -> "Slow — checks every 30 seconds"
        "FAST" -> "Fast — checks every 8 seconds"
        "ULTRA" -> "Ultra — checks every 5 seconds"
        else -> "Normal — checks every 15 seconds"
    }

    private fun speedSettingIndex(value: String): Int = when (value) {
        "SLOW" -> 0
        "FAST" -> 2
        "ULTRA" -> 3
        else -> 1
    }

    private fun chooseAutomationOption(title: String, options: Array<String>, current: Int, onPick: (Int) -> Unit) {
        AlertDialog.Builder(this)
            .setTitle(title)
            .setSingleChoiceItems(options, current) { dialog, which ->
                dialog.dismiss()
                onPick(which)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun editAutomationNumber(title: String, current: Int, min: Int, max: Int, unit: String, onSave: (Int) -> Unit) {
        val input = EditText(this).apply {
            setText(current.toString())
            setTextColor(Ui.TEXT)
            setHintTextColor(Ui.MUTED)
            inputType = android.text.InputType.TYPE_CLASS_NUMBER
            background = Ui.rounded(this@MainActivity, Ui.CARD_ALT, 14, Ui.BORDER)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setSingleLine(true)
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(6), dp(22), 0)
        }
        box.addView(Ui.text(this, "Between $min and $max $unit.", 12.5f, Ui.MUTED))
        box.addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(12)
        })
        AlertDialog.Builder(this)
            .setTitle(title)
            .setView(box)
            .setPositiveButton("Save") { _, _ ->
                val value = input.text.toString().trim().toIntOrNull()
                if (value == null || value < min || value > max) {
                    Toast.makeText(this@MainActivity, "$title must be between $min and $max $unit.", Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                onSave(value)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun saveAutomationSetting(patch: JSONObject) {
        if (!api.isConfigured) {
            Toast.makeText(this, "Pair this phone first.", Toast.LENGTH_LONG).show()
            return
        }
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { runCatching { api.updateSettings(patch) } }
            outcome.onSuccess { saved ->
                status = status?.copy(settings = saved)
                applySellerSettings(saved)
                // The executor service takes settings from the server and
                // ignores them while Remote Control is off — but this
                // change was made on the phone itself, so hand it over
                // directly and it applies on the next poll.
                ExecutorService.settingsOverride = saved
                Toast.makeText(this@MainActivity, "Saved — the website shows the same setting now.", Toast.LENGTH_SHORT).show()
                refreshCurrent()
            }.onFailure {
                Toast.makeText(this@MainActivity, it.message ?: "Settings could not be saved.", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun settingRow(title: String, body: String, warn: Boolean, onClick: () -> Unit): View {
        val card = Ui.card(this).apply {
            isClickable = true
            setOnClickListener { onClick() }
        }
        val row = Ui.row(this)
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(Ui.text(this, title, 14f, Ui.TEXT, bold = true))
        column.addView(Ui.text(this, body, 12f, if (warn) Ui.WARN else Ui.MUTED))
        row.addView(column, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(Ui.text(this, "›", 18f, Ui.MUTED))
        card.addView(row)
        return card.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(8)
            }
        }
    }

    // --------------------------------------------------------------- plans

    private fun renderPlans() {
        setScreen(page {
            val intro = Ui.card(this@MainActivity)
            intro.addView(Ui.text(this@MainActivity, "Data plans", 17f, Ui.TEXT, bold = true))
            intro.addView(Ui.text(
                this@MainActivity,
                "Create a plan on this phone and it saves to your Bingwa account straight away. Customers see your plans once you open the store on the website.",
                12.5f,
                Ui.MUTED,
            ))
            addView(intro)

            if (!api.isConfigured) {
                val missing = Ui.card(this@MainActivity).apply {
                    background = Ui.rounded(this@MainActivity, Ui.CARD, 20, Ui.WARN)
                }
                missing.addView(Ui.text(this@MainActivity, "Pair this phone first", 15f, Ui.WARN, bold = true))
                missing.addView(Ui.text(this@MainActivity, "Plans belong to the shop your pairing token is for. Pair an executor phone, then come back here.", 12.5f, Ui.MUTED))
                missing.addView(Ui.action(this@MainActivity, "Open Executor & pairing").apply {
                    setOnClickListener { show("device") }
                }, buttonParams())
                addView(missing, cardParams())
            } else {
                val form = Ui.card(this@MainActivity)
                form.addView(Ui.text(this@MainActivity, "New plan", 12f, Ui.MUTED, bold = true))

                val nameField = fieldCard(this@MainActivity, "Plan name", "", "e.g. 1.5GB Daily")
                form.addView(nameField.first, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

                form.addView(Ui.text(this@MainActivity, "Category", 12f, Ui.MUTED, bold = true).apply {
                    setPadding(0, dp(12), 0, dp(6))
                })
                val categories = listOf("Data", "Minutes", "SMS")
                val categoryRow = Ui.row(this@MainActivity)
                val categoryChips = mutableMapOf<String, TextView>()
                var onCategoryPicked: (String) -> Unit = { label ->
                    planCategory = label
                    categoryChips.forEach { (key, view) -> chipStyle(view, key == label) }
                }
                categories.forEach { label ->
                    val view = chip(label, label == planCategory) { onCategoryPicked(label) }
                    categoryChips[label] = view
                    categoryRow.addView(view, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(6) })
                }
                form.addView(categoryRow)

                val valueField = fieldCard(this@MainActivity, "What the customer gets", "", valueHint(planCategory))
                form.addView(valueField.first, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

                val validityField = fieldCard(this@MainActivity, "Valid for", "", validityHint(planCategory))
                form.addView(validityField.first, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

                onCategoryPicked = { label ->
                    planCategory = label
                    categoryChips.forEach { (key, view) -> chipStyle(view, key == label) }
                    valueField.second.hint = valueHint(label)
                    validityField.second.hint = validityHint(label)
                }

                val priceField = fieldCard(this@MainActivity, "Price (KES)", "", "e.g. 50")
                priceField.second.inputType = android.text.InputType.TYPE_CLASS_NUMBER
                form.addView(priceField.first, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

                val ussdField = fieldCard(this@MainActivity, "USSD code (optional)", "", "e.g. *544*1*pn*# — use *pn* for the customer number")
                form.addView(ussdField.first, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

                form.addView(Ui.text(this@MainActivity, "Dial with", 12f, Ui.MUTED, bold = true).apply {
                    setPadding(0, dp(12), 0, dp(6))
                })
                val simRow = Ui.row(this@MainActivity)
                val simChips = mutableMapOf<String, TextView>()
                listOf("SIM1" to "SIM 1", "SIM2" to "SIM 2").forEach { (key, label) ->
                    val view = chip(label, key == planSim) {
                        planSim = key
                        simChips.forEach { (chipKey, chipView) -> chipStyle(chipView, chipKey == key) }
                    }
                    simChips[key] = view
                    simRow.addView(view, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(6) })
                }
                form.addView(simRow)

                val formMessage = Ui.text(
                    this@MainActivity,
                    plansMessage ?: "",
                    12f,
                    if (plansMessageOk) Ui.GREEN else Ui.DANGER,
                ).apply { visibility = if (plansMessage == null) View.GONE else View.VISIBLE }
                form.addView(formMessage, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

                val save = Ui.action(this@MainActivity, "Save plan").apply {
                    setOnClickListener {
                        val name = nameField.second.text.toString().trim()
                        val value = valueField.second.text.toString().trim()
                        val validity = validityField.second.text.toString().trim()
                        val price = priceField.second.text.toString().trim().toIntOrNull()
                        val ussd = ussdField.second.text.toString().trim()
                        when {
                            name.length < 2 -> showFormMessage(formMessage, "Give the plan a name (at least 2 characters).", ok = false)
                            value.isBlank() -> showFormMessage(formMessage, "Say what the customer gets, e.g. 1.5GB.", ok = false)
                            validity.isBlank() -> showFormMessage(formMessage, "Say how long it lasts, e.g. 24 hours.", ok = false)
                            price == null || price < 1 || price > 100_000 -> showFormMessage(formMessage, "Enter a price in KES between 1 and 100000.", ok = false)
                            else -> {
                                isEnabled = false
                                text = "Saving…"
                                showFormMessage(formMessage, "Saving your plan…", ok = true)
                                scope.launch {
                                    val outcome = withContext(Dispatchers.IO) {
                                        runCatching {
                                            api.createPlan(name, planCategory, value, validity, price, ussd, planSim)
                                        }
                                    }
                                    outcome.onSuccess {
                                        plansMessage = "Saved. Customers can buy this plan now."
                                        plansMessageOk = true
                                        plansLoaded = false
                                        renderPlans()
                                        loadPlans()
                                    }.onFailure {
                                        showFormMessage(formMessage, it.message ?: "Plan could not be saved.", ok = false)
                                        isEnabled = true
                                        text = "Save plan"
                                    }
                                }
                            }
                        }
                    }
                }
                form.addView(save, buttonParams())
                addView(form, cardParams())
            }

            addView(Ui.sectionLabel(this@MainActivity, "Your plans"))
            when {
                plansLoading -> addView(Ui.text(this@MainActivity, "Loading plans…", 12.5f, Ui.MUTED), cardParams())
                plansError != null -> {
                    val error = Ui.text(this@MainActivity, plansError ?: "", 12.5f, Ui.DANGER)
                    addView(error, cardParams())
                    addView(Ui.small(this@MainActivity, "Try again") {
                        plansError = null
                        plansLoaded = false
                        renderPlans()
                    })
                }
                plans.isEmpty() -> addView(Ui.text(this@MainActivity, "No plans yet. The first one you save appears here.", 12.5f, Ui.MUTED), cardParams())
                else -> plans.forEach { plan -> addView(planRow(plan), cardParams()) }
            }
        })
        updateHeader()
        if (api.isConfigured && !plansLoaded && !plansLoading) loadPlans()
    }

    private fun loadPlans() {
        if (!api.isConfigured || plansLoading) return
        plansLoading = true
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { runCatching { api.listPlans() } }
            plansLoading = false
            plansLoaded = true
            outcome.onSuccess { plans = it; plansError = null }.onFailure { plansError = it.message ?: "Plans could not be loaded." }
            if (screen == "plans") renderPlans()
        }
    }

    private fun planRow(plan: SellerPlan): View {
        val card = Ui.card(this)
        val top = Ui.row(this)
        top.addView(Ui.text(this, plan.name, 14.5f, Ui.TEXT, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (plan.available) {
            top.addView(Ui.pill(this, "LIVE", Color.parseColor("#07110C"), Ui.GREEN))
        } else {
            top.addView(Ui.pill(this, "PAUSED", Ui.TEXT, Ui.CARD_ALT))
        }
        card.addView(top)
        card.addView(Ui.text(this, "${plan.category} · ${plan.value} · ${plan.validity}", 12f, Ui.MUTED).apply { setPadding(0, dp(6), 0, 0) })
        val details = buildString {
            append("KES ${plan.priceKes}")
            plan.ussdCode?.let { append(" · $it") }
            plan.executeSim?.let { append(" · $it") }
        }
        card.addView(Ui.text(this, details, 12f, Ui.MUTED).apply { setPadding(0, dp(2), 0, 0) })
        return card
    }

    private fun chip(label: String, selected: Boolean, onClick: () -> Unit): TextView =
        Ui.text(this, label, 12f, Ui.TEXT, bold = true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(9), dp(10), dp(9))
            isClickable = true
            chipStyle(this, selected)
            setOnClickListener { onClick() }
        }

    private fun chipStyle(view: TextView, selected: Boolean) {
        view.background = Ui.rounded(this, if (selected) Ui.GREEN else Ui.CARD_ALT, 999)
        view.setTextColor(if (selected) Color.parseColor("#07110C") else Ui.TEXT)
    }

    private fun valueHint(category: String): String = when (category) {
        "Minutes" -> "e.g. 60 minutes"
        "SMS" -> "e.g. 200 SMS"
        else -> "e.g. 1.5GB"
    }

    private fun validityHint(category: String): String = when (category) {
        "SMS" -> "e.g. 30 days"
        else -> "e.g. 24 hours"
    }

    private fun showFormMessage(view: TextView, message: String, ok: Boolean) {
        view.visibility = View.VISIBLE
        view.text = message
        view.setTextColor(if (ok) Ui.GREEN else Ui.DANGER)
    }

    // -------------------------------------------------------------- updates

    private fun renderUpdates() {
        setScreen(page {
            val current = Ui.card(this@MainActivity)
            current.addView(Ui.text(this@MainActivity, "Current version", 12f, Ui.MUTED, bold = true))
            current.addView(Ui.text(this@MainActivity, "v$versionName (build $versionCode)", 18f, Ui.TEXT, bold = true))
            current.addView(Ui.text(this@MainActivity, "Checks the server for a newer build and installs it on this phone.", 12f, Ui.MUTED))
            current.addView(Ui.text(this@MainActivity, "Installing an update keeps your pairing token, your website sign-in and your permissions. Only uninstalling the app or clearing its storage resets them.", 11.5f, Ui.MUTED))
            current.addView(Ui.action(this@MainActivity, "Check update").apply {
                isEnabled = !updateDownloading
                setOnClickListener { checkUpdate() }
            }, buttonParams())
            updateMessage?.let { message ->
                current.addView(Ui.text(this@MainActivity, message, 12.5f, updateTone), cardParams())
            }
            updateApkUrl?.let { url ->
                current.addView(Ui.action(
                    this@MainActivity,
                    if (updateDownloading) "Downloading update…" else "Download and install",
                ).apply {
                    isEnabled = !updateDownloading
                    setOnClickListener { installUpdate(url) }
                }, buttonParams())
            }
            addView(current)

            val server = Ui.card(this@MainActivity).apply {
                background = Ui.rounded(this@MainActivity, Ui.CARD, 20, if (statusError == null && status != null) Ui.GREEN else Ui.BORDER)
            }
            server.addView(Ui.text(this@MainActivity, if (statusError == null && status != null) "Server connected" else "Server check", 15f, if (statusError == null && status != null) Ui.GREEN else Ui.TEXT, bold = true))
            server.addView(Ui.text(this@MainActivity, statusSummary(), 12.5f, Ui.MUTED))
            server.addView(Ui.small(this@MainActivity, "Check server again") { refreshStatus() }.apply {
                setPadding(dp(0), dp(10), dp(0), 0)
            })
            addView(server, cardParams())
        })
        updateHeader()
    }

    private fun checkUpdate(auto: Boolean = false) {
        if (api.baseUrl.isBlank()) {
            updateMessage = "This build has no Bingwa address, so it cannot check for updates."
            updateTone = Ui.WARN
            updateApkUrl = null
            renderUpdates()
            return
        }
        updateMessage = "Checking the server for the latest build…"
        updateTone = Ui.MUTED
        updateApkUrl = null
        renderUpdates()
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { runCatching { api.latestBuild() } }
            outcome.onSuccess { latest ->
                val apkUrl = latest.apkUrl
                when {
                    latest.versionName.isBlank() || latest.versionCode <= 0 -> {
                        updateMessage = "The server did not publish an executor version."
                        updateTone = Ui.WARN
                    }
                    latest.versionCode > versionCode && apkUrl != null -> {
                        updateMessage = if (auto) {
                            "Update available: v${latest.versionName} (build ${latest.versionCode}). This phone has v$versionName (build $versionCode). Tap Download update to upgrade."
                        } else {
                            "Update available: v${latest.versionName} (build ${latest.versionCode}). This phone has v$versionName (build $versionCode). Downloading it now."
                        }
                        updateTone = Ui.GOLD
                        updateApkUrl = apkUrl
                        if (auto) {
                            // Automatic check: alert only — the seller taps
                            // Download and install when ready.
                            refreshCurrent()
                            return@onSuccess
                        }
                        if (screen == "updates") renderUpdates()
                        installUpdate(apkUrl)
                        return@onSuccess
                    }
                    latest.versionCode > versionCode -> {
                        updateMessage = "Update v${latest.versionName} (build ${latest.versionCode}) exists, but the server is not hosting the APK yet. Ask the operator to publish the executor build."
                        updateTone = Ui.WARN
                    }
                    else -> {
                        updateMessage = "You are on the latest build — v$versionName (build $versionCode)."
                        updateTone = Ui.GREEN
                    }
                }
            }.onFailure {
                updateMessage = it.message ?: "Could not check for updates."
                updateTone = Ui.DANGER
            }
            if (screen == "updates") renderUpdates()
        }
    }

    private fun installUpdate(url: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            updateMessage = "Allow Bingwa to install apps, then tap Download and install again."
            updateTone = Ui.WARN
            renderUpdates()
            try {
                startActivity(Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName"),
                ))
            } catch (error: Exception) {
                updateMessage = "Open Settings → Special app access → Install unknown apps and allow Bingwa."
                updateTone = Ui.DANGER
                renderUpdates()
            }
            return
        }
        if (updateDownloading) return
        updateDownloading = true
        updateMessage = "Downloading the update…"
        updateTone = Ui.MUTED
        renderUpdates()
        scope.launch {
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    val target = java.io.File(cacheDir, "bingwa-executor-update.apk")
                    val bytes = api.downloadApk(url, target) { percent ->
                        runOnUiThread {
                            if (!updateDownloading) return@runOnUiThread
                            updateMessage = "Downloading the update… $percent%"
                        }
                    }
                    target to bytes
                }
            }
            updateDownloading = false
            outcome.onSuccess { (file, bytes) ->
                if (bytes < 1024 * 1024) {
                    updateMessage = "The downloaded file looks incomplete. Try again."
                    updateTone = Ui.DANGER
                    renderUpdates()
                    return@onSuccess
                }
                updateMessage = "Update downloaded. Confirm the install on the next screen."
                updateTone = Ui.GREEN
                renderUpdates()
                launchInstaller(file)
            }.onFailure {
                updateMessage = it.message ?: "The update could not be downloaded."
                updateTone = Ui.DANGER
                renderUpdates()
            }
        }
    }

    /**
     * Phase 51 — the downloaded update must be signed with the same key
     * as the installed app and be this app's package, or it is refused
     * before the installer ever sees it. (Android would refuse a
     * mismatched update anyway; checking here gives a clear message
     * and stops a tampered download reaching the install prompt.)
     */
    private fun updateSignatureMatches(file: java.io.File): Boolean {
        return runCatching {
            val pm = packageManager
            val flags = android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES
            val installed = pm.getPackageInfo(packageName, flags)
            val archive = pm.getPackageArchiveInfo(file.absolutePath, flags) ?: return false
            if (archive.packageName != packageName) return false
            fun digests(info: android.content.pm.PackageInfo): Set<String> =
                info.signingInfo?.apkContentsSigners.orEmpty().map { signer ->
                    java.security.MessageDigest.getInstance("SHA-256")
                        .digest(signer.toByteArray())
                        .joinToString("") { "%02x".format(it) }
                }.toSet()
            val mine = digests(installed)
            mine.isNotEmpty() && mine == digests(archive)
        }.getOrDefault(false)
    }

    private fun launchInstaller(file: java.io.File) {
        if (!updateSignatureMatches(file)) {
            updateMessage = "The downloaded update did not pass the signature check, so it was not installed. Try downloading again."
            updateTone = Ui.DANGER
            renderUpdates()
            return
        }
        try {
            val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            startActivity(Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            })
        } catch (error: Exception) {
            updateMessage = "This phone has no installer for the update. Open the Bingwa website on the phone to download it."
            updateTone = Ui.DANGER
            renderUpdates()
        }
    }

    private fun openUrl(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (error: Exception) {
            updateMessage = "No app on this phone can open $url."
            updateTone = Ui.DANGER
            renderUpdates()
        }
    }

    /** Opens a tel:/mailto:/sms:/whatsapp: (or wa.me) link outside the WebView. */
    private fun openExternalLink(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (error: android.content.ActivityNotFoundException) {
            Toast.makeText(this, "No app on this phone can open this link.", Toast.LENGTH_LONG).show()
        } catch (error: Exception) {
            Toast.makeText(this, "Could not open this link.", Toast.LENGTH_LONG).show()
        }
    }

    private fun refreshStatus() {
        if (refreshing) return
        if (!api.isConfigured) {
            status = null
            statusError = null
            tokenRejected = false
            if (screen == "home" || screen == "checklist" || screen == "updates") refreshCurrent()
            return
        }
        refreshing = true
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { runCatching { api.status() } }
            refreshing = false
            lastChecked = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
            outcome.onSuccess {
                status = it
                statusError = null
                tokenRejected = false
                // Phase 16 — Permissions + Advanced Setup. The phone reports
                // its own permission states so the website Permissions page
                // can show them, and applies the shop's Advanced Setup
                // settings (keep screen on, USSD SIM default). The report
                // is best-effort: a failed report never blocks the UI.
                // Phase 18 — Cloud Sync off means no uploads at all, so
                // the permission report and any requested contacts sync
                // are both skipped here (the server rejects them too).
                cloudSyncEnabled = it.settings?.cloudSync ?: true
                applySellerSettings(it.settings)
                reportPermissionsNow()
                maybeStartSmsFeatures(it.settings)
                // Phase 13 — the seller asked for a contacts sync on the
                // website. Run it once for this request; the server clears
                // the flag when the sync lands.
                if (it.contactsSyncRequested && !contactsSyncRequestedSeen) {
                    contactsSyncRequestedSeen = true
                    syncContactsNow()
                } else {
                    contactsSyncRequestedSeen = it.contactsSyncRequested
                }
            }.onFailure {
                status = null
                statusError = it.message ?: "Could not reach the server."
                tokenRejected = it is DeviceApiAuthException
            }
            refreshCurrent()
        }
    }

    private fun refreshCurrent() {
        when (screen) {
            "home" -> renderHome(fetch = false)
            "checklist" -> renderChecklist()
            "updates" -> renderUpdates()
            "device" -> renderDevice()
            "plans" -> renderPlans()
            "console" -> renderConsole()
            "profile" -> renderProfile()
            "settings" -> renderSettings()
            "web" -> if (webRoute == "/login" || webRoute == "/signup") renderWeb()
        }
    }

    // ---------------------------------------------------------------- web

    private fun renderWeb() {
        if (api.baseUrl.isBlank()) {
            setScreen(page {
                val card = Ui.card(this@MainActivity)
                card.addView(Ui.text(this@MainActivity, "Bingwa address missing", 16f, Ui.TEXT, bold = true))
                card.addView(Ui.text(this@MainActivity, "This build has no platform address yet, so the site cannot open.", 12.5f, Ui.MUTED))
                card.addView(Ui.action(this@MainActivity, "Set address").apply {
                    setOnClickListener { showAddressDialog() }
                }, buttonParams())
                addView(card)
            })
            updateHeader()
            return
        }
        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
        }
        val loadingLabel = Ui.text(this@MainActivity, "Loading the website…", 12.5f, Ui.MUTED)
        val overlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Ui.BG)
            addView(spinner)
            addView(loadingLabel, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(14)
            })
        }
        val view = WebView(this).apply {
            setBackgroundColor(Ui.BG)
            // Phase 30 — the store renders in this WebView, and Phase 29's
            // permanent scrollbars only covered the native ScrollViews
            // (drawer ~line 278, page ~line 441), so the store showed no
            // scroll line at all. A WebView draws no scrollbar of its own
            // unless asked: keep the vertical bar always visible, never
            // faded, overlaid inside the content so it reads against the
            // page background; the site CSS (index.css) styles the thumb.
            isVerticalScrollBarEnabled = true
            isScrollbarFadingEnabled = false
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                useWideViewPort = true
                loadWithOverviewMode = true
                // Phase 46 — no mixed content, no file/content access,
                // Safe Browsing on: the shop WebView can only ever be
                // the HTTPS Bingwa site.
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                allowFileAccess = false
                allowContentAccess = false
                // Phase 51 — explicit, even though modern defaults are
                // already false: no file-origin script access, ever.
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = false
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = false
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    safeBrowsingEnabled = true
                }
                // Phase 50 — Google sign-in runs inside this WebView (see
                // GOOGLE_SIGN_IN_HOSTS below). Google refuses OAuth in
                // embedded WebViews ("disallowed_useragent") when the
                // user-agent carries the "; wv" WebView marker, so strip
                // just that token and keep the rest of the UA identical.
                // Honest limit: Google may still challenge the sign-in;
                // if it does, the fallback is a Custom Tab + deep link.
                userAgentString = userAgentString?.replace("; wv", "")
            }
            // Phase 50 — the Google flow sets cookies on Google's hosts
            // and the Bingwa session cookie on the callback redirect;
            // both must land in this WebView's cookie jar or hasSession()
            // never sees the sign-in. Third-party cookies are needed
            // because the callback arrives cross-site from Google.
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    spinner.visibility = View.VISIBLE
                    loadingLabel.text = "Loading the website…"
                    overlay.visibility = View.VISIBLE
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    overlay.visibility = View.GONE
                    // Phase 50 — persist cookies (incl. the session cookie
                    // set by the Google callback redirect) immediately, so
                    // hasSession() and the profile screen see the sign-in
                    // even if the app is killed right after.
                    CookieManager.getInstance().flush()
                    syncWebRoute(url)
                }

                /**
                 * Phase 29 — the website's call / email / WhatsApp links
                 * are not web pages: left to the WebView they fail with
                 * "Webpage not available / net::ERR_UNKNOWN_URL_SCHEME"
                 * (seen live for mailto:info@hencill.com,
                 * tel:+254769365617 and the whatsapp:// link the wa.me
                 * redirect lands on). Hand them to Android instead, so
                 * the dialler, mail app or WhatsApp opens; wa.me https
                 * links are caught here too, before the redirect. A
                 * toast says so when no app on the phone can open one.
                 */
                override fun shouldOverrideUrlLoading(view: WebView?, request: android.webkit.WebResourceRequest?): Boolean {
                    val url = request?.url ?: return false
                    val scheme = url.scheme?.lowercase(Locale.ROOT).orEmpty()
                    val host = url.host?.lowercase(Locale.ROOT).orEmpty()
                    val isExternalLink = scheme in EXTERNAL_LINK_SCHEMES ||
                        ((scheme == "http" || scheme == "https") && host == "wa.me")
                    if (isExternalLink) {
                        openExternalLink(url.toString())
                        return true
                    }
                    // Phase 46 — only Bingwa's own hosts load inside the
                    // app; any other web page opens in the browser, so a
                    // stray link can never phish the seller's session
                    // inside the trusted WebView.
                    // Phase 50 — one deliberate exception: Google sign-in.
                    // "Continue with Google" navigates to
                    // accounts.google.com; kicking that to Chrome put the
                    // session cookie in Chrome's jar, so the executor
                    // never showed as signed in. Google's sign-in hosts
                    // load in-app so the callback returns here and the
                    // session cookie lands in this WebView. Every other
                    // external host still goes to the browser.
                    if (scheme == "https" &&
                        (host in com.bingwa.executor.api.DeviceApi.ALLOWED_HOSTS ||
                            host in GOOGLE_SIGN_IN_HOSTS)
                    ) {
                        return false
                    }
                    if (scheme == "http" || scheme == "https") {
                        openUrl(url.toString())
                        return true
                    }
                    return true
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: android.webkit.WebResourceRequest?,
                    error: android.webkit.WebResourceError?,
                ) {
                    if (request?.isForMainFrame != true) return
                    spinner.visibility = View.GONE
                    loadingLabel.text = "The website did not load. Tap here to try again."
                    overlay.visibility = View.VISIBLE
                }
            }
            // Phase 51 — web pages cannot trigger file downloads in the
            // app; updates come only through the checked update flow.
            setDownloadListener { _, _, _, _, _ ->
                Toast.makeText(this@MainActivity, "Downloads are not allowed inside the app.", Toast.LENGTH_LONG).show()
            }
            loadUrl(api.baseUrl.trimEnd('/') + webRoute)
        }
        web = view
        overlay.setOnClickListener { view.reload() }
        val frame = FrameLayout(this).apply {
            addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(overlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        setScreen(frame)
        updateHeader()
    }

    /** Keeps the header in step when the site redirects, for example after sign-in. */
    private fun syncWebRoute(url: String?) {
        if (screen != "web" || url == null) return
        val base = api.baseUrl.trimEnd('/')
        if (base.isBlank() || !url.startsWith(base)) return
        val route = url.removePrefix(base).substringBefore('?').substringBefore('#').ifBlank { "/" }
        // Phase 50 — always refresh on landing back on a Bingwa host
        // (e.g. the Google callback redirect): the session cookie may
        // have just been set even when the route looks unchanged. The
        // profile screen re-reads hasSession() every time it is shown
        // or resumed, so it picks the sign-in up from there.
        webRoute = route
        updateHeader()
    }

    // -------------------------------------------------------------- helpers

    private fun buttonParams(): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(12)
        }

    private fun dp(value: Int): Int = Ui.dp(this, value)

    private val versionName: String
        get() = packageManager.getPackageInfo(packageName, 0).versionName ?: "0.0.0"

    private val versionCode: Int
        get() = packageManager.getPackageInfo(packageName, 0).versionCode

    private fun relativeTime(value: String?): String {
        if (value.isNullOrBlank()) return "recently"
        return try {
            val cleaned = value.replace("Z", "").substringBefore('.').take(19)
            val parsed = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).parse(cleaned) ?: return "recently"
            SimpleDateFormat("HH:mm", Locale.getDefault()).format(parsed)
        } catch (error: Exception) {
            "recently"
        }
    }

    private fun statusTone(status: String): Int = when (status) {
        "DELIVERED" -> Color.parseColor("#07110C")
        "FAILED" -> Color.WHITE
        "PROCESSING" -> Color.parseColor("#07110C")
        else -> Ui.TEXT
    }

    private fun statusPillBackground(status: String): Int = when (status) {
        "DELIVERED" -> Ui.GREEN
        "FAILED" -> Ui.DANGER
        "PROCESSING" -> Ui.GOLD
        "UNKNOWN" -> Ui.WARN
        else -> Ui.CARD_ALT
    }

    // ---------------------------------------------------------- permissions

    private fun requireDeviceAuth(reason: String, action: () -> Unit) {
        val keyguard = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        if (!keyguard.isDeviceSecure) {
            pairingNotice = "Set a PIN, pattern or fingerprint in Android settings first. The pairing token cannot be changed or removed without one."
            pairingNoticeOk = false
            renderDevice()
            return
        }
        val intent = keyguard.createConfirmDeviceCredentialIntent("Confirm it's you", reason)
        if (intent == null) {
            pairingNotice = "This phone cannot confirm your screen lock here. Change the token from Executor phones on the website."
            pairingNoticeOk = false
            renderDevice()
            return
        }
        pendingSecureAction = action
        try {
            startActivityForResult(intent, REQUEST_DEVICE_AUTH)
        } catch (error: Exception) {
            pendingSecureAction = null
            pairingNotice = "This phone cannot open its screen-lock prompt."
            pairingNoticeOk = false
            renderDevice()
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_DEVICE_AUTH) return
        val action = pendingSecureAction
        pendingSecureAction = null
        if (resultCode == RESULT_OK && action != null) {
            action()
        } else {
            pairingNotice = "Nothing changed."
            pairingNoticeOk = false
            if (screen == "device") renderDevice()
        }
    }

    private fun requestStartupPermissions() {
        val missing = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) {
            missing += Manifest.permission.CALL_PHONE
        }
        if (checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            missing += Manifest.permission.READ_PHONE_STATE
        }
        // Phase 14 — Bulk SMS sends from this phone via SmsManager.
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            missing += Manifest.permission.SEND_SMS
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            checkSelfPermission(Manifest.permission.READ_PHONE_NUMBERS) != PackageManager.PERMISSION_GRANTED
        ) {
            missing += Manifest.permission.READ_PHONE_NUMBERS
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            missing += Manifest.permission.POST_NOTIFICATIONS
        }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), REQUEST_PERMISSIONS)
    }

    private fun requestPhonePermissions() {
        val missing = mutableListOf(Manifest.permission.READ_PHONE_STATE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) missing += Manifest.permission.READ_PHONE_NUMBERS
        requestPermissions(missing.toTypedArray(), REQUEST_PERMISSIONS)
    }

    // ------------------------------------------------- Phase 16: permissions + settings
    //
    // The website Permissions page cannot check Android permissions itself,
    // so this phone reports its own states to the server (POST
    // /api/device/permissions-report) every time it checks in. The report
    // is best-effort: a failed report never blocks the UI or the executor.

    private fun collectPermissions(): Map<String, Boolean?> = mapOf(
        "accessibility" to ussd.isAccessibilityEnabled(),
        "callPhone" to (checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED),
        "sendSms" to hasSmsPermission(),
        "readPhoneState" to lines.hasPhonePermission(),
        "readPhoneNumbers" to (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.R ||
                checkSelfPermission(Manifest.permission.READ_PHONE_NUMBERS) == PackageManager.PERMISSION_GRANTED
            ),
        "readContacts" to hasContactsPermission(),
        "readSms" to hasReadSmsPermission(),
        "receiveSms" to hasReceiveSmsPermission(),
        "batteryUnrestricted" to isIgnoringBatteryOptimizations(),
        "notifications" to notificationsAllowed(),
    )

    private fun reportPermissionsNow() {
        // Phase 18 — Cloud Sync off means this phone uploads nothing.
        if (!cloudSyncEnabled) return
        scope.launch {
            withContext(Dispatchers.IO) {
                runCatching { api.reportPermissions(collectPermissions()) }
            }
        }
    }

    /** Applies the shop's Advanced Setup settings that this screen owns. Phase 18 — Remote Control off means the website cannot reconfigure this phone: the settings are ignored and the phone keeps its own screen/SIM choices. */
    private fun applyTheme(theme: String) {
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val light = when (theme) {
            "LIGHT" -> true
            "DARK" -> false
            else -> !night
        }
        if (Ui.isLight != light) {
            Ui.applyTheme(light)
            window.statusBarColor = Ui.BG
            window.navigationBarColor = Ui.BG
        }
    }

    private fun applySellerSettings(settings: SellerSettingsState?) {
        if (settings == null) return
        if (!settings.remoteControl) return
        applyTheme(settings.theme)
        UssdAccessibilityService.autoCloseDialogs = settings.autoCloseDialogs
        UssdAccessibilityService.keyInputDelayMs = settings.keyInputDelayMs
        ExecutorLog.prune(this, settings.autoDeleteDays)
        if (settings.keepScreenOn) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        // The shop's USSD SIM is the default line when the seller has not
        // picked one in the app yet; an in-app pick always wins afterwards.
        if (lines.selectedSlot < 0) {
            val slot = when (settings.ussdSim) {
                "SIM1" -> 0
                "SIM2" -> 1
                else -> -1
            }
            if (slot >= 0) lines.list().firstOrNull { it.slotIndex == slot }?.let { lines.select(it) }
        }
    }

    // ---------------------------------------------------------------- contacts sync (Phase 13)

    private fun hasContactsPermission(): Boolean =
        checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

    private fun requestContactsPermission() {
        requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), REQUEST_PERMISSIONS)
    }

    // ---------------------------------------------------------------- bulk SMS (Phase 14)

    private fun hasSmsPermission(): Boolean =
        checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    private fun requestSmsPermission() {
        requestPermissions(arrayOf(Manifest.permission.SEND_SMS), REQUEST_PERMISSIONS)
    }

    // Phase 49 — M-PESA inbox / OFFERS permissions. Asked only when the
    // seller turns a feature on (or it is already on), never at first
    // launch for everyone.
    private fun hasReadSmsPermission(): Boolean =
        checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

    private fun hasReceiveSmsPermission(): Boolean =
        checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

    private fun requestSmsReadPermissions() {
        val missing = mutableListOf<String>()
        if (!hasReadSmsPermission()) missing.add(Manifest.permission.READ_SMS)
        if (!hasReceiveSmsPermission()) missing.add(Manifest.permission.RECEIVE_SMS)
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), REQUEST_PERMISSIONS)
    }

    /**
     * Once per launch, after settings load: ask for SMS permission when
     * an SMS feature is on, and run the missed-messages scan when the
     * seller enabled it.
     */
    private fun maybeStartSmsFeatures(settings: SellerSettingsState?) {
        if (settings == null) return
        val smsFeatureOn = settings.mpesaInboxSync || settings.offersAutoReply
        if (smsFeatureOn && !smsPermissionAskedThisLaunch &&
            (!hasReadSmsPermission() || !hasReceiveSmsPermission())
        ) {
            smsPermissionAskedThisLaunch = true
            requestSmsReadPermissions()
        }
        if (settings.scanMissedSmsOnLaunch && settings.mpesaInboxSync &&
            !smsScanDoneThisLaunch && hasReadSmsPermission()
        ) {
            smsScanDoneThisLaunch = true
            scope.launch {
                withContext(Dispatchers.IO) {
                    runCatching { SmsInbox.scanMissed(this@MainActivity, api, settings) }
                }
            }
        }
        if (settings.clientToContactsSync &&
            checkSelfPermission(Manifest.permission.WRITE_CONTACTS) != PackageManager.PERMISSION_GRANTED &&
            !smsPermissionAskedThisLaunch
        ) {
            smsPermissionAskedThisLaunch = true
            requestPermissions(arrayOf(Manifest.permission.WRITE_CONTACTS), REQUEST_PERMISSIONS)
        }
    }

    /** Normalise a contact number to +2547xxxxxxxx / +2541xxxxxxxx; null when it is not a Kenyan mobile. */
    private fun normaliseContactPhone(raw: String): String? {
        val digits = raw.filter { it.isDigit() || it == '+' }
        val normalised = when {
            digits.startsWith("+254") -> digits
            digits.startsWith("254") -> "+$digits"
            digits.startsWith("07") || digits.startsWith("01") -> "+254" + digits.substring(1)
            else -> return null
        }
        return normalised.takeIf { Regex("^\\+254[17]\\d{8}$").matches(it) }
    }

    /** Read device contacts (name + phone only), deduplicated by normalised phone. */
    private fun readDeviceContacts(): List<DeviceContact> {
        val seen = mutableSetOf<String>()
        val contacts = mutableListOf<DeviceContact>()
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER,
        )
        val cursor = try {
            contentResolver.query(uri, projection, null, null, null)
        } catch (error: SecurityException) {
            null
        } ?: return emptyList()
        cursor.use {
            val nameIndex = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numberIndex = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
            while (it.moveToNext()) {
                val number = if (numberIndex >= 0) it.getString(numberIndex).orEmpty() else continue
                val phone = normaliseContactPhone(number) ?: continue
                if (!seen.add(phone)) continue
                val name = if (nameIndex >= 0) it.getString(nameIndex)?.trim().orEmpty().takeIf { name -> name.isNotBlank() } else null
                contacts.add(DeviceContact(phone = phone, name = name))
                if (contacts.size >= 2000) break
            }
        }
        return contacts
    }

    /**
     * Send this phone's contacts to the server so the Customers page can
     * match names to buyers. Runs automatically when the website asks for a
     * sync, or from the "Sync contacts now" button below.
     */
    private fun syncContactsNow() {
        if (!api.isConfigured) return
        // Phase 18 — Cloud Sync off means this phone uploads no contacts.
        if (!cloudSyncEnabled) {
            contactsSyncMessage = "Cloud sync is off — turn it on in Advanced Setup on the website to sync contacts."
            contactsSyncMessageOk = false
            refreshCurrent()
            return
        }
        if (!hasContactsPermission()) {
            pendingContactsSync = true
            requestContactsPermission()
            return
        }
        if (contactsSyncing) return
        contactsSyncing = true
        scope.launch {
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    val contacts = readDeviceContacts()
                    api.syncContacts(contacts)
                }
            }
            contactsSyncing = false
            outcome.onSuccess { result ->
                // Phase 29 — syncing contacts only fills in names for
                // customers who already bought something; it never adds
                // phone-book contacts as customers, so say so plainly.
                contactsSyncMessage = "Checked ${result.totalReceived} contacts: ${result.updatedNames} names filled in for your customers. No new customers were added." +
                    if (result.skippedInvalid > 0) " ${result.skippedInvalid} skipped (not a Kenyan mobile)." else ""
                contactsSyncMessageOk = true
            }.onFailure {
                contactsSyncMessage = it.message ?: "Contacts sync failed."
                contactsSyncMessageOk = false
            }
            refreshCurrent()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (pendingContactsSync && permissions.contains(Manifest.permission.READ_CONTACTS)) {
            pendingContactsSync = false
            if (grantResults.getOrNull(permissions.indexOf(Manifest.permission.READ_CONTACTS)) == PackageManager.PERMISSION_GRANTED) {
                syncContactsNow()
            }
        }
        refreshCurrent()
        if (screen == "lines") renderLines()
    }

    private fun notificationsAllowed(): Boolean {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return manager.areNotificationsEnabled()
    }

    private fun isIgnoringBatteryOptimizations(): Boolean {
        val manager = getSystemService(Context.POWER_SERVICE) as PowerManager
        return manager.isIgnoringBatteryOptimizations(packageName)
    }

    private fun requestIgnoreBatteryOptimizations() {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
        try {
            startActivity(direct)
        } catch (error: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun openNotificationSettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        }
        startActivity(intent)
    }

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
    }

    private fun promptAccessibility() {
        AlertDialog.Builder(this)
            .setTitle("Accessibility permission required")
            .setMessage(
                "Android does not let an app switch this on by itself.\n\n" +
                    "1. Tap Open settings\n" +
                    "2. Find Installed services and choose Bingwa\n" +
                    "3. Turn it on and return here\n\n" +
                    "The service only reads USSD dialog text."
            )
            .setPositiveButton("Open settings") { _, _ -> startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
            .setNegativeButton("Cancel", null)
            .show()
    }

    /** Confirms a service that is already on instead of sending the seller back to Android settings. */
    private fun allSetDialog(title: String, body: String) {
        val off = servicesOff()
        val message = if (off.isEmpty()) {
            "Accessibility, battery optimisation and notifications are all on.\n\n" +
                "Nothing else is needed — Bingwa can read USSD dialogs and keep executing with the screen off."
        } else {
            "$body\n\nStill off:\n• ${off.joinToString("\n• ")}\n\nTap those rows to turn them on."
        }
        AlertDialog.Builder(this)
            .setTitle(if (off.isEmpty()) "Everything is set" else "$title is on")
            .setMessage(message)
            .setPositiveButton("Done", null)
            .setNeutralButton("Android settings") { _, _ -> openAppSettings() }
            .show()
    }

    private fun servicesOff(): List<String> = buildList {
        if (!ussd.isAccessibilityEnabled()) add("Accessibility service")
        if (!isIgnoringBatteryOptimizations()) add("Battery optimisation")
        if (!notificationsAllowed()) add("Notifications")
    }

    companion object {
        /** Session cookie issued by `POST /api/auth/login` (shared/const.ts). */
        private const val SESSION_COOKIE = "webdev_app_session"
        /** Link schemes the WebView must never try to load as a page — Android opens them instead. */
        private val EXTERNAL_LINK_SCHEMES = setOf("tel", "mailto", "sms", "smsto", "whatsapp")
        /**
         * Phase 50 — the only non-Bingwa hosts allowed inside the WebView:
         * Google's sign-in pages. The OAuth token exchange itself is
         * server-to-server (oauth2.googleapis.com is never navigated to),
         * but it is listed so a stray redirect there cannot strand the
         * flow in Chrome either.
         */
        private val GOOGLE_SIGN_IN_HOSTS = setOf("accounts.google.com", "oauth2.googleapis.com")
        private const val REQUEST_PERMISSIONS = 7
        private const val REQUEST_DEVICE_AUTH = 8
        private const val KEY_READ_CODE = "read_number_code"
        private const val KEY_CONSOLE_CODE = "console_code"
    }
}
