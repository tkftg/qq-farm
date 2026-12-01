package com.qqfarm.codepusher

import android.app.Application
import android.content.Context
import de.robv.android.xposed.IXposedHookLoadPackage
import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import de.robv.android.xposed.XposedHelpers
import de.robv.android.xposed.callbacks.XC_LoadPackage

class QqFarmCodeHook : IXposedHookLoadPackage {

    companion object {
        private val TARGET_PACKAGES = setOf(
            "com.tencent.mobileqq",
            "com.tencent.mm",
        )
    }

    override fun handleLoadPackage(lpparam: XC_LoadPackage.LoadPackageParam) {
        val pkg = lpparam.packageName ?: return
        if (pkg !in TARGET_PACKAGES) return

        hookApplicationContext(lpparam)
        hookJavaNetUri(pkg)
        hookJavaNetUrl(pkg)
        hookOkHttp(lpparam, pkg)
    }

    private fun hookApplicationContext(lpparam: XC_LoadPackage.LoadPackageParam) {
        try {
            XposedHelpers.findAndHookMethod(
                Application::class.java,
                "attach",
                Context::class.java,
                object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val ctx = param.args.firstOrNull() as? Context
                        CodePusher.attachContext(ctx)
                    }
                },
            )
        } catch (_: Throwable) {
        }
    }

    private fun hookJavaNetUri(pkg: String) {
        try {
            XposedHelpers.findAndHookConstructor(
                java.net.URI::class.java,
                String::class.java,
                object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val raw = param.args.firstOrNull() as? String
                        if (CodePusher.looksLikeGatewayUrl(raw)) {
                            CodePusher.onGatewayUrlObserved(raw!!, pkg)
                        }
                    }
                },
            )
        } catch (t: Throwable) {
            XposedBridge.log("[QqFarmCodePusher] hook URI 失败: ${t.message}")
        }
    }

    private fun hookJavaNetUrl(pkg: String) {
        try {
            XposedHelpers.findAndHookConstructor(
                java.net.URL::class.java,
                String::class.java,
                object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val raw = param.args.firstOrNull() as? String
                        if (CodePusher.looksLikeGatewayUrl(raw)) {
                            CodePusher.onGatewayUrlObserved(raw!!, pkg)
                        }
                    }
                },
            )
        } catch (t: Throwable) {
            XposedBridge.log("[QqFarmCodePusher] hook URL 失败: ${t.message}")
        }
    }

    private fun hookOkHttp(lpparam: XC_LoadPackage.LoadPackageParam, pkg: String) {
        val cl = lpparam.classLoader ?: return
        val builderClass = XposedHelpers.findClassIfExists("okhttp3.Request\$Builder", cl)
        if (builderClass != null) {
            try {
                XposedHelpers.findAndHookMethod(
                    builderClass,
                    "url",
                    String::class.java,
                    object : XC_MethodHook() {
                        override fun afterHookedMethod(param: MethodHookParam) {
                            val raw = param.args.firstOrNull() as? String
                            if (CodePusher.looksLikeGatewayUrl(raw)) {
                                CodePusher.onGatewayUrlObserved(raw!!, pkg)
                            }
                        }
                    },
                )
            } catch (_: Throwable) {
            }
        }

        val httpUrlClass = XposedHelpers.findClassIfExists("okhttp3.HttpUrl", cl)
        if (httpUrlClass != null) {
            try {
                XposedHelpers.findAndHookMethod(
                    httpUrlClass,
                    "parse",
                    String::class.java,
                    object : XC_MethodHook() {
                        override fun afterHookedMethod(param: MethodHookParam) {
                            val raw = param.args.firstOrNull() as? String
                            if (CodePusher.looksLikeGatewayUrl(raw)) {
                                CodePusher.onGatewayUrlObserved(raw!!, pkg)
                            }
                        }
                    },
                )
            } catch (_: Throwable) {
            }
        }
    }
}
