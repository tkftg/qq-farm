package com.qqfarm.codepusher

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import de.robv.android.xposed.XposedBridge
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

data class PushResult(
    val ok: Boolean,
    val statusCode: Int,
    val message: String,
)

object CodePusher {
    private const val TARGET_HOST = "gate-obt.nqf.qq.com"
    private const val TARGET_PATH = "/prod/ws"
    private const val DEDUP_WINDOW_MS = 60_000L

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val appContextRef = AtomicReference<Context?>(null)

    @Volatile
    private var lastCode: String = ""

    @Volatile
    private var lastSentAt: Long = 0L

    fun attachContext(context: Context?) {
        if (context == null) return
        val appCtx = context.applicationContext ?: context
        appContextRef.compareAndSet(null, appCtx)
    }

    fun looksLikeGatewayUrl(raw: String?): Boolean {
        if (raw.isNullOrBlank()) return false
        return raw.contains(TARGET_HOST) && raw.contains(TARGET_PATH) && raw.contains("code=")
    }

    fun onGatewayUrlObserved(rawUrl: String, hostPackage: String) {
        if (!looksLikeGatewayUrl(rawUrl)) return
        val parsed = try {
            Uri.parse(rawUrl.trim())
        } catch (_: Throwable) {
            return
        }
        val scheme = parsed.scheme?.lowercase() ?: return
        if (scheme != "wss" && scheme != "ws") return
        if (parsed.host != TARGET_HOST || parsed.path != TARGET_PATH) return
        val code = parsed.getQueryParameter("code")?.trim().orEmpty()
        if (code.length < 4) return

        val now = System.currentTimeMillis()
        synchronized(this) {
            if (code == lastCode && now - lastSentAt < DEDUP_WINDOW_MS) {
                return
            }
            lastCode = code
            lastSentAt = now
        }

        val settings = try {
            Prefs.loadForHook()
        } catch (t: Throwable) {
            XposedBridge.log("[QqFarmCodePusher] 读取配置失败: ${t.message}")
            return
        }
        if (!settings.enabled || settings.endpoint.isBlank() || settings.token.isBlank()) {
            return
        }

        val defaultPlatform = if (hostPackage == "com.tencent.mm") "wx" else "qq"
        val platform = parsed.getQueryParameter("platform")?.takeIf { it == "qq" || it == "wx" } ?: defaultPlatform
        val clientVersion = parsed.getQueryParameter("ver").orEmpty()

        executor.execute {
            val payload = JSONObject().apply {
                put("gatewayUrl", rawUrl.trim())
                put("code", code)
                put("platform", platform)
                if (clientVersion.isNotBlank()) put("clientVersion", clientVersion)
                if (settings.accountId.isNotBlank()) put("accountId", settings.accountId)
                put("source", "lsposed-$hostPackage")
            }
            val result = postJson(settings.endpoint, settings.token, payload, settings.trustSelfSigned)
            XposedBridge.log("[QqFarmCodePusher] 推送完成 ok=${result.ok} http=${result.statusCode} msg=${result.message}")
            if (settings.showToast) {
                val targetTag = if (settings.accountId.isNotBlank()) "（账号 ${settings.accountId}）" else ""
                showToastSafe(
                    if (result.ok) "QQ农场 Code 已自动同步$targetTag" else "QQ农场 Code 同步失败$targetTag(${result.statusCode})",
                )
            }
        }
    }

    fun testPush(settings: PushSettings, callback: (PushResult) -> Unit) {
        executor.execute {
            val res = if (settings.endpoint.isBlank() || settings.token.isBlank()) {
                PushResult(false, 0, "请先填写推送地址与推送密钥")
            } else {
                val payload = JSONObject().apply {
                    put("code", "TEST")
                    if (settings.accountId.isNotBlank()) put("accountId", settings.accountId)
                    put("source", "lsposed-self-test")
                }
                postJson(settings.endpoint, settings.token, payload, settings.trustSelfSigned)
            }
            mainHandler.post { callback(res) }
        }
    }

    private fun postJson(
        endpoint: String,
        token: String,
        payload: JSONObject,
        trustSelfSigned: Boolean,
    ): PushResult {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(endpoint.trim())
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 12_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("X-Push-Token", token.trim())
            }
            if (trustSelfSigned && conn is HttpsURLConnection) {
                applyTrustAll(conn)
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val body = stream?.use {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText()
            }.orEmpty()
            PushResult(code in 200..299, code, body.ifBlank { "HTTP $code" })
        } catch (t: Throwable) {
            PushResult(false, 0, t.message ?: t.javaClass.simpleName)
        } finally {
            conn?.disconnect()
        }
    }

    private fun applyTrustAll(conn: HttpsURLConnection) {
        val trustManagers = arrayOf<TrustManager>(
            object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            },
        )
        val sslContext = SSLContext.getInstance("TLS")
        sslContext.init(null, trustManagers, SecureRandom())
        conn.sslSocketFactory = sslContext.socketFactory
        conn.hostnameVerifier = HostnameVerifier { _, _ -> true }
    }

    private fun showToastSafe(message: String) {
        val ctx = appContextRef.get() ?: return
        mainHandler.post {
            try {
                Toast.makeText(ctx, message, Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {
            }
        }
    }
}
