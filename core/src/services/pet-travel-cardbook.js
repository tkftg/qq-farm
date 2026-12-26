/**
 * 宠物旅行纪念（明信片图册）业务逻辑、视图构建与零消耗自动化
 *
 * 自动化边界：
 * - 仅自动领取「集卡进度奖励」（ClaimBookProgressReward）与收件箱中的「好友赠卡」（ClaimCardGift）；
 * - 严禁自动消耗卡牌碎片解锁（UnlockCardByFragment），也严禁自动向好友赠卡、索卡或同意/拒绝索卡请求。
 */

const CONFIG = require('../gameConfig/PetTravelConfig.json');
const { toNum, log, logWarn } = require('../utils/utils');
const api = require('./pet-travel-cardbook-api');
const analyzer = require('./pet-travel-analyzer');
const warehouse = require('./warehouse');
const friend = require('./friend');

const CARD_TYPE_NAMES = Object.freeze({
    1: '景点',
    2: '事件',
    3: '特产',
});

const CARD_SOURCE_NAMES = Object.freeze({
    0: '',
    1: '游历获得',
    2: '碎片解锁',
    3: '好友赠送',
});

const CARD_INBOX_TYPE = Object.freeze({
    UNKNOWN: 0,
    GIFT: 1,
    REQUEST: 2,
});

const cardBookCfg = CONFIG.cardBook || {};
const cardCatalog = Array.isArray(cardBookCfg.cards) ? cardBookCfg.cards : [];
const cardMetaMap = new Map(cardCatalog.map(c => [Number(c.id), c]));
const dogCatalogMap = new Map((CONFIG.dogs || []).map(d => [Number(d.dogId), d]));

function businessError(code, message) {
    const err = new Error(message);
    err.code = code;
    err.business = true;
    return err;
}

function getCardMeta(cardId) {
    return cardMetaMap.get(toNum(cardId)) || null;
}

function defaultDogNameResolver(dogId) {
    const meta = dogCatalogMap.get(toNum(dogId));
    return (meta && meta.name) || '';
}

function normalizeRewards(rawRewards = []) {
    const arr = Array.isArray(rawRewards) ? rawRewards : [];
    const out = [];
    for (const it of arr) {
        const id = toNum(it && it.id);
        const count = toNum(it && it.count);
        if (id <= 0 || count <= 0) continue;
        out.push({
            id,
            count,
            name: analyzer.resolveItemName(id),
        });
    }
    return out;
}

function summarizeRewardsText(rewards = []) {
    return (Array.isArray(rewards) ? rewards : [])
        .filter(r => toNum(r && r.count) > 0)
        .map(r => `${r.name || analyzer.resolveItemName(r.id)}×${r.count}`)
        .join('、');
}

function resolveCardName(cardId) {
    const id = toNum(cardId);
    if (id <= 0) return '';
    const meta = getCardMeta(id);
    if (meta && meta.name) return meta.name;
    return analyzer.resolveItemName(id, '明信片');
}

