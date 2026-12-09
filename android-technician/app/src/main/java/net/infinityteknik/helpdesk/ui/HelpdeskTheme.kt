package net.infinityteknik.helpdesk.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.material.button.MaterialButton

object HelpdeskTheme {
    // Clean Telco Light Palette inspired by reference UI
    val canvas = Color.rgb(244, 246, 250)         // #F4F6FA
    val surface = Color.WHITE                     // #FFFFFF
    val subtleSurface = Color.rgb(245, 247, 251)  // #F5F7FB
    val border = Color.rgb(228, 233, 242)         // #E4E9F2
    val dividerHairline = Color.rgb(237, 240, 245)// #EDF0F5
    val dividerDashed = Color.rgb(214, 222, 234)  // #D6DEEA
    val text = Color.rgb(15, 23, 42)              // #0F172A
    val muted = Color.rgb(100, 116, 139)          // #64748B

    // Brand Accents: Crimson Red + Deep Navy + Obsidian Metallic
    val crimson = Color.rgb(237, 2, 38)           // #ED0226
    val crimsonDark = Color.rgb(200, 2, 32)       // #C80220
    val crimsonSoft = Color.rgb(255, 241, 243)    // #FFF1F3
    val crimsonBorder = Color.rgb(252, 205, 213)  // #FCCDD5
    val navy = Color.rgb(0, 26, 65)               // #001A41
    val obsidianTop = Color.rgb(42, 49, 63)       // #2A313F
    val obsidianBottom = Color.rgb(17, 22, 33)    // #111621
    val indigoPillBg = Color.rgb(233, 238, 255)   // #E9EEFF
    val indigoPillText = Color.rgb(30, 58, 138)   // #1E3A8A

    val blue = Color.rgb(237, 2, 38)              // Unified primary accent (#ED0226)
    val green = Color.rgb(5, 150, 105)            // #059669
    val amber = Color.rgb(217, 119, 6)            // #D97706
    val red = Color.rgb(237, 2, 38)               // #ED0226

    // Card & semantic tokens (parity across Beranda, Tiket, & Diagnostik)
    val webCard = Color.WHITE
    val webTile = Color.rgb(246, 248, 252)        // #F6F8FC
    val webBorder = Color.rgb(228, 233, 242)      // #E4E9F2
    val webBlue = Color.rgb(237, 2, 38)           // #ED0226 active highlight
    val webBlueText = Color.rgb(237, 2, 38)
    val webGreen = Color.rgb(5, 150, 105)
    val webGreenBg = Color.rgb(236, 253, 245)
    val webGreenBorder = Color.rgb(167, 243, 208)
    val webAmber = Color.rgb(217, 119, 6)
    val webAmberBg = Color.rgb(255, 251, 235)
    val webAmberBorder = Color.rgb(253, 230, 138)
    val webRed = Color.rgb(237, 2, 38)
    val webRedBg = Color.rgb(255, 241, 243)
    val webRedBorder = Color.rgb(252, 205, 213)
    val webMuted = Color.rgb(100, 116, 139)

    fun dp(context: Context, value: Int) = (value * context.resources.displayMetrics.density + .5f).toInt()

    fun shape(context: Context, fill: Int = surface, radius: Int = 24, stroke: Int = border) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(context, radius).toFloat()
        if (stroke != Color.TRANSPARENT) setStroke(dp(context, 1), stroke)
    }

    fun heroObsidian(context: Context, radius: Int = 24) = GradientDrawable(
        GradientDrawable.Orientation.TL_BR,
        intArrayOf(obsidianTop, obsidianBottom)
    ).apply {
        cornerRadius = dp(context, radius).toFloat()
    }

    fun gradientWarmStrip(context: Context, radius: Int = 18) = GradientDrawable(
        GradientDrawable.Orientation.LEFT_RIGHT,
        intArrayOf(crimson, Color.rgb(249, 115, 22))
    ).apply {
        cornerRadius = dp(context, radius).toFloat()
    }

    fun dashedDivider(context: Context): View = View(context).apply {
        setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        background = GradientDrawable().apply {
            shape = GradientDrawable.LINE
            setStroke(dp(context, 1), dividerDashed, dp(context, 6).toFloat(), dp(context, 5).toFloat())
        }
    }

    fun hairlineDivider(context: Context): View = View(context).apply {
        setBackgroundColor(dividerHairline)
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
        minHeight = dp(context, 46)
        insetTop = 0
        insetBottom = 0
        cornerRadius = dp(context, 99)
        setTextColor(if (primary) Color.WHITE else crimson)
        backgroundTintList = ColorStateList.valueOf(if (primary) crimson else surface)
        strokeWidth = if (primary) 0 else dp(context, 1)
        strokeColor = ColorStateList.valueOf(if (primary) Color.TRANSPARENT else crimson)
        setOnClickListener { onClick() }
        interactive(this)
    }

    fun neutralButton(context: Context, label: String, onClick: () -> Unit) = MaterialButton(context).apply {
        text = label
        textSize = 13f
        letterSpacing = 0f
        isAllCaps = false
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        minHeight = dp(context, 46)
        insetTop = 0
        insetBottom = 0
        cornerRadius = dp(context, 99)
        setTextColor(HelpdeskTheme.text)
        backgroundTintList = ColorStateList.valueOf(surface)
        strokeWidth = dp(context, 1)
        strokeColor = ColorStateList.valueOf(border)
        setOnClickListener { onClick() }
        interactive(this)
    }

    @android.annotation.SuppressLint("ClickableViewAccessibility")
    fun interactive(view: View) {
        view.setOnTouchListener { target, event ->
            val enabled = android.os.Build.VERSION.SDK_INT < 26 || android.animation.ValueAnimator.areAnimatorsEnabled()
            if (enabled) when (event.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> target.animate().scaleX(.98f).scaleY(.98f).setDuration(100).start()
                android.view.MotionEvent.ACTION_UP, android.view.MotionEvent.ACTION_CANCEL -> target.animate().scaleX(1f).scaleY(1f).setDuration(160).start()
            }
            false
        }
    }
}
