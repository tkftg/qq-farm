# Root 安卓自动推 Code 接入指南

配合后端新增的 **专用推送接口**（`POST /api/public/code-push`），Root 安卓手机无需每次手动抓包或开代理：在后台生成一条独立的推送密钥，打开 QQ/微信里的「QQ农场」小程序即可自动把最新 `code` 推送到网站并刷新账号重连。

---

## 一、 网站后台准备（只需操作 1 次）

1. 用管理员账号登录管理面板 → **「后台」→「系统配置」**。
2. 向下滚动找到 **「Root / LSPosed 自动推 Code 接口」** 卡片：
   - 点击 **「生成新密钥」** 并立即复制保存 48 位密钥。
   - 打开 **「启用专用推 Code 接口」** 开关。
   - （可选）如果有多账号且手机端不固定传 `accountId`，可先留空或填默认账号 ID（如 `1`）；推荐开启 **「自动同步客户端版本号（ver）」**。
   - 点击 **「保存」**，再点击接口地址旁的 **「复制」**。

---

## 二、 方案 A：LSPosed 模块（推荐，装好后日常全自动）

源码位于 [lsposed-code-pusher](file:///D:/qq-farm/android/lsposed-code-pusher/)，纯原生轻量实现，支持自签 HTTPS 证书（如 `https://47.116.108.81:9543/api/public/code-push`）。

### 1. 获取安装包 APK
- **方式 1（GitHub Actions 云端自动构建）**：
  仓库已内置工作流 [build-lsposed-apk.yml](file:///D:/qq-farm/.github/workflows/build-lsposed-apk.yml)。推送分支到 GitHub 后，打开仓库 **Actions → Build LSPosed Code Pusher APK → Run workflow**，等待 2 分钟左右即可下载产物 `qqfarm-lsposed-code-pusher-apks` 中的 Debug/Release APK 安装到手机。
- **方式 2（本机 Android Studio）**：
  直接用 Android Studio 打开 `D:\qq-farm\android\lsposed-code-pusher`，运行 `Build APK(s)` 即可。

### 2. 手机启用与配置步骤
1. 安装 APK，打开 **LSPosed 管理器 → 模块 → QQ农场自动推Code**，打开启用开关。
2. 在作用域列表勾选 **QQ（`com.tencent.mobileqq`）** 和/或 **微信（`com.tencent.mm`）**，强行停止一次对应宿主 App（或等下次冷启动生效）。
3. 打开手机上的 **「QQ农场自动推Code」** App：
   - 确认顶部状态条显示绿色 **「LSPosed 共享配置已就绪」**；
   - 勾选 **启用自动监听并推送 Code**；
   - 粘贴 **推送接口地址** 与 **推送密钥**；
   - 填入目标 **账号 ID**（单账号可留空）；
   - 如服务器是 IP 自签 HTTPS，保持勾选 **信任自签 HTTPS 证书**；
   - 点击 **保存配置**，再点击 **测试连接并校验密钥**（提示“连通与密钥校验成功”即打通）。
4. 之后在手机上正常打开一次 **QQ 农场**小程序，模块捕获网关握手 URL 后会自动异步推送到服务器（并在服务端日志出现 `收到手机推 Code`）。

> **排查提示**：如果手机上的 QQ/微信内核当前版本把 WebSocket 握手下沉到了 C++ Native 层、导致 Java 层的 URI/OkHttp Hook 未命中（LSPosed 日志无 `[QqFarmCodePusher]` 推送记录），请切换使用下方的 **方案 B（Frida 脚本，同时覆盖 Native `SSL_write`）**。

---

## 三、 方案 B：Root + Frida（同时拦截 Java 与 Native 握手）

文件位于 [frida-hook-qqfarm.js](file:///D:/qq-farm/android/scripts/frida-hook-qqfarm.js)：

1. 用编辑器打开 [frida-hook-qqfarm.js](file:///D:/qq-farm/android/scripts/frida-hook-qqfarm.js)，填入你的 `endpoint`、`token` 与 `accountId`。
2. 手机启动 Root `frida-server` 后，打开 QQ 农场小程序所在的进程，在电脑（或手机 Termux Root）执行挂载：
   ```bash
   frida -U -n "com.tencent.mobileqq:mini" -l android/scripts/frida-hook-qqfarm.js
   ```
   *(若不确定小程序子进程名，可先用 `frida-ps -Ua | grep tencent` 查看。)*
3. 该脚本会同时 Hook `java.net.URI`、`okhttp3.Request$Builder.url` 与 Native `SSL_write` 明文请求头，一旦见到 `/prod/ws?...code=...` 即自动发送给网站更新重连。

---

## 四、 方案 C：通用 Shell / Tasker 脚本（掉线自动续期搭配）

文件位于 [push-code.sh](file:///D:/qq-farm/android/scripts/push-code.sh)：

```sh
QQFARM_PUSH_URL="https://47.116.108.81:9543/api/public/code-push" \
QQFARM_PUSH_TOKEN="你的48位密钥" \
QQFARM_ACCOUNT_ID="1" \
sh push-code.sh "wss://gate-obt.nqf.qq.com/prod/ws?platform=qq&ver=1.17.0.3_20261116&code=你的CODE"
```

可配合 **Tasker / MacroDroid**（收到服务端「账号掉线」通知时自动亮屏启动 QQ 农场小程序触发 LSPosed 模块自动推 Code，15 秒后回到桌面），实现无人值守续期。

---

## 五、 接口协议摘要（供自写工具调用）

- **地址**：`POST /api/public/code-push`
- **请求头**：`Content-Type: application/json`，`X-Push-Token: <密钥>`（或 `Authorization: Bearer <密钥>`）
- **请求体**：
  ```json
  {
    "gatewayUrl": "wss://gate-obt.nqf.qq.com/prod/ws?platform=qq&ver=1.17.0.3_20261116&code=...",
    "code": "...",
    "platform": "qq",
    "clientVersion": "1.17.0.3_20261116",
    "accountId": "1",
    "source": "lsposed"
  }
  ```
  - `gatewayUrl` 和 `code` 二选一即可（优先推荐传完整 `gatewayUrl`，后端会自动抽取 `code` 并按需同步 `ver`）。
  - 同一账号同一 `code` 15 秒内重复上报自动去重；单个 IP 60 秒内鉴权失败达 20 次触发 429 限流。