/** 纯函数：构建前端「旅行纪念」完整视图 */
function buildCardBookView({
    cardBookReply = null,
    inboxReply = null,
    quotaReply = null,
    fragmentCount = 0,
    dogNameResolver = defaultDogNameResolver,
    inboxError = '',
    quotaError = '',
} = {}) {
    const cfgRule = cardBookCfg.rule || {};
    const dailyGiftLimit = Math.max(1, toNum(cfgRule.dailyGiftLimit) || 3);
    const dailyRequestLimit = Math.max(1, toNum(cfgRule.dailyRequestLimit) || 3);
    const fragmentItemId = toNum(cardBookCfg.fragmentItemId) || 1010;
    const fragmentItemName = analyzer.resolveItemName(fragmentItemId) || '卡牌碎片';
    const bagFragmentCount = Math.max(0, toNum(fragmentCount));

    const dailyGiftRemaining = quotaReply && quotaReply.daily_gift_remaining !== undefined
        ? Math.max(0, toNum(quotaReply.daily_gift_remaining))
        : 0;
    const dailyRequestRemaining = quotaReply && quotaReply.daily_request_remaining !== undefined
        ? Math.max(0, toNum(quotaReply.daily_request_remaining))
        : 0;
    const dailyClaimRemaining = quotaReply && quotaReply.daily_claim_remaining !== undefined
        ? Math.max(0, toNum(quotaReply.daily_claim_remaining))
        : null;

    const rawCards = Array.isArray(cardBookReply && cardBookReply.cards) ? cardBookReply.cards : [];
    const rawCardMap = new Map();
    for (const c of rawCards) {
        const id = toNum(c && c.card_id);
        if (id > 0) rawCardMap.set(id, c);
    }

    const rawBooks = Array.isArray(cardBookReply && cardBookReply.books) ? cardBookReply.books : [];
    const rawBookMap = new Map();
    for (const b of rawBooks) {
        const bId = toNum(b && b.book_id);
        if (bId > 0) rawBookMap.set(bId, b);
    }

    const cfgBooks = Array.isArray(cardBookCfg.books) && cardBookCfg.books.length > 0
        ? cardBookCfg.books
        : [{ id: 1, name: '四川图册', collectionSeriesIds: 3002 }];
    const cfgProgressRewards = Array.isArray(cardBookCfg.progressRewards) ? cardBookCfg.progressRewards : [];

    // 兜底把服务端下发但未收录在静态表的卡也归入默认 bookId
    const seenCardIds = new Set();
    const mergedMetaList = [...cardCatalog];
    for (const meta of mergedMetaList) seenCardIds.add(toNum(meta.id));
    for (const [id] of rawCardMap.entries()) {
        if (seenCardIds.has(id)) continue;
        seenCardIds.add(id);
        mergedMetaList.push({
            id,
            bookId: cfgBooks[0] ? toNum(cfgBooks[0].id) : 1,
            type: 0,
            name: resolveCardName(id),
            desc: '',
            starLevel: 1,
            unlockFragmentCost: 0,
            canExchange: true,
        });
    }

    const cardStateById = new Map();
    const buildCardItem = (meta) => {
        const cardId = toNum(meta.id);
        const srv = rawCardMap.get(cardId);
        const count = Math.max(0, toNum(srv && srv.count));
        const owned = count > 0;
        const isNew = Boolean(srv && srv.is_new);
        const type = toNum(meta.type);
        const unlockFragmentCost = Math.max(0, toNum(meta.unlockFragmentCost));
        const canExchange = Boolean(meta.canExchange);
        const giftableCount = canExchange && count > 1 ? count - 1 : 0;
        const firstAcquiredSource = toNum(srv && srv.first_acquired_source);
        const firstAcquiredDogId = toNum(srv && srv.first_acquired_dog_id);
        const dogName = firstAcquiredDogId > 0 ? String(dogNameResolver(firstAcquiredDogId) || '') : '';
        const item = {
            cardId,
            bookId: toNum(meta.bookId) || 1,
            type,
            typeName: CARD_TYPE_NAMES[type] || '纪念',
            name: meta.name || resolveCardName(cardId),
            desc: String(meta.desc || ''),
            starLevel: Math.max(1, toNum(meta.starLevel) || 1),
            unlockFragmentCost,
            canExchange,
            count,
            owned,
            isNew,
            giftableCount,
            canGift: giftableCount > 0 && dailyGiftRemaining > 0,
            canRequest: !owned && canExchange && dailyRequestRemaining > 0,
            canUnlockByFragment: !owned && unlockFragmentCost > 0 && bagFragmentCount >= unlockFragmentCost,
            firstAcquiredAt: toNum(srv && srv.first_acquired_at),
            firstAcquiredSource,
            firstAcquiredSourceName: CARD_SOURCE_NAMES[firstAcquiredSource] || '',
            firstAcquiredDogId,
            firstAcquiredDogName: dogName,
            firstGiftSenderName: String((srv && srv.first_gift_sender_name) || ''),
        };
        cardStateById.set(cardId, item);
        return item;
    };

    const allCards = mergedMetaList.map(buildCardItem);

    let totalCards = 0;
    let collectedCards = 0;
    let claimableProgressCount = 0;
    let newCardCount = 0;

    const books = cfgBooks.map((bookMeta) => {
        const bookId = toNum(bookMeta.id);
        const cards = allCards.filter(c => c.bookId === bookId);
        const collectedCount = cards.filter(c => c.owned).length;
        const totalCount = cards.length;
        const bookNewCount = cards.filter(c => c.isNew).length;
        const state = rawBookMap.get(bookId);
        const claimedSet = new Set(
            (Array.isArray(state && state.claimed_reward_ids) ? state.claimed_reward_ids : [])
                .map(id => toNum(id))
                .filter(id => id > 0),
        );

        const progressRewards = cfgProgressRewards
            .filter(r => toNum(r.bookId) === bookId)
            .sort((a, b) => toNum(a.requiredUniqueCardCount) - toNum(b.requiredUniqueCardCount))
            .map((r) => {
                const rewardId = toNum(r.id);
                const required = toNum(r.requiredUniqueCardCount);
                const claimed = claimedSet.has(rewardId);
                const reached = collectedCount >= required;
                const claimable = reached && !claimed;
                if (claimable) claimableProgressCount += 1;
                return {
                    id: rewardId,
                    bookId,
                    requiredUniqueCardCount: required,
                    rewards: normalizeRewards(r.rewards),
                    reached,
                    claimed,
                    claimable,
                };
            });

        totalCards += totalCount;
        collectedCards += collectedCount;
        newCardCount += bookNewCount;

        return {
            bookId,
            name: String(bookMeta.name || `图册 #${bookId}`),
            totalCount,
            collectedCount,
            completionRate: totalCount > 0 ? Math.round((collectedCount / totalCount) * 100) : 0,
            newCardCount: bookNewCount,
            cards,
            progressRewards,
        };
    });

    const rawMessages = Array.isArray(inboxReply && inboxReply.messages) ? inboxReply.messages : [];
    let inboxGiftCount = 0;
    let inboxRequestCount = 0;
    const inbox = rawMessages
        .map((m) => {
            const messageId = String((m && m.message_id) || '');
            const type = toNum(m && m.type);
            const fromGid = toNum(m && m.from_gid);
            const cardId = toNum(m && m.card_id);
            const meta = getCardMeta(cardId);
            const cardState = cardStateById.get(cardId);
            const canAgree = type === CARD_INBOX_TYPE.REQUEST
                && Boolean(cardState && cardState.giftableCount > 0 && dailyGiftRemaining > 0);
            if (type === CARD_INBOX_TYPE.GIFT) inboxGiftCount += 1;
            else if (type === CARD_INBOX_TYPE.REQUEST) inboxRequestCount += 1;

            return {
                messageId,
                type,
                typeName: type === CARD_INBOX_TYPE.GIFT ? '好友赠卡' : type === CARD_INBOX_TYPE.REQUEST ? '好友索卡' : '消息',
                fromGid,
                senderName: String((m && m.sender_name) || '').trim() || `好友#${fromGid}`,
                cardId,
                cardName: (meta && meta.name) || resolveCardName(cardId),
                cardType: meta ? toNum(meta.type) : 0,
                cardTypeName: meta ? (CARD_TYPE_NAMES[toNum(meta.type)] || '纪念') : '纪念',
                starLevel: meta ? Math.max(1, toNum(meta.starLevel) || 1) : 1,
                createdAt: toNum(m && m.created_at),
                dogId: toNum(m && m.dog_id),
                canAgree,
                selfGiftableCount: cardState ? cardState.giftableCount : 0,
            };
        })
        .filter(item => item.messageId.length > 0)
        .sort((a, b) => b.createdAt - a.createdAt);

    return {
        fragmentItemId,
        fragmentItemName,
        fragmentCount: bagFragmentCount,
        rule: {
            dailyGiftLimit,
            dailyRequestLimit,
        },
        quota: {
            dailyGiftRemaining,
            dailyRequestRemaining,
            dailyClaimRemaining,
            dailyGiftLimit,
            dailyRequestLimit,
        },
        books,
        inbox,
        inboxError: String(inboxError || ''),
        quotaError: String(quotaError || ''),
        stats: {
            totalCards,
            collectedCards,
            claimableProgressCount,
            inboxGiftCount,
            inboxRequestCount,
            newCardCount,
            redDotCount: claimableProgressCount + inboxGiftCount + inboxRequestCount + newCardCount,
        },
    };
}

