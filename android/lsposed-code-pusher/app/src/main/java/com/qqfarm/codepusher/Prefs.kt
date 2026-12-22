package com.qqfarm.codepusher

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import de.robv.android.xposed.XSharedPreferences
import org.json.JSONArray
import org.json.JSONObject

data class AccountOption(
    val id: String,
    val label: String = "",
) {
    fun displayText(): String {
        val cleanId = id.trim()
        val cleanLabel = label.trim()
        return if (cleanLabel.isNotEmpty() && cleanLabel != cleanId) {
            "$cleanLabel ($cleanId)"
        } else {
            cleanId
        }
    }
}

data class PushSettings(
    val enabled: Boolean,
    val endpoint: String,
    val token: String,
    val accountId: String,
    val trustSelfSigned: Boolean,
    val showToast: Boolean,
    val savedAccounts: List<AccountOption> = emptyList(),
)

object Prefs {
    const val PACKAGE_NAME = "com.qqfarm.codepusher"
    const val PREF_NAME = "qqfarm_code_push_prefs"

    private const val KEY_ENABLED = "enabled"
    private const val KEY_ENDPOINT = "endpoint"
    private const val KEY_TOKEN = "token"
    private const val KEY_ACCOUNT_ID = "account_id"
    private const val KEY_SAVED_ACCOUNTS = "saved_accounts_json"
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

    fun normalizeAccounts(
        raw: List<AccountOption>,
        ensureAccountId: String = "",
    ): List<AccountOption> {
        val seen = LinkedHashMap<String, AccountOption>()
        for (item in raw) {
            val cleanId = item.id.trim()
            if (cleanId.isEmpty()) continue
            val cleanLabel = item.label.trim()
            val prev = seen[cleanId]
            if (prev == null || (prev.label.isEmpty() && cleanLabel.isNotEmpty())) {
                seen[cleanId] = AccountOption(cleanId, cleanLabel)
            }
        }
        val cleanEnsure = ensureAccountId.trim()
        if (cleanEnsure.isNotEmpty() && !seen.containsKey(cleanEnsure)) {
            seen[cleanEnsure] = AccountOption(cleanEnsure, "")
        }
        return seen.values.toList()
    }

    private fun parseAccountsJson(rawJson: String?): List<AccountOption> {
        if (rawJson.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(rawJson)
            val list = ArrayList<AccountOption>(arr.length())
            for (i in 0 until arr.length()) {
                val elem = arr.opt(i)
                when (elem) {
                    is JSONObject -> {
                        val id = elem.optString("id", "").trim()
                        val label = elem.optString("label", "").trim()
                        if (id.isNotEmpty()) {
                            list.add(AccountOption(id, label))
                        }
                    }
                    is String -> {
                        val id = elem.trim()
                        if (id.isNotEmpty()) {
                            list.add(AccountOption(id, ""))
                        }
                    }
                }
            }
            list
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun serializeAccountsJson(accounts: List<AccountOption>): String {
        val arr = JSONArray()
        for (item in normalizeAccounts(accounts)) {
            val obj = JSONObject()
            obj.put("id", item.id)
            if (item.label.isNotEmpty()) {
                obj.put("label", item.label)
            }
            arr.put(obj)
        }
        return arr.toString()
    }

    fun loadForUi(context: Context): PushSettings {
        val (sp, _) = openAppPrefs(context)
        val accountId = (sp.getString(KEY_ACCOUNT_ID, "") ?: "").trim()
        val parsedAccounts = parseAccountsJson(sp.getString(KEY_SAVED_ACCOUNTS, null))
        val mergedAccounts = normalizeAccounts(parsedAccounts, ensureAccountId = accountId)
        return PushSettings(
            enabled = sp.getBoolean(KEY_ENABLED, false),
            endpoint = sp.getString(KEY_ENDPOINT, "") ?: "",
            token = sp.getString(KEY_TOKEN, "") ?: "",
            accountId = accountId,
            trustSelfSigned = sp.getBoolean(KEY_TRUST_SELF_SIGNED, true),
            showToast = sp.getBoolean(KEY_SHOW_TOAST, true),
            savedAccounts = mergedAccounts,
        )
    }

    fun saveFromUi(context: Context, settings: PushSettings): Boolean {
        val (sp, worldReadable) = openAppPrefs(context)
        val cleanAccountId = settings.accountId.trim()
        val normalizedAccounts = normalizeAccounts(settings.savedAccounts, ensureAccountId = cleanAccountId)
        sp.edit()
            .putBoolean(KEY_ENABLED, settings.enabled)
            .putString(KEY_ENDPOINT, settings.endpoint.trim())
            .putString(KEY_TOKEN, settings.token.trim())
            .putString(KEY_ACCOUNT_ID, cleanAccountId)
            .putString(KEY_SAVED_ACCOUNTS, serializeAccountsJson(normalizedAccounts))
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
            accountId = (xp.getString(KEY_ACCOUNT_ID, "") ?: "").trim(),
            trustSelfSigned = xp.getBoolean(KEY_TRUST_SELF_SIGNED, true),
            showToast = xp.getBoolean(KEY_SHOW_TOAST, true),
        )
    }
}
