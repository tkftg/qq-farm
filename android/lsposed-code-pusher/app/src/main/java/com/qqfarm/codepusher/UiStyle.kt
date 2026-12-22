package com.qqfarm.codepusher

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.view.View
import android.view.WindowInsetsController
import android.widget.Switch

/**
 * 参考 LSPosed Manager (Material 3 / Material You) 视觉规范的轻量原生调色与绘制工具，
 * 零外部依赖，完整支持浅色与系统深色模式。
 */
data class UiPalette(
    val isDark: Boolean,
    val pageBg: Int,
    val cardBg: Int,
    val cardStroke: Int,
    val accent: Int,
    val accentSoft: Int,
    val accentOnSoft: Int,
    val heroActiveBg: Int,
    val heroWarnBg: Int,
    val heroText: Int,
    val heroSubText: Int,
    val heroBadgeBg: Int,
    val inputBg: Int,
    val inputBorder: Int,
    val inputFocusBorder: Int,
    val textPrimary: Int,
    val textSecondary: Int,
    val textMuted: Int,
    val divider: Int,
    val ripple: Int,
    val switchTrackOff: Int,
    val switchThumbOff: Int,
    val danger: Int,
    val dangerSoft: Int,
    val success: Int,
    val successSoft: Int,
    val neutralBadgeBg: Int,
)

object UiStyle {
    fun palette(context: Context): UiPalette {
        val nightMask = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        val isDark = nightMask == Configuration.UI_MODE_NIGHT_YES
        return if (isDark) {
            UiPalette(
                isDark = true,
                pageBg = Color.parseColor("#111318"),
                cardBg = Color.parseColor("#1B1F27"),
                cardStroke = Color.parseColor("#2A303C"),
                accent = Color.parseColor("#8AA4FF"),
                accentSoft = Color.parseColor("#242D47"),
                accentOnSoft = Color.parseColor("#DCE4FF"),
                heroActiveBg = Color.parseColor("#2C479E"),
                heroWarnBg = Color.parseColor("#92400E"),
                heroText = Color.parseColor("#FFFFFF"),
                heroSubText = Color.parseColor("#DBE4FF"),
                heroBadgeBg = Color.parseColor("#33FFFFFF"),
                inputBg = Color.parseColor("#141820"),
                inputBorder = Color.parseColor("#2E3545"),
                inputFocusBorder = Color.parseColor("#8AA4FF"),
                textPrimary = Color.parseColor("#F3F4F6"),
                textSecondary = Color.parseColor("#A5B0C4"),
                textMuted = Color.parseColor("#737E94"),
                divider = Color.parseColor("#262C38"),
                ripple = Color.parseColor("#338AA4FF"),
                switchTrackOff = Color.parseColor("#374151"),
                switchThumbOff = Color.parseColor("#9CA3AF"),
                danger = Color.parseColor("#F87171"),
                dangerSoft = Color.parseColor("#3A1D22"),
                success = Color.parseColor("#4ADE80"),
                successSoft = Color.parseColor("#163324"),
                neutralBadgeBg = Color.parseColor("#252B36"),
            )
        } else {
            UiPalette(
                isDark = false,
                pageBg = Color.parseColor("#F4F6FA"),
                cardBg = Color.parseColor("#FFFFFF"),
                cardStroke = Color.parseColor("#E6EAF2"),
                accent = Color.parseColor("#3B5BDB"),
                accentSoft = Color.parseColor("#E8EEFF"),
                accentOnSoft = Color.parseColor("#243A96"),
                heroActiveBg = Color.parseColor("#3B5BDB"),
                heroWarnBg = Color.parseColor("#C2670A"),
                heroText = Color.parseColor("#FFFFFF"),
                heroSubText = Color.parseColor("#E6ECFF"),
                heroBadgeBg = Color.parseColor("#2EFFFFFF"),
                inputBg = Color.parseColor("#F2F5FA"),
                inputBorder = Color.parseColor("#DCE2EE"),
                inputFocusBorder = Color.parseColor("#3B5BDB"),
                textPrimary = Color.parseColor("#111827"),
                textSecondary = Color.parseColor("#5A6475"),
                textMuted = Color.parseColor("#8A94A6"),
                divider = Color.parseColor("#ECEFF5"),
                ripple = Color.parseColor("#263B5BDB"),
                switchTrackOff = Color.parseColor("#CBD5E1"),
                switchThumbOff = Color.parseColor("#FFFFFF"),
                danger = Color.parseColor("#DC2626"),
                dangerSoft = Color.parseColor("#FEE2E2"),
                success = Color.parseColor("#15803D"),
                successSoft = Color.parseColor("#DCFCE7"),
                neutralBadgeBg = Color.parseColor("#EEF1F7"),
            )
        }
    }

    @Suppress("DEPRECATION")
    fun applySystemBars(activity: Activity, palette: UiPalette) {
        runCatching {
            val win = activity.window ?: return
            val decor = win.decorView ?: return
            win.statusBarColor = palette.pageBg
            win.navigationBarColor = palette.pageBg
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val controller = decor.windowInsetsController ?: win.insetsController ?: return
                val flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                controller.setSystemBarsAppearance(if (palette.isDark) 0 else flags, flags)
            } else {
                var vis = decor.systemUiVisibility
                vis = if (palette.isDark) {
                    vis and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
                } else {
                    vis or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vis = if (palette.isDark) {
                        vis and View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR.inv()
                    } else {
                        vis or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    }
                }
                decor.systemUiVisibility = vis
            }
        }
    }

    fun roundedBg(
        fillColor: Int,
        radiusPx: Float,
        strokeColor: Int? = null,
        strokeWidthPx: Int = 0,
    ): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fillColor)
            cornerRadius = radiusPx
            if (strokeColor != null && strokeWidthPx > 0) {
                setStroke(strokeWidthPx, strokeColor)
            }
        }
    }

    fun circleBg(
        fillColor: Int,
        strokeColor: Int? = null,
        strokeWidthPx: Int = 0,
    ): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(fillColor)
            if (strokeColor != null && strokeWidthPx > 0) {
                setStroke(strokeWidthPx, strokeColor)
            }
        }
    }

    fun rippleRounded(
        fillColor: Int,
        rippleColor: Int,
        radiusPx: Float,
        strokeColor: Int? = null,
        strokeWidthPx: Int = 0,
    ): Drawable {
        val content = roundedBg(fillColor, radiusPx, strokeColor, strokeWidthPx)
        val mask = roundedBg(Color.WHITE, radiusPx)
        return RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask)
    }

    fun styleSwitch(sw: Switch, palette: UiPalette) {
        val states = arrayOf(
            intArrayOf(android.R.attr.state_checked),
            intArrayOf(-android.R.attr.state_checked),
        )
        val thumbColors = intArrayOf(
            if (palette.isDark) Color.parseColor("#111318") else Color.WHITE,
            palette.switchThumbOff,
        )
        val trackColors = intArrayOf(
            palette.accent,
            palette.switchTrackOff,
        )
        sw.thumbTintList = ColorStateList(states, thumbColors)
        sw.trackTintList = ColorStateList(states, trackColors)
    }
}