async function safeGetFragmentCount(fragmentItemId = 1010) {
    try {
        const bagReply = await warehouse.getBag();
        const items = (bagReply && bagReply.item_bag && bagReply.item_bag.items)
            ? bagReply.item_bag.items
            : (Array.isArray(bagReply && bagReply.items) ? bagReply.items : []);
        let total = 0;
        for (const it of items) {
            if (toNum(it && it.id) === toNum(fragmentItemId)) {
                total += Math.max(0, toNum(it && it.count));
            }
        }
        return total;
    } catch {
        return 0;
    }
}

/** 获取「旅行纪念」完整面板视图 */
async function getCardBookPanelView(forceRefresh = false, claimedState = null) {
    const fragmentItemId = toNum(cardBookCfg.fragmentItemId) || 1010;
    const cardBookReply = await api.getCardBookForPanel(forceRefresh, 0);
    // 写后读可能暂时落后于领取回包，只补充服务端已确认领取的档位。
    if (claimedState) {
        const books = cardBookReply.books || [];
        const current = books.find(b => toNum(b.book_id) === toNum(claimedState.book_id));
        if (current) {
            current.claimed_reward_ids = [...new Set([...(current.claimed_reward_ids || []),
                ...(claimedState.claimed_reward_ids || [])].map(toNum))];
        } else {
            cardBookReply.books = [...books, claimedState];
        }
    }
    const inboxRes = await api.getCardInbox()
        .then(rsp => ({ ok: true, data: rsp, error: '' }))
        .catch(err => ({ ok: false, data: null, error: String((err && err.message) || err || '读取收件箱失败') }));
    const quotaRes = await api.getDailyQuota()
        .then(rsp => ({ ok: true, data: rsp, error: '' }))
        .catch(err => ({ ok: false, data: null, error: String((err && err.message) || err || '读取今日额度失败') }));
    const fragmentCount = await safeGetFragmentCount(fragmentItemId);

    return buildCardBookView({
        cardBookReply,
        inboxReply: inboxRes.data,
        quotaReply: quotaRes.data,
        fragmentCount,
        inboxError: inboxRes.error,
        quotaError: quotaRes.error,
    });
}

