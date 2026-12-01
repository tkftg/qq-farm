#!/system/bin/sh
# Android Root / Termux / Tasker 通用推 Code 脚本
# 用法：
#   QQFARM_PUSH_URL="https://47.116.108.81:9543/api/public/code-push" \
#   QQFARM_PUSH_TOKEN="你的48位密钥" \
#   QQFARM_ACCOUNT_ID="1" \
#   sh push-code.sh "wss://gate-obt.nqf.qq.com/prod/ws?platform=qq&ver=1.17.0.3_20261116&code=xxx"
#
# 也支持直接传裸 code：
#   sh push-code.sh "你的CODE"

set -eu

PUSH_URL="${QQFARM_PUSH_URL:-}"
PUSH_TOKEN="${QQFARM_PUSH_TOKEN:-}"
ACCOUNT_ID="${QQFARM_ACCOUNT_ID:-}"
PLATFORM="${QQFARM_PLATFORM:-qq}"
INSECURE="${QQFARM_INSECURE:-1}"
RAW_VALUE="${1:-}"

if [ -z "$PUSH_URL" ] || [ -z "$PUSH_TOKEN" ] || [ -z "$RAW_VALUE" ]; then
  echo "用法: QQFARM_PUSH_URL=... QQFARM_PUSH_TOKEN=... [QQFARM_ACCOUNT_ID=1] sh $0 <gatewayUrl|code>" >&2
  exit 1
fi

case "$RAW_VALUE" in
  ws://*|wss://*)
    PAYLOAD="{\"gatewayUrl\":\"$RAW_VALUE\",\"accountId\":\"$ACCOUNT_ID\",\"source\":\"android-shell\"}"
    ;;
  *)
    PAYLOAD="{\"code\":\"$RAW_VALUE\",\"platform\":\"$PLATFORM\",\"accountId\":\"$ACCOUNT_ID\",\"source\":\"android-shell\"}"
    ;;
esac

CURL_ARGS="-sS -X POST"
if [ "$INSECURE" = "1" ]; then
  CURL_ARGS="$CURL_ARGS -k"
fi

if command -v curl >/dev/null 2>&1; then
  exec curl $CURL_ARGS "$PUSH_URL" \
    -H "Content-Type: application/json" \
    -H "X-Push-Token: $PUSH_TOKEN" \
    -d "$PAYLOAD"
else
  echo "错误：未找到 curl，请在 Termux 安装 curl 或使用带 curl 的 Magisk/BusyBox 环境" >&2
  exit 2
fi
