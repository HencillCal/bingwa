package com.bingwa.executor.app

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Small styling kit for the dark Bingwa shell (plain android.widget, no AppCompat). */
object Ui {

    val BG = Color.parseColor("#070C09")
    val CARD = Color.parseColor("#111A15")
    val CARD_ALT = Color.parseColor("#16211B")
    val BORDER = Color.parseColor("#223128")
    val TEXT = Color.parseColor("#E9F1EB")
    val MUTED = Color.parseColor("#93A79A")
    val GREEN = Color.parseColor("#19C37D")
    val GOLD = Color.parseColor("#D9A14B")
    val WARN = Color.parseColor("#F3C14B")
    val DANGER = Color.parseColor("#EF6B6B")

    fun dp(context: Context, value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

    fun rounded(context: Context, color: Int, radiusDp: Int, stroke: Int? = null, strokeDp: Int = 1): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(context, radiusDp).toFloat()
            setColor(color)
            if (stroke != null) setStroke(dp(context, strokeDp), stroke)
        }

    fun text(
        context: Context,
        value: String,
        sizeSp: Float,
        color: Int = TEXT,
        bold: Boolean = false,
        mono: Boolean = false,
    ): TextView = TextView(context).apply {
        text = value
        textSize = sizeSp
        setTextColor(color)
        if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        if (mono) typeface = Typeface.MONOSPACE
        setLineSpacing(dp(context, 3).toFloat(), 1f)
    }

    fun card(context: Context, paddingDp: Int = 16, color: Int = CARD): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(context, color, 20, BORDER)
            setPadding(dp(context, paddingDp), dp(context, paddingDp), dp(context, paddingDp), dp(context, paddingDp))
        }

    fun sectionLabel(context: Context, value: String): TextView =
        text(context, value.uppercase(), 10.5f, MUTED, bold = true).apply {
            letterSpacing = 0.14f
            setPadding(dp(context, 4), dp(context, 18), dp(context, 4), dp(context, 8))
        }

    fun row(context: Context): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

    fun spacer(context: Context, weight: Float = 1f): View =
        View(context).apply {
            layoutParams = LinearLayout.LayoutParams(0, 1, weight)
        }

    fun pill(context: Context, value: String, fg: Int, bg: Int): TextView =
        text(context, value, 10.5f, fg, bold = true).apply {
            background = rounded(context, bg, 999)
            setPadding(dp(context, 9), dp(context, 4), dp(context, 9), dp(context, 4))
        }

    fun action(context: Context, label: String, background: Int = GREEN, foreground: Int = Color.WHITE): Button =
        Button(context).apply {
            text = label
            textSize = 14f
            isAllCaps = false
            setTextColor(foreground)
            backgroundTintList = ColorStateList.valueOf(background)
            minHeight = dp(context, 44)
        }

    fun small(context: Context, label: String, onClick: () -> Unit): TextView =
        text(context, label, 12f, GREEN, bold = true).apply {
            setPadding(dp(context, 8), dp(context, 6), dp(context, 8), dp(context, 6))
            isClickable = true
            setOnClickListener { onClick() }
        }

    fun divider(context: Context): View =
        View(context).apply {
            setBackgroundColor(BORDER)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(context, 1))
        }
}