/** 消耗卡牌碎片解锁指定明信片 */
async function manualUnlockCard(cardId) {
    const cId = toNum(cardId);
    if (cId <= 0) throw businessError('CARDBOOK_INVALID_CARD', '明信片 ID 无效');
    const rsp = await api.unlockCardByFragment(cId);
    const name = resolveCardName(cId);
    log('旅行纪念', `已使用碎片解锁明信片：${name}`, {
        module: 'pet_travel',
        event: 'cardbook_unlock',
        cardId: cId,
    });
    const view = await getCardBookPanelView(true);
    return {
        card: rsp && rsp.card ? { cardId: toNum(rsp.card.card_id), count: toNum(rsp.card.count), name } : null,
        view,
    };
}

// 同一本图册按服务端进度一次领取，自动巡检与手动操作共享锁。
const claimingBooks = new Set();
const recentClaims = new Map();
const CLAIM_SETTLE_MS = 30_000;
async function claimProgress(bookId, snapshot) {
    if (!Number.isSafeInteger(bookId) || bookId <= 0) throw businessError('CARDBOOK_INVALID_BOOK', '图册 ID 无效');
    if (claimingBooks.has(bookId)) throw businessError('CARDBOOK_BUSY', '图册正在领取中');
    claimingBooks.add(bookId);
    try {
        const book = snapshot || buildCardBookView({ cardBookReply: await api.getCardBook(0) }).books.find(b => b.bookId === bookId);
        if (!book?.progressRewards.some(r => r.claimable)) throw businessError('CARDBOOK_NOT_READY', '该图册暂无可领取奖励，请刷新');
        // 同一组未领取档位在超时或读到旧快照时不立即重发。
        const key = book.progressRewards.filter(r => r.claimable).map(r => r.id).join(',');
        const recent = recentClaims.get(bookId);
        if (recent?.key === key && Date.now() < recent.until)
            throw businessError('CARDBOOK_PENDING', '已提交领取，请稍后刷新核实');
        recentClaims.set(bookId, { key, until: Date.now() + CLAIM_SETTLE_MS });
        const rsp = await api.claimBookProgressReward(bookId);
        const rewards = normalizeRewards(rsp?.rewards);
        const state = rsp?.book_state;
        const confirmed = state?.claimed_reward_ids?.some(id => book.progressRewards.some(r => r.claimable && r.id === toNum(id)));
        if ((state && toNum(state.book_id) !== bookId) || (!rewards.length && !confirmed)) throw businessError('CARDBOOK_UNKNOWN', '领取结果未确认，请刷新核实');
        return { rewards, state };
    } finally {
        claimingBooks.delete(bookId);
    }
}

