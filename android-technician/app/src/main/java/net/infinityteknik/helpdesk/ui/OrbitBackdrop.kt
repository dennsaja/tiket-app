package net.infinityteknik.helpdesk.ui

import android.graphics.*
import android.graphics.drawable.Drawable

class OrbitBackdrop : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    override fun draw(canvas: Canvas) {
        val rect = RectF(bounds)
        paint.style = Paint.Style.FILL
        paint.shader = LinearGradient(
            0f,
            rect.bottom,
            rect.right,
            0f,
            intArrayOf(Color.rgb(255, 255, 255), Color.rgb(239, 246, 255)),
            null,
            Shader.TileMode.CLAMP
        )
        canvas.drawRoundRect(rect, 48f, 48f, paint)
        paint.shader = null
        canvas.save()
        val path = Path().apply { addRoundRect(rect, 48f, 48f, Path.Direction.CW) }
        canvas.clipPath(path)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.4f
        paint.color = Color.argb(24, 37, 99, 235)
        for (i in 1..25) {
            val r = i * rect.width() / 20f
            canvas.drawCircle(rect.right + rect.width() * .1f, -rect.height() * .3f, r, paint)
        }
        paint.color = Color.rgb(219, 234, 254)
        paint.strokeWidth = 2f
        canvas.drawRoundRect(rect, 48f, 48f, paint)
        canvas.restore()
    }
    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
    @Deprecated("Deprecated in Android") override fun getOpacity() = PixelFormat.TRANSLUCENT
}
