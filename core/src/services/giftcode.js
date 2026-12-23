/**
 * 兑换码服务（gamepb.giftcode.GiftCodeService）
 *
 * - 支持输入官方礼包码/兑换码在线兑换（RedeemGiftCode）
 * - 记录当前运行期最近兑换历史（成功/失败与时间）
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { createModuleLogger } = require('./logger');

const GIFT_CODE_SERVICE = 'gamepb.giftcode.GiftCodeService';
const MAX_HISTORY = 20;
const logger = createModuleLogger('giftcode');

const redeemHistory = [];

function recordHistory(entry) {
    redeemHistory.unshift(entry);
    if (redeemHistory.length > MAX_HISTORY) {
        redeemHistory.length = MAX_HISTORY;
    }
}

async function redeemGiftCode(rawCode) {
    const code = String(rawCode || '').trim();
    if (!code) {
        throw new Error('请输入有效的兑换码');
    }
    if (code.length > 64) {
        throw new Error('兑换码长度不能超过 64 位');
    }

    const req = types.GiftCodeRedeemGiftCodeRequest.encode(
        types.GiftCodeRedeemGiftCodeRequest.create({ code })
    ).finish();

    try {
        const { body } = await sendMsgAsync(GIFT_CODE_SERVICE, 'RedeemGiftCode', req);
        if (body && body.length > 0 && types.GiftCodeRedeemGiftCodeReply) {
            try { types.GiftCodeRedeemGiftCodeReply.decode(body); } catch { /* empty reply */ }
        }
        const entry = {
            code,
            ok: true,
            message: '兑换成功，奖励已发放至邮箱或背包',
            at: Date.now(),
        };
        recordHistory(entry);
        logger.info(`兑换码 ${code} 兑换成功`);
        return entry;
    } catch (err) {
        const message = String(err?.message || err || '兑换失败');
        const entry = {
            code,
            ok: false,
            message,
            at: Date.now(),
        };
        recordHistory(entry);
        logger.warn(`兑换码 ${code} 兑换失败: ${message}`);
        throw err;
    }
}

function getGiftCodeHistory() {
    return redeemHistory.slice();
}

module.exports = {
    redeemGiftCode,
    getGiftCodeHistory,
};