async function manualClaimProgressReward(bookId) {
    const { rewards, state } = await claimProgress(bookId);
    log('旅行纪念', `已领取图册 #${bookId} 进度奖励：${summarizeRewardsText(rewards)}`, {
        module: 'pet_travel', event: 'cardbook_claim_progress', bookId,
    });
    const view = await getCardBookPanelView(true, state);
    return { rewards, view };
}

/** 清除新卡 NEW 标记 */
async function manualClearNewCards(cardIds = []) {
    let targetIds = Array.isArray(cardIds) ? cardIds.map(id => toNum(id)).filter(id => id > 0) : [];
    if (targetIds.length === 0) {
        const curReply = await api.getCardBook(0);
        targetIds = (Array.isArray(curReply && curReply.cards) ? curReply.cards : [])
            .filter(c => Boolean(c && c.is_new))
            .map(c => toNum(c.card_id))
            .filter(id => id > 0);
    }
    if (targetIds.length === 0) {
        const view = await getCardBookPanelView(false);
        return { clearedCardIds: [], view };
    }
    const rsp = await api.clearNewCards(targetIds);
    const clearedCardIds = (Array.isArray(rsp && rsp.cleared_card_ids) ? rsp.cleared_card_ids : [])
        .map(id => toNum(id))
        .filter(id => id > 0);
    const view = await getCardBookPanelView(true);
    return { clearedCardIds, view };
}

/** 查询各好友对指定卡片的持有数量 */
async function getCardFriendCountsView(cardId) {
    const cId = toNum(cardId);
    if (cId <= 0) throw businessError('CARDBOOK_INVALID_CARD', '明信片 ID 无效');
    const countsRsp = await api.getFriendCardCounts(cId);
    const friendsList = await friend.getFriendsList(false).catch(() => []);

    const friendInfoMap = new Map();
    for (const f of (Array.isArray(friendsList) ? friendsList : [])) {
        const gid = toNum(f && f.gid);
        if (gid <= 0) continue;
        friendInfoMap.set(gid, {
            name: String(f.remark || f.name || '').trim() || `好友#${gid}`,
            avatar: String(f.avatar_url || f.avatarUrl || ''),
            level: Math.max(0, toNum(f.level)),
        });
    }

    const friends = (Array.isArray(countsRsp && countsRsp.friend_counts) ? countsRsp.friend_counts : [])
        .map((fc) => {
            const gid = toNum(fc && fc.gid);
            if (gid <= 0) return null;
            const info = friendInfoMap.get(gid) || { name: `好友#${gid}`, avatar: '', level: 0 };
            const cardCount = Math.max(0, toNum(fc && fc.card_count));
            const cardCountValid = Boolean(fc && fc.card_count_valid);
            const unlocked = Boolean(fc && fc.unlocked);
            const hasDailyClaim = fc && fc.daily_claim_remaining !== undefined && fc.daily_claim_remaining !== null;
            const dailyClaimRemaining = hasDailyClaim ? Math.max(0, toNum(fc.daily_claim_remaining)) : null;
            return {
                gid,
                name: info.name,
                avatar: info.avatar,
                level: info.level,
                cardCount,
                cardCountValid,
                unlocked,
                dailyClaimRemaining,
                // 官方 TravelCardFriendSelectItem: 赠送要求对方 daily_claim_remaining > 0，索要要求 valid && count > 1
                canGiftTo: dailyClaimRemaining === null ? true : dailyClaimRemaining > 0,
                canRequestFrom: cardCountValid && cardCount > 1,
            };
        })
        .filter(Boolean);

    return {
        cardId: cId,
        cardName: resolveCardName(cId),
        selfCardCount: Math.max(0, toNum(countsRsp && countsRsp.self_card_count)),
        friends,
    };
}

