// 官方 RechargeReason.LOGIN 和 RechargeReason.MallUI 都是字符串。
const LOGIN = '1';
const MALL = 'MallUI';
const MALL_COOLDOWN_MS = 10000;

// 每个账号的网络模块独立持有一份。背包物品 1004 与支付账户余额分开维护。
function createDiamondBalance({ types, sendMsgAsync, state, onChange, warn }) {
    let owner;
    let revision = 0;
    let pending;
    let nextMallRead = 0;

    function apply(info, source) {
        if (!info) return false;
        // proto3 在实际为零时允许省略 int64 字段，解码器提供默认值 0。
        const balance = Number(info.balance);
        if (!Number.isSafeInteger(balance) || balance < 0) return false;
        revision++;
        if (state.diamond !== balance) {
            state.diamond = balance;
            onChange(source);
        }
        return true;
    }

    async function query(reason, startedAt) {
        try {
            const body = types.GetRechargeInfoRequest.encode({ reason }).finish();
            const reply = await sendMsgAsync('gamepb.paypb.PayService', 'GetRechargeInfo', body, 5000);
            // 查询过程中可能已收到更新的余额推送，或账号已重新登录。
            if (startedAt !== revision) return;
            if (!apply(types.GetRechargeInfoReply.decode(reply.body).info, '查询')) {
                warn('回包缺少有效余额');
            }
        } catch (error) {
            if (startedAt === revision) warn(error.message);
        }
    }

    function refresh(reason = MALL) {
        if (pending) return pending;
        if (reason === MALL && Date.now() < nextMallRead) return;
        if (reason === MALL) nextMallRead = Date.now() + MALL_COOLDOWN_MS;
        const request = query(reason, revision).finally(() => {
            if (pending === request) pending = undefined;
        });
        pending = request;
        return request;
    }

    function login(gid) {
        revision++;
        pending = undefined;
        nextMallRead = 0;
        if (gid !== owner) state.diamond = null;
        owner = gid;
        return refresh(LOGIN);
    }

    function notify(body) {
        apply(types.RechargeInfoNotify.decode(body).info, '推送');
    }

    return { login, refresh, notify };
}

module.exports = { createDiamondBalance };
