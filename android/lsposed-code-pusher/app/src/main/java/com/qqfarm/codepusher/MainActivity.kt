package com.qqfarm.codepusher

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {

    private lateinit var statusBanner: TextView
    private lateinit var enabledCheck: CheckBox
    private lateinit var endpointInput: EditText
    private lateinit var tokenInput: EditText
    private lateinit var accountSpinner: Spinner
    private lateinit var accountSummaryText: TextView
    private lateinit var editAccountBtn: Button
    private lateinit var deleteAccountBtn: Button
    private lateinit var trustSelfSignedCheck: CheckBox
    private lateinit var toastCheck: CheckBox
    private lateinit var testOutput: TextView

    private val savedAccounts = mutableListOf<AccountOption>()
    private var selectedAccountId: String = ""
    private var suppressSpinnerEvent: Boolean = false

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

        // 默认账号 / ID 选择与管理区
        val accountLabel = TextView(this).apply {
            text = "默认账号 / ID（选择已有账号或点击新增，切换即自动保存）"
            textSize = 13f
            setTextColor(Color.parseColor("#374151"))
            setPadding(0, px(14), 0, px(6))
        }
        container.addView(accountLabel)

        val spinnerBox = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(px(6), px(2), px(6), px(2))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F9FAFB"))
                setStroke(px(1), Color.parseColor("#D1D5DB"))
                cornerRadius = px(8).toFloat()
            }
        }
        accountSpinner = Spinner(this).apply {
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                    if (suppressSpinnerEvent) return
                    val nextId = if (position <= 0) {
                        ""
                    } else {
                        savedAccounts.getOrNull(position - 1)?.id.orEmpty()
                    }
                    if (nextId == selectedAccountId) {
                        updateAccountActionState()
                        return
                    }
                    selectedAccountId = nextId
                    updateAccountActionState()
                    persistAccountSelection("已切换默认账号：${currentAccountDisplayText()}")
                }

                override fun onNothingSelected(parent: AdapterView<*>?) {}
            }
        }
        spinnerBox.addView(
            accountSpinner,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        container.addView(
            spinnerBox,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )

        accountSummaryText = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#6B7280"))
            setPadding(0, px(6), 0, px(4))
        }
        container.addView(accountSummaryText)

        val accountBtnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val addAccountBtn = Button(this).apply {
            text = "+ 新增账号"
            setOnClickListener { showAccountEditorDialog(existingIndex = -1) }
        }
        editAccountBtn = Button(this).apply {
            text = "编辑当前"
            setOnClickListener {
                val idx = findSelectedAccountIndex()
                if (idx >= 0) {
                    showAccountEditorDialog(existingIndex = idx)
                }
            }
        }
        deleteAccountBtn = Button(this).apply {
            text = "删除当前"
            setOnClickListener { confirmDeleteSelectedAccount() }
        }
        val rowBtnLp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            rightMargin = px(6)
        }
        val rowLastBtnLp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        accountBtnRow.addView(addAccountBtn, rowBtnLp)
        accountBtnRow.addView(editAccountBtn, rowBtnLp)
        accountBtnRow.addView(deleteAccountBtn, rowLastBtnLp)
        container.addView(
            accountBtnRow,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(4) },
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
        savedAccounts.clear()
        savedAccounts.addAll(current.savedAccounts)
        selectedAccountId = current.accountId
        refreshAccountSpinner()
        trustSelfSignedCheck.isChecked = current.trustSelfSigned
        toastCheck.isChecked = current.showToast
    }

    private fun findSelectedAccountIndex(): Int {
        if (selectedAccountId.isBlank()) return -1
        return savedAccounts.indexOfFirst { it.id == selectedAccountId }
    }

    private fun currentAccountDisplayText(): String {
        val idx = findSelectedAccountIndex()
        return if (idx >= 0) {
            savedAccounts[idx].displayText()
        } else {
            "自动匹配（留空）"
        }
    }

    private fun refreshAccountSpinner() {
        val items = ArrayList<String>(savedAccounts.size + 1)
        items.add("自动匹配（留空，仅单账号或走后台默认）")
        for (item in savedAccounts) {
            items.add(item.displayText())
        }
        val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, items).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        suppressSpinnerEvent = true
        accountSpinner.adapter = adapter
        val idx = findSelectedAccountIndex()
        val targetPos = if (idx >= 0) idx + 1 else 0
        accountSpinner.setSelection(targetPos, false)
        accountSpinner.post { suppressSpinnerEvent = false }
        updateAccountActionState()
    }

    private fun updateAccountActionState() {
        val idx = findSelectedAccountIndex()
        val hasSelected = idx >= 0
        editAccountBtn.isEnabled = hasSelected
        deleteAccountBtn.isEnabled = hasSelected
        accountSummaryText.text = if (hasSelected) {
            val acc = savedAccounts[idx]
            "当前推送目标：${acc.displayText()}（实际提交 accountId=${acc.id}，已保存 ${savedAccounts.size} 个）"
        } else {
            "当前推送目标：自动匹配（留空，已保存 ${savedAccounts.size} 个账号，可点「+ 新增账号」快速录入）"
        }
    }

    private fun showAccountEditorDialog(existingIndex: Int) {
        val isEdit = existingIndex in savedAccounts.indices
        val existing = if (isEdit) savedAccounts[existingIndex] else null
        val dp = resources.displayMetrics.density
        fun px(v: Int): Int = (v * dp).toInt()

        val dialogContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(20), px(12), px(20), px(4))
        }

        val idLabel = TextView(this).apply {
            text = "账号 ID / 面板备注名（必填）"
            textSize = 13f
            setTextColor(Color.parseColor("#374151"))
        }
        val idInput = EditText(this).apply {
            hint = "例如：1、2、1001 或面板里的账号备注"
            setSingleLine(true)
            if (existing != null) setText(existing.id)
        }

        val aliasLabel = TextView(this).apply {
            text = "显示别名（选填，便于下拉区分）"
            textSize = 13f
            setTextColor(Color.parseColor("#374151"))
            setPadding(0, px(10), 0, 0)
        }
        val aliasInput = EditText(this).apply {
            hint = "例如：龙王、龙二、小号"
            setSingleLine(true)
            if (existing != null) setText(existing.label)
        }

        dialogContainer.addView(idLabel)
        dialogContainer.addView(idInput)
        dialogContainer.addView(aliasLabel)
        dialogContainer.addView(aliasInput)

        val dialog = AlertDialog.Builder(this)
            .setTitle(if (isEdit) "编辑账号" else "新增账号")
            .setView(dialogContainer)
            .setNegativeButton("取消", null)
            .setPositiveButton(if (isEdit) "保存修改" else "添加并选中", null)
            .create()

        dialog.setOnShowListener {
            val confirmBtn = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            confirmBtn.setOnClickListener {
                val cleanId = idInput.text.toString().trim()
                val cleanAlias = aliasInput.text.toString().trim()
                if (cleanId.isEmpty()) {
                    Toast.makeText(this, "请填写账号 ID 或备注名", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }

                val newItem = AccountOption(cleanId, cleanAlias)
                if (isEdit) {
                    val dupIndex = savedAccounts.indexOfFirst { it.id == cleanId }
                    if (dupIndex >= 0 && dupIndex != existingIndex) {
                        savedAccounts[dupIndex] = newItem
                        savedAccounts.removeAt(existingIndex)
                    } else {
                        savedAccounts[existingIndex] = newItem
                    }
                } else {
                    val dupIndex = savedAccounts.indexOfFirst { it.id == cleanId }
                    if (dupIndex >= 0) {
                        savedAccounts[dupIndex] = newItem
                    } else {
                        savedAccounts.add(newItem)
                    }
                }

                selectedAccountId = cleanId
                refreshAccountSpinner()
                persistAccountSelection(
                    if (isEdit) "已更新并选中：${newItem.displayText()}" else "已新增并选中：${newItem.displayText()}",
                )
                dialog.dismiss()
            }
        }
        dialog.show()
    }

    private fun confirmDeleteSelectedAccount() {
        val idx = findSelectedAccountIndex()
        if (idx !in savedAccounts.indices) return
        val target = savedAccounts[idx]

        AlertDialog.Builder(this)
            .setTitle("删除已保存账号")
            .setMessage("确认从本地列表中移除「${target.displayText()}」吗？（不影响服务器上的账号）")
            .setNegativeButton("取消", null)
            .setPositiveButton("删除") { _, _ ->
                savedAccounts.removeAt(idx)
                selectedAccountId = savedAccounts.getOrNull(idx)?.id
                    ?: savedAccounts.lastOrNull()?.id
                    ?: ""
                refreshAccountSpinner()
                persistAccountSelection("已移除「${target.displayText()}」，当前：${currentAccountDisplayText()}")
            }
            .show()
    }

    private fun persistAccountSelection(toastText: String) {
        val s = collectSettings()
        Prefs.saveFromUi(this, s)
        Toast.makeText(this, toastText, Toast.LENGTH_SHORT).show()
    }

    private fun collectSettings(): PushSettings {
        return PushSettings(
            enabled = enabledCheck.isChecked,
            endpoint = endpointInput.text.toString().trim(),
            token = tokenInput.text.toString().trim(),
            accountId = selectedAccountId.trim(),
            trustSelfSigned = trustSelfSignedCheck.isChecked,
            showToast = toastCheck.isChecked,
            savedAccounts = savedAccounts.toList(),
        )
    }

    private fun saveSettings() {
        val s = collectSettings()
        val okWorld = Prefs.saveFromUi(this, s)
        val msg = if (okWorld) {
            "配置已保存（目标：${currentAccountDisplayText()}），QQ/微信下次触发即可实时读取"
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
