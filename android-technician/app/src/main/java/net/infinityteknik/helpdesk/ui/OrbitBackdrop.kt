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
            intArrayOf(Color.rgb(255, 255, 255), Color.rgb(255, 243, 245)),
            null,
            Shader.TileMode.CLAMP
        )
        canvas.drawRoundRect(rect, 56f, 56f, paint)
        paint.shader = null
        canvas.save()
        val path = Path().apply { addRoundRect(rect, 56f, 56f, Path.Direction.CW) }
        canvas.clipPath(path)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.4f
        paint.color = Color.argb(26, 237, 2, 38)
        for (i in 1..25) {
            val r = i * rect.width() / 20f
            canvas.drawCircle(rect.right + rect.width() * .1f, -rect.height() * .3f, r, paint)
        }
        paint.color = Color.rgb(252, 205, 213)
        paint.strokeWidth = 2f
        canvas.drawRoundRect(rect, 56f, 56f, paint)
        canvas.restore()
    }
    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
    @Deprecated("Deprecated in Android") override fun getOpacity() = PixelFormat.TRANSLUCENT
}
