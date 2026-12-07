package net.infinityteknik.helpdesk.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.material.button.MaterialButton

object HelpdeskTheme {
    // Clean Light Mode palette
    val canvas = Color.rgb(244, 246, 250)      // #F4F6FA
    val surface = Color.WHITE                  // #FFFFFF
    val border = Color.rgb(226, 232, 240)      // #E2E8F0
    val text = Color.rgb(15, 23, 42)           // #0F172A
    val muted = Color.rgb(100, 116, 139)       // #64748B
    val blue = Color.rgb(37, 99, 235)          // #2563EB
    val green = Color.rgb(5, 150, 105)         // #059669
    val amber = Color.rgb(217, 119, 6)         // #D97706
    val red = Color.rgb(220, 38, 38)           // #DC2626

    // Web Light Mode parity tokens (for Redaman / Diagnostik & clean cards)
    val webCard = Color.WHITE
    val webTile = Color.rgb(248, 250, 252)     // #F8FAFC
    val webBorder = Color.rgb(226, 232, 240)   // #E2E8F0
    val webBlue = Color.rgb(37, 99, 235)
    val webBlueText = Color.rgb(37, 99, 235)
    val webGreen = Color.rgb(5, 150, 105)
    val webGreenBg = Color.rgb(236, 253, 245)
    val webGreenBorder = Color.rgb(167, 243, 208)
    val webAmber = Color.rgb(217, 119, 6)
    val webAmberBg = Color.rgb(255, 251, 235)
    val webAmberBorder = Color.rgb(253, 230, 138)
    val webRed = Color.rgb(220, 38, 38)
    val webRedBg = Color.rgb(254, 242, 242)
    val webRedBorder = Color.rgb(254, 202, 202)
    val webMuted = Color.rgb(100, 116, 139)

    fun dp(context: Context, value: Int) = (value * context.resources.displayMetrics.density + .5f).toInt()
    fun shape(context: Context, fill: Int = surface, radius: Int = 22, stroke: Int = border) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(context, radius).toFloat()
        if (stroke != Color.TRANSPARENT) setStroke(dp(context, 1), stroke)
    }
    fun column(context: Context, padding: Int = 0) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(context, padding), dp(context, padding), dp(context, padding), dp(context, padding))
    }
    fun text(context: Context, value: String, size: Float = 14f, color: Int = text, bold: Boolean = false) = TextView(context).apply {
        text = value
        textSize = size
        setTextColor(color)
        typeface = Typeface.create(if (bold) "sans-serif-medium" else "sans-serif", Typeface.NORMAL)
        if (size >= 24f) letterSpacing = -.04f
        setLineSpacing(dp(context, 3).toFloat(), 1f)
    }
    fun mono(context: Context, value: String, size: Float = 13f, color: Int = text, bold: Boolean = false) = TextView(context).apply {
        text = value
        textSize = size
        setTextColor(color)
        typeface = Typeface.create(Typeface.MONOSPACE, if (bold) Typeface.BOLD else Typeface.NORMAL)
        setLineSpacing(dp(context, 2).toFloat(), 1f)
    }
    fun pillBadge(
        context: Context,
        label: String,
        textColor: Int,
        fillColor: Int,
        borderColor: Int,
        monoFont: Boolean = false
    ) = TextView(context).apply {
        text = label
        textSize = 10.5f
        setTextColor(textColor)
        typeface = Typeface.create(if (monoFont) Typeface.MONOSPACE else Typeface.DEFAULT, Typeface.BOLD)
        setPadding(dp(context, 10), dp(context, 4), dp(context, 10), dp(context, 4))
        background = shape(context, fillColor, 99, borderColor)
    }
    fun button(context: Context, label: String, primary: Boolean = false, onClick: () -> Unit) = MaterialButton(context).apply {
        text = label
        textSize = 13f
        letterSpacing = 0f
        isAllCaps = false
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        minHeight = dp(context, 48)
        insetTop = 0
        insetBottom = 0
        cornerRadius = dp(context, 14)
        setTextColor(if (primary) Color.WHITE else HelpdeskTheme.text)
        backgroundTintList = ColorStateList.valueOf(if (primary) blue else surface)
        strokeWidth = if (primary) 0 else dp(context, 1)
        strokeColor = ColorStateList.valueOf(border)
        setOnClickListener { onClick() }
        interactive(this)
    }
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    fun interactive(view: android.view.View) {
        view.setOnTouchListener { target, event ->
            val enabled = android.os.Build.VERSION.SDK_INT < 26 || android.animation.ValueAnimator.areAnimatorsEnabled()
            if (enabled) when(event.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> target.animate().scaleX(.98f).scaleY(.98f).setDuration(100).start()
                android.view.MotionEvent.ACTION_UP, android.view.MotionEvent.ACTION_CANCEL -> target.animate().scaleX(1f).scaleY(1f).setDuration(160).start()
            }
            false
        }
    }
}
