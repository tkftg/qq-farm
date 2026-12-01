package com.qqfarm.codepusher

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {

    private lateinit var statusBanner: TextView
    private lateinit var enabledCheck: CheckBox
    private lateinit var endpointInput: EditText
    private lateinit var tokenInput: EditText
    private lateinit var accountIdInput: EditText
    private lateinit var trustSelfSignedCheck: CheckBox
    private lateinit var toastCheck: CheckBox
    private lateinit var testOutput: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val dp = resources.displayMetrics.density
        fun px(v: Int): Int = (v * dp).toInt()

        val root = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(18), px(18), px(18), px(28))
        }
        root.addView(container)

        val title = TextView(this).apply {
            text = "QQ农场自动推 Code（LSPosed 模块）"
            textSize = 19f
            setTextColor(Color.parseColor("#111827"))
        }
        container.addView(title)

        statusBanner = TextView(this).apply {
            textSize = 13f
            setPadding(px(12), px(10), px(12), px(10))
            setTextColor(Color.parseColor("#1F2937"))
        }
        val bannerLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
            topMargin = px(12)
            bottomMargin = px(12)
        }
        container.addView(statusBanner, bannerLp)

        enabledCheck = CheckBox(this).apply {
            text = "启用自动监听并推送 Code"
        }
        container.addView(enabledCheck)

        fun addLabeledInput(label: String, hintText: String, password: Boolean = false): EditText {
            val tv = TextView(this).apply {
                text = label
                textSize = 13f
                setTextColor(Color.parseColor("#374151"))
                setPadding(0, px(12), 0, px(4))
            }
            container.addView(tv)
            return EditText(this).apply {
                hint = hintText
                setSingleLine(true)
                if (password) {
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                }
                container.addView(this)
            }
        }

        endpointInput = addLabeledInput(
            "网站推送接口地址（来自后台 → 系统配置）",
            "例如：https://47.116.108.81:9543/api/public/code-push",
        )
        tokenInput = addLabeledInput(
            "推送密钥（X-Push-Token）",
            "粘贴后台生成的 48 位密钥",
            password = true,
        )
        accountIdInput = addLabeledInput(
            "默认账号 ID / 备注（可选，多账号建议填写）",
            "例如：1（留空则仅 1 个账号时自动匹配）",
        )

        trustSelfSignedCheck = CheckBox(this).apply {
            text = "信任自签 HTTPS 证书（IP:9443 / 9543 建议开启）"
        }
        val checkLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = px(10) }
        container.addView(trustSelfSignedCheck, checkLp)

        toastCheck = CheckBox(this).apply {
            text = "推送结果弹窗提示（Toast）"
        }
        container.addView(toastCheck, checkLp)

        val saveBtn = Button(this).apply {
            text = "保存配置"
            setOnClickListener { saveSettings() }
        }
        val btnLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = px(16) }
        container.addView(saveBtn, btnLp)

        val testBtn = Button(this).apply {
            text = "测试连接并校验密钥（不修改线上账号）"
            setOnClickListener { runConnectionTest() }
        }
        val testLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = px(8) }
        container.addView(testBtn, testLp)

        testOutput = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#4B5563"))
            setPadding(0, px(12), 0, 0)
        }
        container.addView(testOutput)

        setContentView(root)
        loadCurrentSettings()
    }

    private fun loadCurrentSettings() {
        val worldReadable = Prefs.isWorldReadableSupported(this)
        statusBanner.setBackgroundColor(
            Color.parseColor(if (worldReadable) "#ECFDF5" else "#FEF3C7"),
        )
        statusBanner.text = if (worldReadable) {
            "LSPosed 共享配置已就绪（New XSharedPreferences 生效）。请在 LSPosed 中勾选作用域：QQ、微信，改完配置直接打开 QQ 农场即可。"
        } else {
            "提示：当前未检测到 LSPosed 启用本模块（无法写入共享配置 MODE_WORLD_READABLE）。请先到 LSPosed 管理器中启用模块并勾选 QQ/微信后重启本应用。"
        }

        val current = Prefs.loadForUi(this)
        enabledCheck.isChecked = current.enabled
        endpointInput.setText(current.endpoint)
        tokenInput.setText(current.token)
        accountIdInput.setText(current.accountId)
        trustSelfSignedCheck.isChecked = current.trustSelfSigned
        toastCheck.isChecked = current.showToast
    }

    private fun collectSettings(): PushSettings {
        return PushSettings(
            enabled = enabledCheck.isChecked,
            endpoint = endpointInput.text.toString().trim(),
            token = tokenInput.text.toString().trim(),
            accountId = accountIdInput.text.toString().trim(),
            trustSelfSigned = trustSelfSignedCheck.isChecked,
            showToast = toastCheck.isChecked,
        )
    }

    private fun saveSettings() {
        val s = collectSettings()
        val okWorld = Prefs.saveFromUi(this, s)
        val msg = if (okWorld) {
            "配置已保存，QQ/微信下次触发即可实时读取"
        } else {
            "配置已保存（私有模式）：请在 LSPosed 启用本模块后重新点一次保存"
        }
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
    }

    private fun runConnectionTest() {
        val s = collectSettings()
        Prefs.saveFromUi(this, s)
        testOutput.text = "正在请求 ${s.endpoint} ..."
        CodePusher.testPush(s) { res ->
            val hint = when {
                res.statusCode == 200 -> "测试成功，密钥与地址均正确"
                res.statusCode == 400 && res.message.contains("缺少有效") -> "连通与密钥校验成功（测试占位 code 被正常拦截，可放心使用）"
                res.statusCode == 401 -> "密钥错误（401），请核对后台密钥"
                res.statusCode == 403 -> "后台未开启专用推 Code 接口（403）"
                else -> "返回状态 HTTP ${res.statusCode}"
            }
            testOutput.text = "$hint\n响应详情：${res.message}"
        }
    }
}
