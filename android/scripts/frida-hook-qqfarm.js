/**
 * QQ 农场网关 Code 实时抓取 Frida 脚本（支持 Java 层 URI/OkHttp 与 Native SSL_write 握手明文）。
 *
 * 使用方法（电脑连接已 Root 的手机 + 启动 frida-server）：
 *   1. 修改下方 CONFIG 中的 endpoint / token / accountId（与后台系统配置保持一致）；
 *   2. 挂载到正在运行 QQ 或微信小程序的进程，例如 QQ：
 *      frida -U -n "com.tencent.mobileqq:mini" -l frida-hook-qqfarm.js
 *      或直接 spawn / attach 主进程与小程序进程。
 *   3. 手机上打开「QQ农场」小程序后，脚本会自动提取 wss://.../prod/ws?...code=... 并调用电脑推送，
 *      也可以在 Termux 里搭配 frida 本地执行或把提取到的参数交给 push-code.sh 推送。
 */

'use strict';

const CONFIG = {
  // 留空时仅在控制台打印捕获的 gatewayUrl 与 code，可用于配合外部脚本推送
  endpoint: 'https://47.116.108.81:9543/api/public/code-push',
  token: '在此填写后台生成的48位密钥',
  accountId: '', // 可选：多账号时填写后台账号 ID（如 '1'），单号可留空
  dedupWindowMs: 60000,
};

const TARGET_HOST = 'gate-obt.nqf.qq.com';
const TARGET_PATH = '/prod/ws';
const seenCodes = new Map();

