package com.qqfarm.codepusher

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {

    private lateinit var palette: UiPalette

    private lateinit var heroCard: LinearLayout
    private lateinit var heroIconText: TextView
    private lateinit var heroTitleText: TextView
    private lateinit var heroSubtitleText: TextView

    private lateinit var masterSwitchCard: LinearLayout
    private lateinit var masterSwitchSubtitle: TextView
    private lateinit var enabledSwitch: Switch

    private lateinit var accountCountText: TextView
    private lateinit var accountListContainer: LinearLayout

    private lateinit var endpointInput: EditText
    private lateinit var tokenInput: EditText
    private lateinit var tokenToggleBtn: TextView
    private var tokenVisible: Boolean = false

    private lateinit var trustSelfSignedSwitch: Switch
    private lateinit var toastSwitch: Switch

    private lateinit var testResultCard: LinearLayout
    private lateinit var testResultTitle: TextView
    private lateinit var testResultDetail: TextView

    private val savedAccounts = mutableListOf<AccountOption>()
    private var selectedAccountId: String = ""
    private var suppressSwitchEvents: Boolean = false

    private fun px(dpVal: Int): Int = (dpVal * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        palette = UiStyle.palette(this)

        val root = ScrollView(this).apply {
            setBackgroundColor(palette.pageBg)
            isFillViewport = true
            overScrollMode = View.OVER_SCROLL_ALWAYS
        }

        val basePadH = px(16)
        val basePadTop = px(14)
        val basePadBottom = px(32)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(basePadH, basePadTop, basePadH, basePadBottom)
        }
        root.addView(container)

        // 1. 顶部标题栏（参考 LSPosed Manager 无 ActionBar 现代顶栏）
        container.addView(buildHeaderBar())

        // 2. 顶部激活状态大卡片（参考 LSPosed 首页 Hero Status Card）
        heroCard = buildHeroStatusCard()
        container.addView(
            heroCard,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(14) },
        )

        // 3. 模块总开关高亮胶囊卡片（参考 LSPosed 模块详情页主开关条）
        masterSwitchCard = buildMasterSwitchCard()
        container.addView(
            masterSwitchCard,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(12) },
        )

        // 4. 默认账号 / ID 分组卡片（高频操作前置，一键点选切换）
        container.addView(buildAccountSectionHeader())
        val accountCard = createCardContainer(padV = 8, padH = 8)
        accountListContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        accountCard.addView(accountListContainer)
        container.addView(
            accountCard,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )

        // 5. 推送服务配置卡片
        container.addView(createSectionLabel("推送服务配置"))
        container.addView(buildServerConfigCard())

        // 6. 运行选项卡片
        container.addView(createSectionLabel("运行选项"))
        container.addView(buildOptionsCard())

        // 7. 底部操作按钮区
        val saveBtn = createPillButton(
            text = "保存全部配置",
            fillColor = palette.accent,
            textColor = if (palette.isDark) Color.parseColor("#111318") else Color.WHITE,
            heightDp = 48,
        ) { saveSettings() }
        container.addView(
            saveBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(20) },
        )

        val testBtn = createPillButton(
            text = "测试连接并校验密钥",
            fillColor = palette.accentSoft,
            textColor = palette.accentOnSoft,
            heightDp = 46,
        ) { runConnectionTest() }
        container.addView(
            testBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(10) },
        )

        // 8. 连通性测试反馈卡片（默认隐藏，测试后显示）
        testResultCard = buildTestResultCard()
        container.addView(
            testResultCard,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(12) },
        )

        setContentView(root)

        // Android 15/16/17 强制 Edge-to-Edge 适配与安全区处理，并在 DecorView 就绪后再设置系统栏外观
        root.setOnApplyWindowInsetsListener { _, insets ->
            val topInset: Int
            val bottomInset: Int
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
                )
                topInset = bars.top
                bottomInset = bars.bottom
            } else {
                @Suppress("DEPRECATION")
                topInset = insets.systemWindowInsetTop
                @Suppress("DEPRECATION")
                bottomInset = insets.systemWindowInsetBottom
            }
            container.setPadding(
                basePadH,
                basePadTop + topInset,
                basePadH,
                basePadBottom + bottomInset,
            )
            insets
        }
        root.post {
            UiStyle.applySystemBars(this, palette)
            root.requestApplyInsets()
        }

        loadCurrentSettings()
    }

    private fun buildHeaderBar(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(4), px(4), px(4), px(2))
        }

        val logoView = ImageView(this).apply {
            setImageResource(R.drawable.ic_module_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
        }
        bar.addView(
            logoView,
            LinearLayout.LayoutParams(px(40), px(40)).apply { rightMargin = px(12) },
        )

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = "QQ农场自动推 Code"
            textSize = 21f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
        }
        val subTv = TextView(this).apply {
            text = "LSPosed 模块控制台"
            textSize = 12f
            setTextColor(palette.textSecondary)
            setPadding(0, px(2), 0, 0)
        }
        titleCol.addView(titleTv)
        titleCol.addView(subTv)
        bar.addView(
            titleCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )

        val versionName = runCatching {
            @Suppress("DEPRECATION")
            packageManager.getPackageInfo(packageName, 0).versionName
        }.getOrNull().orEmpty().ifBlank { "1.2.0" }

        val versionBadge = TextView(this).apply {
            text = "v$versionName"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.accentOnSoft)
            setPadding(px(10), px(4), px(10), px(4))
            background = UiStyle.roundedBg(palette.accentSoft, px(99).toFloat())
        }
        bar.addView(versionBadge)
        return bar
    }

    private fun buildHeroStatusCard(): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(18), px(18), px(18), px(18))
            background = UiStyle.roundedBg(palette.heroActiveBg, px(20).toFloat())
        }

        val iconCircle = FrameLayout(this).apply {
            background = UiStyle.circleBg(palette.heroBadgeBg)
        }
        heroIconText = TextView(this).apply {
            text = "✓"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.heroText)
            gravity = Gravity.CENTER
        }
        iconCircle.addView(
            heroIconText,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
        card.addView(
            iconCircle,
            LinearLayout.LayoutParams(px(44), px(44)).apply { rightMargin = px(14) },
        )

        val textCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        heroTitleText = TextView(this).apply {
            textSize = 17f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.heroText)
        }
        heroSubtitleText = TextView(this).apply {
            textSize = 12.5f
            setTextColor(palette.heroSubText)
            setLineSpacing(px(2).toFloat(), 1f)
            setPadding(0, px(4), 0, 0)
        }
        textCol.addView(heroTitleText)
        textCol.addView(heroSubtitleText)
        card.addView(
            textCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        return card
    }

    private fun buildMasterSwitchCard(): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(18), px(14), px(16), px(14))
            isClickable = true
            isFocusable = true
        }

        val textCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = "启用自动监听并推送 Code"
            textSize = 15.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
        }
        masterSwitchSubtitle = TextView(this).apply {
            textSize = 12f
            setTextColor(palette.textSecondary)
            setPadding(0, px(2), 0, 0)
        }
        textCol.addView(titleTv)
        textCol.addView(masterSwitchSubtitle)
        card.addView(
            textCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = px(12)
            },
        )

        enabledSwitch = Switch(this).apply {
            UiStyle.styleSwitch(this, palette)
            setOnCheckedChangeListener { _, isChecked ->
                updateMasterSwitchAppearance(isChecked)
                if (!suppressSwitchEvents) {
                    persistSettingsSilently(
                        if (isChecked) "已开启自动推送" else "已暂停自动推送",
                    )
                }
            }
        }
        card.addView(enabledSwitch)
        card.setOnClickListener { enabledSwitch.toggle() }
        return card
    }

    private fun updateMasterSwitchAppearance(enabled: Boolean) {
        val fill = if (enabled) palette.accentSoft else palette.cardBg
        val stroke = if (enabled) palette.accent else palette.cardStroke
        masterSwitchCard.background = UiStyle.rippleRounded(
            fillColor = fill,
            rippleColor = palette.ripple,
            radiusPx = px(20).toFloat(),
            strokeColor = stroke,
            strokeWidthPx = px(1),
        )
        masterSwitchSubtitle.text = if (enabled) {
            "运行中 · 打开 QQ / 微信农场时自动抓取同步"
        } else {
            "已暂停 · 开启后将自动监听网关握手"
        }
        masterSwitchSubtitle.setTextColor(if (enabled) palette.accentOnSoft else palette.textSecondary)
    }

    private fun createSectionLabel(title: String): TextView {
        return TextView(this).apply {
            text = title
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.accent)
            setPadding(px(6), px(18), px(6), px(8))
        }
    }

    private fun buildAccountSectionHeader(): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(6), px(18), px(2), px(8))
        }

        val leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = "默认账号 / ID"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.accent)
        }
        accountCountText = TextView(this).apply {
            textSize = 11.5f
            setTextColor(palette.textMuted)
            setPadding(px(8), 0, 0, 0)
        }
        leftCol.addView(titleTv)
        leftCol.addView(accountCountText)
        row.addView(
            leftCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )

        val addBtn = TextView(this).apply {
            text = "+ 新增账号"
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.accentOnSoft)
            setPadding(px(12), px(6), px(12), px(6))
            background = UiStyle.rippleRounded(
                fillColor = palette.accentSoft,
                rippleColor = palette.ripple,
                radiusPx = px(99).toFloat(),
            )
            isClickable = true
            isFocusable = true
            setOnClickListener { showAccountEditorDialog(existingIndex = -1) }
        }
        row.addView(addBtn)
        return row
    }

    private fun createCardContainer(padV: Int = 14, padH: Int = 16): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(padH), px(padV), px(padH), px(padV))
            background = UiStyle.roundedBg(
                fillColor = palette.cardBg,
                radiusPx = px(18).toFloat(),
                strokeColor = palette.cardStroke,
                strokeWidthPx = px(1),
            )
        }
    }

    private fun buildServerConfigCard(): View {
        val card = createCardContainer(padV = 16, padH = 16)

        val epLabel = TextView(this).apply {
            text = "网站推送接口地址"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
            setPadding(px(2), 0, 0, px(6))
        }
        card.addView(epLabel)

        endpointInput = createStyledEditText(
            hintText = "例如：https://47.116.108.81:9543/api/public/code-push",
            inputMode = "uri",
        )
        card.addView(
            endpointInput,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )

        val epHint = TextView(this).apply {
            text = "来自面板「后台 → 系统配置 → 自动推 Code」"
            textSize = 11.5f
            setTextColor(palette.textMuted)
            setPadding(px(2), px(5), 0, px(14))
        }
        card.addView(epHint)

        val tokenLabelRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(2), 0, 0, px(6))
        }
        val tokenLabel = TextView(this).apply {
            text = "推送密钥（X-Push-Token）"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
        }
        tokenLabelRow.addView(
            tokenLabel,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        tokenToggleBtn = TextView(this).apply {
            text = "显示"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.accent)
            setPadding(px(8), px(2), px(4), px(2))
            isClickable = true
            isFocusable = true
            setOnClickListener { toggleTokenVisibility() }
        }
        tokenLabelRow.addView(tokenToggleBtn)
        card.addView(tokenLabelRow)

        tokenInput = createStyledEditText(
            hintText = "粘贴后台生成的 48 位密钥",
            inputMode = "password",
        )
        card.addView(
            tokenInput,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        return card
    }

    private fun toggleTokenVisibility() {
        tokenVisible = !tokenVisible
        val sel = tokenInput.selectionEnd.coerceAtLeast(0)
        tokenInput.inputType = if (tokenVisible) {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        } else {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        tokenInput.setSelection(sel.coerceAtMost(tokenInput.text?.length ?: 0))
        tokenToggleBtn.text = if (tokenVisible) "隐藏" else "显示"
    }

    private fun createStyledEditText(hintText: String, inputMode: String = "text"): EditText {
        val normalBg = UiStyle.roundedBg(
            fillColor = palette.inputBg,
            radiusPx = px(12).toFloat(),
            strokeColor = palette.inputBorder,
            strokeWidthPx = px(1),
        )
        val focusedBg = UiStyle.roundedBg(
            fillColor = palette.inputBg,
            radiusPx = px(12).toFloat(),
            strokeColor = palette.inputFocusBorder,
            strokeWidthPx = px(2),
        )
        return EditText(this).apply {
            hint = hintText
            setHintTextColor(palette.textMuted)
            setTextColor(palette.textPrimary)
            textSize = 14f
            setSingleLine(true)
            setPadding(px(14), px(12), px(14), px(12))
            background = normalBg
            inputType = when (inputMode) {
                "password" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                "uri" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
                else -> InputType.TYPE_CLASS_TEXT
            }
            setOnFocusChangeListener { _, hasFocus ->
                background = if (hasFocus) focusedBg else normalBg
            }
        }
    }

    private fun buildOptionsCard(): View {
        val card = createCardContainer(padV = 4, padH = 0)

        val (row1, sw1) = buildOptionSwitchRow(
            title = "信任自签 HTTPS 证书",
            subtitle = "IP:9443 / 9543 自签证书环境建议开启",
        ) {
            if (!suppressSwitchEvents) {
                persistSettingsSilently("已更新证书校验选项")
            }
        }
        trustSelfSignedSwitch = sw1
        card.addView(row1)

        val divider = View(this).apply {
            setBackgroundColor(palette.divider)
        }
        card.addView(
            divider,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(1)).apply {
                leftMargin = px(16)
                rightMargin = px(16)
            },
        )

        val (row2, sw2) = buildOptionSwitchRow(
            title = "推送结果弹窗提示",
            subtitle = "自动同步成功或失败时显示 Toast 提示",
        ) {
            if (!suppressSwitchEvents) {
                persistSettingsSilently("已更新弹窗提示选项")
            }
        }
        toastSwitch = sw2
        card.addView(row2)

        return card
    }

    private fun buildOptionSwitchRow(
        title: String,
        subtitle: String,
        onChanged: (Boolean) -> Unit,
    ): Pair<LinearLayout, Switch> {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(16), px(14), px(16), px(14))
            background = UiStyle.rippleRounded(
                fillColor = Color.TRANSPARENT,
                rippleColor = palette.ripple,
                radiusPx = px(14).toFloat(),
            )
            isClickable = true
            isFocusable = true
        }

        val textCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = title
            textSize = 14.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
        }
        val subTv = TextView(this).apply {
            text = subtitle
            textSize = 12f
            setTextColor(palette.textSecondary)
            setPadding(0, px(2), 0, 0)
        }
        textCol.addView(titleTv)
        textCol.addView(subTv)
        row.addView(
            textCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = px(12)
            },
        )

        val sw = Switch(this).apply {
            UiStyle.styleSwitch(this, palette)
            setOnCheckedChangeListener { _, isChecked -> onChanged(isChecked) }
        }
        row.addView(sw)
        row.setOnClickListener { sw.toggle() }
        return row to sw
    }

    private fun createPillButton(
        text: String,
        fillColor: Int,
        textColor: Int,
        heightDp: Int,
        onClick: () -> Unit,
    ): TextView {
        return TextView(this).apply {
            this.text = text
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(textColor)
            gravity = Gravity.CENTER
            minHeight = px(heightDp)
            setPadding(px(18), px(12), px(18), px(12))
            background = UiStyle.rippleRounded(
                fillColor = fillColor,
                rippleColor = palette.ripple,
                radiusPx = px(24).toFloat(),
            )
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
    }

    private fun buildTestResultCard(): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(16), px(14), px(16), px(14))
            visibility = View.GONE
        }
        testResultTitle = TextView(this).apply {
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
        }
        testResultDetail = TextView(this).apply {
            textSize = 12f
            setTextColor(palette.textSecondary)
            setPadding(0, px(4), 0, 0)
            setLineSpacing(px(2).toFloat(), 1f)
        }
        card.addView(testResultTitle)
        card.addView(testResultDetail)
        return card
    }

    private fun showTestResult(state: String, title: String, detail: String) {
        val (bg, titleColor) = when (state) {
            "success" -> palette.successSoft to palette.success
            "error" -> palette.dangerSoft to palette.danger
            else -> palette.neutralBadgeBg to palette.textPrimary
        }
        testResultCard.visibility = View.VISIBLE
        testResultCard.background = UiStyle.roundedBg(bg, px(14).toFloat())
        testResultTitle.text = title
        testResultTitle.setTextColor(titleColor)
        testResultDetail.text = detail
        testResultDetail.visibility = if (detail.isBlank()) View.GONE else View.VISIBLE
    }

    private fun loadCurrentSettings() {
        val worldReadable = Prefs.isWorldReadableSupported(this)
        heroCard.background = UiStyle.roundedBg(
            if (worldReadable) palette.heroActiveBg else palette.heroWarnBg,
            px(20).toFloat(),
        )
        heroIconText.text = if (worldReadable) "✓" else "!"
        heroTitleText.text = if (worldReadable) "已激活" else "未检测到 LSPosed 激活"
        heroSubtitleText.text = if (worldReadable) {
            "New XSharedPreferences 已就绪 · 作用域：QQ、微信\n修改配置后直接打开 QQ 农场即可实时生效"
        } else {
            "无法写入共享配置（MODE_WORLD_READABLE）。请先到 LSPosed 管理器启用本模块并勾选 QQ/微信后重启应用"
        }

        val current = Prefs.loadForUi(this)
        suppressSwitchEvents = true
        enabledSwitch.isChecked = current.enabled
        updateMasterSwitchAppearance(current.enabled)
        endpointInput.setText(current.endpoint)
        tokenInput.setText(current.token)
        trustSelfSignedSwitch.isChecked = current.trustSelfSigned
        toastSwitch.isChecked = current.showToast
        suppressSwitchEvents = false

        savedAccounts.clear()
        savedAccounts.addAll(current.savedAccounts)
        selectedAccountId = current.accountId
        renderAccountList()
    }

    private fun renderAccountList() {
        accountListContainer.removeAllViews()
        accountCountText.text = "共 ${savedAccounts.size} 个 · 点选即切换"

        // 第一项：自动匹配（留空）
        accountListContainer.addView(
            buildAccountRow(
                title = "自动匹配（留空）",
                subtitle = "仅 1 个账号或使用后台默认目标",
                selected = selectedAccountId.isBlank(),
                onSelect = {
                    if (selectedAccountId.isNotEmpty()) {
                        selectedAccountId = ""
                        renderAccountList()
                        persistSettingsSilently("已切换默认账号：自动匹配（留空）")
                    }
                },
                onEdit = null,
                onDelete = null,
            ),
        )

        savedAccounts.forEachIndexed { index, acc ->
            val hasAlias = acc.label.isNotBlank() && acc.label != acc.id
            val rowTitle = if (hasAlias) acc.label else acc.id
            val rowSub = if (hasAlias) "账号 ID / 备注：${acc.id}" else "账号 ID / 备注"
            val rowView = buildAccountRow(
                title = rowTitle,
                subtitle = rowSub,
                selected = selectedAccountId == acc.id,
                onSelect = {
                    if (selectedAccountId != acc.id) {
                        selectedAccountId = acc.id
                        renderAccountList()
                        persistSettingsSilently("已切换默认账号：${acc.displayText()}")
                    }
                },
                onEdit = { showAccountEditorDialog(existingIndex = index) },
                onDelete = { confirmDeleteAccount(index) },
            )
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = px(4) }
            accountListContainer.addView(rowView, lp)
        }
    }

    private fun buildAccountRow(
        title: String,
        subtitle: String,
        selected: Boolean,
        onSelect: () -> Unit,
        onEdit: (() -> Unit)?,
        onDelete: (() -> Unit)?,
    ): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(12), px(11), px(10), px(11))
            background = UiStyle.rippleRounded(
                fillColor = if (selected) palette.accentSoft else Color.TRANSPARENT,
                rippleColor = palette.ripple,
                radiusPx = px(13).toFloat(),
                strokeColor = if (selected) palette.accent else null,
                strokeWidthPx = if (selected) px(1) else 0,
            )
            isClickable = true
            isFocusable = true
            setOnClickListener { onSelect() }
        }

        // 自定义 Material 3 单选圆点
        val radioOuter = FrameLayout(this).apply {
            background = UiStyle.circleBg(
                fillColor = Color.TRANSPARENT,
                strokeColor = if (selected) palette.accent else palette.textMuted,
                strokeWidthPx = px(2),
            )
        }
        if (selected) {
            val innerDot = View(this).apply {
                background = UiStyle.circleBg(palette.accent)
            }
            radioOuter.addView(
                innerDot,
                FrameLayout.LayoutParams(px(10), px(10), Gravity.CENTER),
            )
        }
        row.addView(
            radioOuter,
            LinearLayout.LayoutParams(px(20), px(20)).apply { rightMargin = px(12) },
        )

        val textCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val titleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = title
            textSize = 14.5f
            setTypeface(null, if (selected) Typeface.BOLD else Typeface.NORMAL)
            setTextColor(if (selected) palette.accentOnSoft else palette.textPrimary)
            maxLines = 1
            maxEms = 12
            ellipsize = TextUtils.TruncateAt.END
        }
        titleRow.addView(titleTv)

        if (selected) {
            val activeTag = TextView(this).apply {
                text = "当前"
                textSize = 10.5f
                setTypeface(null, Typeface.BOLD)
                setTextColor(if (palette.isDark) Color.parseColor("#111318") else Color.WHITE)
                setPadding(px(6), px(1), px(6), px(1))
                background = UiStyle.roundedBg(palette.accent, px(99).toFloat())
            }
            titleRow.addView(
                activeTag,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { leftMargin = px(6) },
            )
        }

        val subTv = TextView(this).apply {
            text = subtitle
            textSize = 11.5f
            setTextColor(if (selected) palette.accentOnSoft else palette.textMuted)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(0, px(2), 0, 0)
        }
        textCol.addView(titleRow)
        textCol.addView(subTv)
        row.addView(
            textCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = px(6)
            },
        )

        if (onEdit != null) {
            val editChip = createMiniChip(
                text = "编辑",
                bgColor = if (selected) palette.cardBg else palette.neutralBadgeBg,
                textColor = palette.textSecondary,
                onClick = onEdit,
            )
            row.addView(
                editChip,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { rightMargin = px(6) },
            )
        }

        if (onDelete != null) {
            val delChip = createMiniChip(
                text = "删除",
                bgColor = palette.dangerSoft,
                textColor = palette.danger,
                onClick = onDelete,
            )
            row.addView(delChip)
        }

        return row
    }

    private fun createMiniChip(
        text: String,
        bgColor: Int,
        textColor: Int,
        onClick: () -> Unit,
    ): TextView {
        return TextView(this).apply {
            this.text = text
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(textColor)
            setPadding(px(10), px(6), px(10), px(6))
            background = UiStyle.rippleRounded(
                fillColor = bgColor,
                rippleColor = palette.ripple,
                radiusPx = px(10).toFloat(),
            )
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
    }

    private fun showAccountEditorDialog(existingIndex: Int) {
        val isEdit = existingIndex in savedAccounts.indices
        val existing = if (isEdit) savedAccounts[existingIndex] else null

        val dialogContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(22), px(14), px(22), px(6))
        }

        val idLabel = TextView(this).apply {
            text = "账号 ID / 面板备注名（必填）"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
            setPadding(px(2), 0, 0, px(6))
        }
        val idInput = createStyledEditText(
            hintText = "例如：1、2、1001 或面板里的账号备注",
            inputMode = "text",
        ).apply {
            if (existing != null) setText(existing.id)
        }

        val aliasLabel = TextView(this).apply {
            text = "显示别名（选填，便于快速区分）"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(palette.textPrimary)
            setPadding(px(2), px(14), 0, px(6))
        }
        val aliasInput = createStyledEditText(
            hintText = "例如：龙王、龙二、小号",
            inputMode = "text",
        ).apply {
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
            confirmBtn.setTextColor(palette.accent)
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
                renderAccountList()
                persistSettingsSilently(
                    if (isEdit) "已更新并选中：${newItem.displayText()}" else "已新增并选中：${newItem.displayText()}",
                )
                dialog.dismiss()
            }
        }
        dialog.show()
    }

    private fun confirmDeleteAccount(index: Int) {
        if (index !in savedAccounts.indices) return
        val target = savedAccounts[index]

        val dialog = AlertDialog.Builder(this)
            .setTitle("删除已保存账号")
            .setMessage("确认从本地列表中移除「${target.displayText()}」吗？（不影响服务器上的账号）")
            .setNegativeButton("取消", null)
            .setPositiveButton("删除") { _, _ ->
                val wasSelected = selectedAccountId == target.id
                savedAccounts.removeAt(index)
                if (wasSelected) {
                    selectedAccountId = savedAccounts.getOrNull(index)?.id
                        ?: savedAccounts.lastOrNull()?.id
                        ?: ""
                }
                renderAccountList()
                persistSettingsSilently("已移除「${target.displayText()}」")
            }
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(palette.danger)
        }
        dialog.show()
    }

    private fun currentAccountDisplayText(): String {
        val acc = savedAccounts.firstOrNull { it.id == selectedAccountId }
        return acc?.displayText() ?: "自动匹配（留空）"
    }

    private fun persistSettingsSilently(toastText: String) {
        Prefs.saveFromUi(this, collectSettings())
        Toast.makeText(this, toastText, Toast.LENGTH_SHORT).show()
    }

    private fun collectSettings(): PushSettings {
        return PushSettings(
            enabled = enabledSwitch.isChecked,
            endpoint = endpointInput.text.toString().trim(),
            token = tokenInput.text.toString().trim(),
            accountId = selectedAccountId.trim(),
            trustSelfSigned = trustSelfSignedSwitch.isChecked,
            showToast = toastSwitch.isChecked,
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
        showTestResult("loading", "正在测试连接...", "目标地址：${s.endpoint.ifBlank { "未填写" }}")
        CodePusher.testPush(s) { res ->
            val (state, hint) = when {
                res.statusCode == 200 -> "success" to "测试成功 · 密钥与接口均正常"
                res.statusCode == 400 && res.message.contains("缺少有效") ->
                    "success" to "连通与密钥校验成功（测试占位 code 已被正常拦截）"
                res.statusCode == 401 -> "error" to "密钥错误（HTTP 401），请核对后台密钥"
                res.statusCode == 403 -> "error" to "后台未开启专用推 Code 接口（HTTP 403）"
                res.statusCode == 404 -> "error" to "未找到目标账号或接口路径有误（HTTP 404）"
                else -> "error" to "请求返回状态 HTTP ${res.statusCode}"
            }
            showTestResult(state, hint, "响应详情：${res.message}")
        }
    }
}
