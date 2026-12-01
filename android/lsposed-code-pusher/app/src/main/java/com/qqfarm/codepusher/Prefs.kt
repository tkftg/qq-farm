package com.qqfarm.codepusher

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import de.robv.android.xposed.XSharedPreferences

data class PushSettings(
    val enabled: Boolean,
    val endpoint: String,
    val token: String,
    val accountId: String,
    val trustSelfSigned: Boolean,
    val showToast: Boolean,
)

object Prefs {
    const val PACKAGE_NAME = "com.qqfarm.codepusher"
    const val PREF_NAME = "qqfarm_code_push_prefs"

    private const val KEY_ENABLED = "enabled"
    private const val KEY_ENDPOINT = "endpoint"
    private const val KEY_TOKEN = "token"
    private const val KEY_ACCOUNT_ID = "account_id"
    private const val KEY_TRUST_SELF_SIGNED = "trust_self_signed"
    private const val KEY_SHOW_TOAST = "show_toast"

    @Volatile
    private var xPrefs: XSharedPreferences? = null

    @SuppressLint("WorldReadableFiles")
    @Suppress("DEPRECATION")
    private fun openAppPrefs(context: Context): Pair<SharedPreferences, Boolean> {
        return try {
            context.getSharedPreferences(PREF_NAME, Context.MODE_WORLD_READABLE) to true
        } catch (_: SecurityException) {
            context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE) to false
        }
    }

    fun isWorldReadableSupported(context: Context): Boolean {
        return openAppPrefs(context).second
    }

    fun loadForUi(context: Context): PushSettings {
        val (sp, _) = openAppPrefs(context)
        return PushSettings(
            enabled = sp.getBoolean(KEY_ENABLED, false),
            endpoint = sp.getString(KEY_ENDPOINT, "") ?: "",
            token = sp.getString(KEY_TOKEN, "") ?: "",
            accountId = sp.getString(KEY_ACCOUNT_ID, "") ?: "",
            trustSelfSigned = sp.getBoolean(KEY_TRUST_SELF_SIGNED, true),
            showToast = sp.getBoolean(KEY_SHOW_TOAST, true),
        )
    }

    fun saveFromUi(context: Context, settings: PushSettings): Boolean {
        val (sp, worldReadable) = openAppPrefs(context)
        sp.edit()
            .putBoolean(KEY_ENABLED, settings.enabled)
            .putString(KEY_ENDPOINT, settings.endpoint.trim())
            .putString(KEY_TOKEN, settings.token.trim())
            .putString(KEY_ACCOUNT_ID, settings.accountId.trim())
            .putBoolean(KEY_TRUST_SELF_SIGNED, settings.trustSelfSigned)
            .putBoolean(KEY_SHOW_TOAST, settings.showToast)
            .apply()
        return worldReadable
    }

    fun loadForHook(): PushSettings {
        val xp = xPrefs ?: XSharedPreferences(PACKAGE_NAME, PREF_NAME).also {
            it.makeWorldReadable()
            xPrefs = it
        }
        xp.reload()
        return PushSettings(
            enabled = xp.getBoolean(KEY_ENABLED, false),
            endpoint = xp.getString(KEY_ENDPOINT, "") ?: "",
            token = xp.getString(KEY_TOKEN, "") ?: "",
            accountId = xp.getString(KEY_ACCOUNT_ID, "") ?: "",
            trustSelfSigned = xp.getBoolean(KEY_TRUST_SELF_SIGNED, true),
            showToast = xp.getBoolean(KEY_SHOW_TOAST, true),
        )
    }
}