function extractFromText(raw) {
  if (!raw || typeof raw !== 'string') return null;

  // 情况 1：完整 ws / wss URL
  const urlMatch = raw.match(/wss?:\/\/gate-obt\.nqf\.qq\.com\/prod\/ws[^\s"'<>]+/i);
  if (urlMatch) {
    const gatewayUrl = urlMatch[0];
    const codeMatch = gatewayUrl.match(/[?&]code=([^&\s"'<>]+)/);
    if (codeMatch && codeMatch[1]) {
      return {
        gatewayUrl,
        code: decodeURIComponent(codeMatch[1]),
      };
    }
  }

  // 情况 2：Native SSL_write WebSocket Upgrade 请求头（GET /prod/ws?... HTTP/1.1）
  if (raw.includes('/prod/ws') && raw.includes('code=') && raw.includes(TARGET_HOST)) {
    const reqMatch = raw.match(/GET\s+(\/prod\/ws\?[^\s]+)\s+HTTP\/1\.[01]/i);
    if (reqMatch && reqMatch[1]) {
      const gatewayUrl = `wss://${TARGET_HOST}${reqMatch[1]}`;
      const codeMatch = reqMatch[1].match(/[?&]code=([^&\s]+)/);
      if (codeMatch && codeMatch[1]) {
        return {
          gatewayUrl,
          code: decodeURIComponent(codeMatch[1]),
        };
      }
    }
  }

  return null;
}

function handleCaptured(info, originTag) {
  if (!info || !info.code || info.code.length < 4) return;
  const now = Date.now();
  const prev = seenCodes.get(info.code) || 0;
  if (now - prev < CONFIG.dedupWindowMs) return;
  seenCodes.set(info.code, now);

  console.log(`\n[+] [${originTag}] 捕获 QQ 农场握手!`);
  console.log(`    code: ${info.code}`);
  console.log(`    gatewayUrl: ${info.gatewayUrl}`);
  console.log(JSON.stringify({
    type: 'qqfarm_code_captured',
    gatewayUrl: info.gatewayUrl,
    code: info.code,
    accountId: CONFIG.accountId,
    source: `frida-${originTag}`,
  }));

  // 通过 Android Java HttpURLConnection 直接在宿主/系统侧推送（若无网络限制）
  pushViaAndroidJava(info, originTag);
}

function pushViaAndroidJava(info, originTag) {
  if (!CONFIG.endpoint || !CONFIG.token || CONFIG.token.includes('在此填写')) {
    console.log('[!] 请先填写 CONFIG.endpoint 与 CONFIG.token 再启用自动回传');
    return;
  }
  if (!Java.available) return;

  Java.perform(() => {
    try {
      const URL = Java.use('java.net.URL');
      const Thread = Java.use('java.lang.Thread');
      const Runnable = Java.use('java.lang.Runnable');
      const OutputStreamWriter = Java.use('java.io.OutputStreamWriter');
      const SSLContext = Java.use('javax.net.ssl.SSLContext');
      const X509TrustManager = Java.use('javax.net.ssl.X509TrustManager');
      const HostnameVerifier = Java.use('javax.net.ssl.HostnameVerifier');
      const HttpsURLConnection = Java.use('javax.net.ssl.HttpsURLConnection');
      const SecureRandom = Java.use('java.security.SecureRandom');
      const JSONObject = Java.use('org.json.JSONObject');

      const payloadObj = JSONObject.$new();
      payloadObj.put('gatewayUrl', info.gatewayUrl);
      payloadObj.put('code', info.code);
      if (CONFIG.accountId) payloadObj.put('accountId', CONFIG.accountId);
      payloadObj.put('source', `frida-${originTag}`);
      const payloadStr = payloadObj.toString();

      const TrustAllImpl = Java.registerClass({
        name: `com.qqfarm.frida.TrustAll_${Date.now()}`,
        implements: [X509TrustManager],
        methods: {
          checkClientTrusted: function () {},
          checkServerTrusted: function () {},
          getAcceptedIssuers: function () { return []; },
        },
      });
      const HostAllImpl = Java.registerClass({
        name: `com.qqfarm.frida.HostAll_${Date.now()}`,
        implements: [HostnameVerifier],
        methods: {
          verify: function () { return true; },
        },
      });
      const PushRunnable = Java.registerClass({
        name: `com.qqfarm.frida.PushTask_${Date.now()}`,
        implements: [Runnable],
        methods: {
          run: function () {
            let conn = null;
            try {
              const url = URL.$new(CONFIG.endpoint);
              conn = url.openConnection();
              const httpConn = Java.cast(conn, Java.use('java.net.HttpURLConnection'));
              httpConn.setRequestMethod('POST');
              httpConn.setConnectTimeout(10000);
              httpConn.setReadTimeout(12000);
              httpConn.setDoOutput(true);
              httpConn.setRequestProperty('Content-Type', 'application/json; charset=UTF-8');
              httpConn.setRequestProperty('X-Push-Token', CONFIG.token);

              if (CONFIG.endpoint.startsWith('https://')) {
                const httpsConn = Java.cast(conn, HttpsURLConnection);
                const sslCtx = SSLContext.getInstance('TLS');
                const tmArr = Java.array('javax.net.ssl.TrustManager', [TrustAllImpl.$new()]);
                sslCtx.init(null, tmArr, SecureRandom.$new());
                httpsConn.setSSLSocketFactory(sslCtx.getSocketFactory());
                httpsConn.setHostnameVerifier(HostAllImpl.$new());
              }

              const writer = OutputStreamWriter.$new(httpConn.getOutputStream(), 'UTF-8');
              writer.write(payloadStr);
              writer.flush();
              writer.close();
              const status = httpConn.getResponseCode();
              console.log(`[+] Frida 推送完成: HTTP ${status}`);
            } catch (err) {
              console.log(`[-] Frida 推送异常: ${err}`);
            } finally {
              if (conn) {
                try { Java.cast(conn, Java.use('java.net.HttpURLConnection')).disconnect(); } catch (_) {}
              }
            }
          },
        },
      });
      Thread.$new(PushRunnable.$new()).start();
    } catch (err) {
      console.log(`[-] Java 推送初始化失败: ${err}`);
    }
  });
}

function installJavaHooks() {
  if (!Java.available) return;
  Java.perform(() => {
    try {
      const URI = Java.use('java.net.URI');
      URI.$init.overload('java.lang.String').implementation = function (str) {
        const info = extractFromText(String(str || ''));
        if (info) handleCaptured(info, 'java-uri');
        return this.$init(str);
      };
    } catch (_) {}

    try {
      const ReqBuilder = Java.use('okhttp3.Request$Builder');
      ReqBuilder.url.overload('java.lang.String').implementation = function (str) {
        const info = extractFromText(String(str || ''));
        if (info) handleCaptured(info, 'okhttp3');
        return this.url(str);
      };
    } catch (_) {}

    console.log('[*] Java 层 URI / OkHttp Hook 已就绪');
  });
}

function installNativeSslHook() {
  const names = ['SSL_write'];
  for (const fnName of names) {
    const addrs = Module.findExportByName(null, fnName);
    if (!addrs) continue;
    try {
      Interceptor.attach(addrs, {
        onEnter(args) {
          const len = args[2].toInt32();
          if (len <= 0 || len > 8192) return;
          try {
            const text = args[1].readUtf8String(len);
            if (text && text.includes(TARGET_PATH) && text.includes('code=')) {
              const info = extractFromText(text);
              if (info) handleCaptured(info, 'native-ssl');
            }
          } catch (_) {}
        },
      });
      console.log(`[*] Native ${fnName} Hook 已挂载: ${addrs}`);
    } catch (_) {}
  }
}

setImmediate(() => {
  installJavaHooks();
  installNativeSslHook();
});