/** 赠送多余明信片给好友 */
async function manualGiftCard(cardId, receiverGid) {
    const cId = toNum(cardId);
    const gid = toNum(receiverGid);
    if (cId <= 0) throw businessError('CARDBOOK_INVALID_CARD', '明信片 ID 无效');
    if (gid <= 0) throw businessError('CARDBOOK_INVALID_FRIEND', '好友 GID 无效');
    const rsp = await api.giftCard(cId, gid);
    const cardName = resolveCardName(cId);
    log('旅行纪念', `已将明信片「${cardName}」赠送给好友 ${gid}`, {
        module: 'pet_travel',
        event: 'cardbook_gift',
        cardId: cId,
        receiverGid: gid,
    });
    const view = await getCardBookPanelView(true);
    return {
        dailyGiftRemaining: toNum(rsp && rsp.daily_gift_remaining),
        view,
    };
}

/** 向好友索要明信片 */
async function manualRequestCard(cardId, targetGid) {
    const cId = toNum(cardId);
    const gid = toNum(targetGid);
    if (cId <= 0) throw businessError('CARDBOOK_INVALID_CARD', '明信片 ID 无效');
    if (gid <= 0) throw businessError('CARDBOOK_INVALID_FRIEND', '好友 GID 无效');
    const rsp = await api.requestCard(cId, gid);
    const cardName = resolveCardName(cId);
    log('旅行纪念', `已向好友 ${gid} 索要明信片「${cardName}」`, {
        module: 'pet_travel',
        event: 'cardbook_request',
        cardId: cId,
        targetGid: gid,
    });
    const view = await getCardBookPanelView(true);
    return {
        dailyRequestRemaining: toNum(rsp && rsp.daily_request_remaining),
        view,
    };
}

/** 领取收件箱中好友赠送的明信片 */
async function manualClaimCardGift(messageId) {
    const mId = String(messageId || '').trim();
    if (!mId) throw businessError('CARDBOOK_INVALID_MESSAGE', '消息 ID 无效');
    const rsp = await api.claimCardGift(mId);
    const cardId = toNum(rsp && rsp.card && rsp.card.card_id);
    const cardName = resolveCardName(cardId);
    const rewards = normalizeRewards(rsp && rsp.rewards);
    const rewardText = summarizeRewardsText(rewards);
    log('旅行纪念', `已领取好友赠卡「${cardName || `#${cardId}`}」${rewardText ? `（附加：${rewardText}）` : ''}`, {
        module: 'pet_travel',
        event: 'cardbook_claim_gift',
        messageId: mId,
        cardId,
    });
    const view = await getCardBookPanelView(true);
    return {
        card: rsp && rsp.card ? { cardId, count: toNum(rsp.card.count), name: cardName } : null,
        rewards,
        view,
    };
}

/** 同意好友索卡请求 */
async function manualAgreeCardRequest(messageId) {
    const mId = String(messageId || '').trim();
    if (!mId) throw businessError('CARDBOOK_INVALID_MESSAGE', '消息 ID 无效');
    const rsp = await api.agreeCardRequest(mId);
    log('旅行纪念', '已同意好友索卡请求并送出明信片', {
        module: 'pet_travel',
        event: 'cardbook_agree_request',
        messageId: mId,
    });
    const view = await getCardBookPanelView(true);
    return {
        dailyGiftRemaining: toNum(rsp && rsp.daily_gift_remaining),
        view,
    };
}

