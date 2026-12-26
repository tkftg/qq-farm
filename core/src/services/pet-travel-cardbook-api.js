/**
 * 宠物旅行纪念（明信片图册）RPC 封装与短缓存
 *
 * 协议：gamepb.cardbookpb.CardBookService
 */

const crypto = require('node:crypto');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');

const CARDBOOK_SERVICE = 'gamepb.cardbookpb.CardBookService';
const PANEL_CACHE_MS = 15 * 1000;

let cardBookCache = null;
let cardBookCacheAt = 0;
let cardBookCacheBookId = -1;
let cardBookInFlight = null;

function encodeEmpty(typeName) {
    const Type = types[typeName];
    return Type.encode(Type.create({})).finish();
}

async function callCardBookRpc(method, reqTypeName, rspTypeName, payloadObj = {}, options = {}) {
    const ReqType = types[reqTypeName];
    const RspType = types[rspTypeName];
    const body = payloadObj && Object.keys(payloadObj).length > 0
        ? ReqType.encode(ReqType.create(payloadObj)).finish()
        : encodeEmpty(reqTypeName);
    const timeoutMs = toNum(options && options.timeoutMs) > 0 ? toNum(options.timeoutMs) : undefined;
    const { body: raw } = await sendMsgAsync(CARDBOOK_SERVICE, method, body, timeoutMs);
    return RspType.decode(raw);
}

/** 面板缓存失效（写操作或收到卡册推送时调用） */
function invalidateCardBookCache() {
    cardBookCache = null;
    cardBookCacheAt = 0;
    cardBookCacheBookId = -1;
    cardBookInFlight = null;
}

/** 拉取明信片图册（无缓存，用于写后/自动化校验） */
async function getCardBook(bookId = 0, categoryId = 1, options = {}) {
    const bId = toNum(bookId);
    const cId = toNum(categoryId) || 1;
    const reply = await callCardBookRpc('GetCardBook', 'CardBookGetCardBookRequest', 'CardBookGetCardBookReply', {
        category_id: cId,
        book_id: bId > 0 ? bId : 0,
    }, options);
    if (bId === 0) {
        cardBookCache = reply;
        cardBookCacheAt = Date.now();
        cardBookCacheBookId = 0;
    }
    return reply;
}

/** 面板专用读取：15s 缓存 + 在途合并 */
async function getCardBookForPanel(forceRefresh = false, bookId = 0) {
    const bId = toNum(bookId);
    const now = Date.now();
    if (!forceRefresh && cardBookCache && cardBookCacheBookId === bId && now - cardBookCacheAt < PANEL_CACHE_MS) {
        return cardBookCache;
    }
    if (cardBookInFlight && !forceRefresh) return cardBookInFlight;
    const pending = (async () => {
        const reply = await callCardBookRpc('GetCardBook', 'CardBookGetCardBookRequest', 'CardBookGetCardBookReply', {
            category_id: 1,
            book_id: bId > 0 ? bId : 0,
        });
        if (cardBookInFlight === pending) {
            cardBookCache = reply;
            cardBookCacheAt = Date.now();
            cardBookCacheBookId = bId;
        }
        return reply;
    })();
    cardBookInFlight = pending;
    try {
        return await pending;
    } finally {
        if (cardBookInFlight === pending) cardBookInFlight = null;
    }
}

/** 消耗卡牌碎片解锁指定明信片 */
async function unlockCardByFragment(cardId) {
    const reply = await callCardBookRpc('UnlockCardByFragment', 'CardBookUnlockCardByFragmentRequest', 'CardBookUnlockCardByFragmentReply', {
        card_id: toLong(toNum(cardId)),
    });
    invalidateCardBookCache();
    return reply;
}

/** 领取图册收集进度奖励 */
async function claimBookProgressReward(bookId) {
    const reply = await callCardBookRpc('ClaimBookProgressReward', 'CardBookClaimBookProgressRewardRequest', 'CardBookClaimBookProgressRewardReply', {
        book_id: bookId, reward_id: toLong(0),
    });
    invalidateCardBookCache();
    return reply;
}

