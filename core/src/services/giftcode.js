/**
 * 兑换码服务（gamepb.giftcode.GiftCodeService）
 *
 * - 支持输入官方礼包码/兑换码在线兑换（RedeemGiftCode）
 * - 按账号保存最近 20 条脱敏记录，磁盘不保存原始兑换码和服务端错误文本
 */

const { createHash } = require('node:crypto');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { createModuleLogger } = require('./logger');

const GIFT_CODE_SERVICE = 'gamepb.giftcode.GiftCodeService';
const MAX_HISTORY = 20;
const logger = createModuleLogger('giftcode');

const account = process.env.FARM_ACCOUNT_ID;
const historyPath = account ? getDataFile(`giftcode-history/${createHash('sha256').update(account).digest('hex')}.json`) : '';
const saved = historyPath ? readJsonFile(historyPath, []) : [];
const redeemHistory = Array.isArray(saved) ? saved.filter(e => e && typeof e.code === 'string' && typeof e.ok === 'boolean' && Number.isFinite(e.at)).slice(0, MAX_HISTORY) : [];

function masked(code) {
    return code.length > 6 ? `***${code.slice(-4)}` : '***';
}

function recordHistory(entry) {
    redeemHistory.unshift(entry);
    if (redeemHistory.length > MAX_HISTORY) {
        redeemHistory.length = MAX_HISTORY;
    }
    if (!historyPath) return;
    try {
        writeJsonFileAtomic(historyPath, redeemHistory.map(({ code, ok, at }) => ({
            code: masked(code), ok, at, message: ok ? '兑换成功' : '兑换失败',
        })));
    } catch {
        logger.warn('兑换记录暂时无法保存，当前运行期间仍可查看');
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
        logger.info(`兑换码 ${masked(code)} 兑换成功`);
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
        logger.warn(`兑换码 ${masked(code)} 兑换失败`);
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