/** 拒绝好友索卡请求 */
async function manualRejectCardRequest(messageId) {
    const mId = String(messageId || '').trim();
    if (!mId) throw businessError('CARDBOOK_INVALID_MESSAGE', '消息 ID 无效');
    await api.rejectCardRequest(mId);
    log('旅行纪念', '已拒绝好友索卡请求', {
        module: 'pet_travel',
        event: 'cardbook_reject_request',
        messageId: mId,
    });
    const view = await getCardBookPanelView(true);
    return { view };
}

const CARDBOOK_AUTO_COOLDOWN_MS = 30 * 60_000;
let autoCooldownUntil = 0;

function resetCardBookAutoStateForTests() {
    recentClaims.clear();
    autoCooldownUntil = 0;
}

/**
 * 零消耗自动化：自动领取图册收集进度奖励 + 自动领取收件箱中好友赠送的卡片。
 * 绝不消耗碎片或主动/被动送出卡片。
 */
async function runCardBookAutoClaims({ actions = [] } = {}) {
    const now = Date.now();
    if (now < autoCooldownUntil) {
        return { claimedProgress: 0, claimedGifts: 0, skipped: true };
    }

    let cardBookReply = null;
    try {
        cardBookReply = await api.getCardBook(0, 1, { timeoutMs: 8000 });
        autoCooldownUntil = 0;
    } catch (err) {
        autoCooldownUntil = Date.now() + CARDBOOK_AUTO_COOLDOWN_MS;
        logWarn('旅行纪念', `自动巡检拉取图册失败，暂停 30 分钟: ${(err && err.message) || err}`);
        return { claimedProgress: 0, claimedGifts: 0 };
    }

    const inboxReply = await api.getCardInbox({ timeoutMs: 8000 }).catch(() => null);

    const view = buildCardBookView({ cardBookReply, inboxReply });
    let claimedProgress = 0;
    let claimedGifts = 0;

    for (const book of view.books) {
        if (!book.progressRewards.some(r => r.claimable)) continue;
        try {
            const { rewards } = await claimProgress(book.bookId, book);
            const text = summarizeRewardsText(rewards) || '领取完成';
            claimedProgress += 1;
            actions.push(`领取${book.name}进度奖励(${text})`);
            log('旅行纪念', `自动领取「${book.name}」进度奖励：${text}`, {
                module: 'pet_travel', event: 'auto_claim_cardbook_progress', bookId: book.bookId,
            });
        } catch (err) {
            logWarn('旅行纪念', `自动领取图册 #${book.bookId} 失败: ${err.message || err}`);
        }
    }

    for (const msg of view.inbox) {
        if (msg.type !== CARD_INBOX_TYPE.GIFT) continue;
        try {
            await api.claimCardGift(msg.messageId);
            claimedGifts += 1;
            actions.push(`领取好友赠卡(${msg.cardName})`);
            log('旅行纪念', `自动领取 ${msg.senderName} 赠送的明信片「${msg.cardName}」`, {
                module: 'pet_travel',
                event: 'auto_claim_cardbook_gift',
                messageId: msg.messageId,
                cardId: msg.cardId,
            });
        } catch (err) {
            logWarn('旅行纪念', `自动领取赠卡 ${msg.cardName} 失败: ${err.message || err}`);
        }
    }

    return { claimedProgress, claimedGifts };
}

module.exports = {
    CARD_TYPE_NAMES,
    CARD_SOURCE_NAMES,
    CARD_INBOX_TYPE,
    getCardMeta,
    resolveCardName,
    buildCardBookView,
    getCardBookPanelView,
    manualUnlockCard,
    manualClaimProgressReward,
    manualClearNewCards,
    getCardFriendCountsView,
    manualGiftCard,
    manualRequestCard,
    manualClaimCardGift,
    manualAgreeCardRequest,
    manualRejectCardRequest,
    runCardBookAutoClaims,
    resetCardBookAutoStateForTests,
};