/** 清除新卡 NEW 标记 */
async function clearNewCards(cardIds = []) {
    const validIds = [];
    for (const raw of (Array.isArray(cardIds) ? cardIds : [])) {
        const id = toNum(raw);
        if (id > 0 && !validIds.includes(id)) validIds.push(id);
    }
    const reply = await callCardBookRpc('ClearNewCards', 'CardBookClearNewCardsRequest', 'CardBookClearNewCardsReply', {
        card_ids: validIds.map(id => toLong(id)),
    });
    invalidateCardBookCache();
    return reply;
}

/** 查询各好友对指定卡片的持有数量 */
async function getFriendCardCounts(cardId) {
    return callCardBookRpc('GetFriendCardCounts', 'CardBookGetFriendCardCountsRequest', 'CardBookGetFriendCardCountsReply', {
        card_id: toLong(toNum(cardId)),
    });
}

/** 查询今日赠卡/索卡剩余额度 */
async function getDailyQuota() {
    return callCardBookRpc('GetDailyQuota', 'CardBookGetDailyQuotaRequest', 'CardBookGetDailyQuotaReply');
}

/** 赠送多余明信片给指定好友 */
async function giftCard(cardId, receiverGid, requestId = '') {
    const reply = await callCardBookRpc('GiftCard', 'CardBookGiftCardRequest', 'CardBookGiftCardReply', {
        request_id: requestId || crypto.randomUUID(),
        receiver_gid: toLong(toNum(receiverGid)),
        card_id: toLong(toNum(cardId)),
    });
    invalidateCardBookCache();
    return reply;
}

/** 向指定好友索要明信片 */
async function requestCard(cardId, targetGid, requestId = '') {
    return callCardBookRpc('RequestCard', 'CardBookRequestCardRequest', 'CardBookRequestCardReply', {
        request_id: requestId || crypto.randomUUID(),
        target_gid: toLong(toNum(targetGid)),
        card_id: toLong(toNum(cardId)),
    });
}

/** 拉取卡册收件箱（好友赠卡 + 好友索卡请求） */
async function getCardInbox(options = {}) {
    return callCardBookRpc('GetCardInbox', 'CardBookGetCardInboxRequest', 'CardBookGetCardInboxReply', {}, options);
}

/** 领取好友赠送的明信片 */
async function claimCardGift(messageId) {
    const reply = await callCardBookRpc('ClaimCardGift', 'CardBookClaimCardGiftRequest', 'CardBookClaimCardGiftReply', {
        message_id: String(messageId || ''),
    });
    invalidateCardBookCache();
    return reply;
}

/** 同意好友索卡请求（消耗 1 张多余卡与 1 次今日赠卡额度） */
async function agreeCardRequest(messageId) {
    const reply = await callCardBookRpc('AgreeCardRequest', 'CardBookAgreeCardRequestRequest', 'CardBookAgreeCardRequestReply', {
        message_id: String(messageId || ''),
    });
    invalidateCardBookCache();
    return reply;
}

/** 拒绝好友索卡请求 */
async function rejectCardRequest(messageId) {
    return callCardBookRpc('RejectCardRequest', 'CardBookRejectCardRequestRequest', 'CardBookRejectCardRequestReply', {
        message_id: String(messageId || ''),
    });
}

/** 查询卡册红点 */
async function getCardBookRedDot() {
    return callCardBookRpc('GetCardBookRedDot', 'CardBookGetCardBookRedDotRequest', 'CardBookGetCardBookRedDotReply');
}

module.exports = {
    CARDBOOK_SERVICE,
    PANEL_CACHE_MS,
    invalidateCardBookCache,
    getCardBook,
    getCardBookForPanel,
    unlockCardByFragment,
    claimBookProgressReward,
    clearNewCards,
    getFriendCardCounts,
    getDailyQuota,
    giftCard,
    requestCard,
    getCardInbox,
    claimCardGift,
    agreeCardRequest,
    rejectCardRequest,
    getCardBookRedDot,
};
