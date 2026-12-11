/**
 * 宠物旅行 RPC 封装与面板读取短缓存
 *
 * 协议：gamepb.travelpb.TravelService（与农场/牧场共用同一 WebSocket + TSDK 网关）。
 * - 自动化主链路调用无缓存 RPC（getTravelInfo 等），拿到权威服务端状态后再做写操作。
 * - 面板读取走 getTravelInfoForPanel（15s 成功缓存 + 在途合并 + 15s 失败冷却），
 *   并在收到服务器 TravelSummaryNotify 推送或写操作成功时原地刷新缓存。
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');

const TRAVEL_SERVICE = 'gamepb.travelpb.TravelService';
const GOLD_ITEM_ID = 1001;
const DIAMOND_ITEM_ID = 1004;
const PANEL_CACHE_MS = 15 * 1000;

let panelSummaryCache = null;
let panelSummaryCacheAt = 0;
let panelSummaryInFlight = null;
let panelSummaryRetryAfter = 0;

function encodeEmpty(typeName) {
    const Type = types[typeName];
    return Type.encode(Type.create({})).finish();
}

async function callTravelRpc(method, reqTypeName, rspTypeName, payloadObj = {}) {
    const ReqType = types[reqTypeName];
    const RspType = types[rspTypeName];
    const body = payloadObj && Object.keys(payloadObj).length > 0
        ? ReqType.encode(ReqType.create(payloadObj)).finish()
        : encodeEmpty(reqTypeName);
    const { body: raw } = await sendMsgAsync(TRAVEL_SERVICE, method, body);
    return RspType.decode(raw);
}

/** 更新面板缓存（写操作返回 summary 或收到 TravelSummaryNotify 时调用） */
function updateCachedSummary(summary) {
    if (!summary) return;
    panelSummaryCache = summary;
    panelSummaryCacheAt = Date.now();
    panelSummaryRetryAfter = 0;
}

/** 面板缓存失效（账号状态变更或手动操作后调用） */
function invalidatePanelCache() {
    panelSummaryCache = null;
    panelSummaryCacheAt = 0;
    panelSummaryRetryAfter = 0;
    panelSummaryInFlight = null;
}

/** 拉取宠物旅行全量摘要（无缓存，用于写前权威校验与自动化） */
async function getTravelInfo() {
    const reply = await callTravelRpc('GetTravelInfo', 'TravelGetTravelInfoRequest', 'TravelGetTravelInfoReply');
    if (reply && reply.summary) updateCachedSummary(reply.summary);
    return reply;
}

/** 面板专用读取：15s 缓存 + 在途请求合并 + 15s 失败冷却 */
async function getTravelInfoForPanel(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && panelSummaryCache && now - panelSummaryCacheAt < PANEL_CACHE_MS) {
        return { summary: panelSummaryCache };
    }
    if (panelSummaryInFlight) return panelSummaryInFlight;
    if (!forceRefresh && now < panelSummaryRetryAfter) {
        throw new Error('宠物旅行状态读取冷却中，请稍后再试');
    }
    const pending = (async () => {
        try {
            const reply = await callTravelRpc('GetTravelInfo', 'TravelGetTravelInfoRequest', 'TravelGetTravelInfoReply');
            if (panelSummaryInFlight === pending && reply && reply.summary) {
                updateCachedSummary(reply.summary);
            }
            return reply;
        } catch (err) {
            if (panelSummaryInFlight === pending) {
                panelSummaryRetryAfter = Date.now() + PANEL_CACHE_MS;
            }
            throw err;
        }
    })();
    panelSummaryInFlight = pending;
    try {
        return await pending;
    } finally {
        if (panelSummaryInFlight === pending) panelSummaryInFlight = null;
    }
}

/** 领取初始旅行物资 */
async function claimInitialItem() {
    const reply = await callTravelRpc('ClaimInitialItem', 'TravelClaimInitialItemRequest', 'TravelClaimInitialItemReply');
    if (reply && reply.summary) updateCachedSummary(reply.summary);
    return reply;
}

/** 放入食物/玩具并让指定狗狗进入准备/出发状态 */
async function placeItem({ dogId, foods = [], toys = [], hostGid = 0, tripId = 0, inviteToken = '' }) {
    const payload = {
        dog_id: toLong(toNum(dogId)),
        foods: (Array.isArray(foods) ? foods : []).map(it => ({
            id: toLong(toNum(it.id)),
            count: toLong(Math.max(0, toNum(it.count))),
        })),
        toys: (Array.isArray(toys) ? toys : []).map(it => ({
            id: toLong(toNum(it.id)),
            count: toLong(Math.max(0, toNum(it.count))),
        })),
    };
    if (toNum(hostGid) > 0) payload.host_gid = toLong(toNum(hostGid));
    if (toNum(tripId) > 0) payload.trip_id = toLong(toNum(tripId));
    if (inviteToken) payload.invite_token = String(inviteToken);
    const reply = await callTravelRpc('PlaceItem', 'TravelPlaceItemRequest', 'TravelPlaceItemReply', payload);
    if (reply && reply.summary) updateCachedSummary(reply.summary);
    return reply;
}

/** 领取归来旅行结算奖励 */
async function claimSettle() {
    const reply = await callTravelRpc('ClaimSettle', 'TravelClaimSettleRequest', 'TravelClaimSettleReply');
    if (reply && reply.summary) updateCachedSummary(reply.summary);
    return reply;
}

/** 领取单封旅行信件奖励 */
async function claimLetter(uid) {
    const reply = await callTravelRpc('ClaimLetter', 'TravelClaimLetterRequest', 'TravelClaimLetterReply', {
        uid: toLong(toNum(uid)),
    });
    invalidatePanelCache();
    return reply;
}

/** 购买旅行商店商品（注意：钻石校验与二次确认必须在调用前由业务层完成） */
async function buyGoods(goodsId, num = 1) {
    const reply = await callTravelRpc('BuyGoods', 'TravelBuyGoodsRequest', 'TravelBuyGoodsReply', {
        goods_id: toLong(toNum(goodsId)),
        num: toLong(Math.max(1, toNum(num))),
    });
    if (reply && reply.summary) updateCachedSummary(reply.summary);
    return reply;
}

/** 拉取旅行城市地图解锁进度 */
async function getMap() {
    return callTravelRpc('GetMap', 'TravelGetMapRequest', 'TravelGetMapReply');
}

/** 分页拉取旅行游记列表 */
async function getDiaries(beforeTripId = 0, limit = 20) {
    return callTravelRpc('GetDiaries', 'TravelGetDiariesRequest', 'TravelGetDiariesReply', {
        before_trip_id: toLong(Math.max(0, toNum(beforeTripId))),
        limit: Math.max(1, Math.min(50, toNum(limit) || 20)),
    });
}

/** 查询旅行红点 */
async function getTravelRedDot() {
    return callTravelRpc('GetTravelRedDot', 'TravelGetTravelRedDotRequest', 'TravelGetTravelRedDotReply');
}

/** 标记旅行红点已读 */
async function markRedDot(redDots = []) {
    return callTravelRpc('MarkRedDot', 'TravelMarkRedDotRequest', 'TravelMarkRedDotReply', {
        red_dots: (Array.isArray(redDots) ? redDots : []).map(dot => ({
            type: toNum(dot.type),
            param1: toLong(toNum(dot.param1)),
        })),
    });
}

/** 拉取可邀请好友与已发出的结伴邀请状态 */
async function listSentInvites() {
    return callTravelRpc('ListSentInvites', 'TravelListSentInvitesRequest', 'TravelListSentInvitesReply');
}

/** 拉取收到的结伴邀请列表 */
async function listReceivedInvites() {
    return callTravelRpc('ListReceivedInvites', 'TravelListReceivedInvitesRequest', 'TravelListReceivedInvitesReply');
}

/** 向指定好友列表发送结伴旅行邀请 */
async function sendInvite(gids = []) {
    const validGids = [];
    for (const raw of (Array.isArray(gids) ? gids : [])) {
        const gid = toNum(raw);
        if (gid > 0 && !validGids.includes(gid)) validGids.push(gid);
    }
    if (validGids.length === 0) {
        throw new Error('缺少有效的好友 GID');
    }
    const reply = await callTravelRpc('SendInvite', 'TravelSendInviteRequest', 'TravelSendInviteReply', {
        gids: validGids.map(gid => toLong(gid)),
    });
    invalidatePanelCache();
    return reply;
}

module.exports = {
    TRAVEL_SERVICE,
    GOLD_ITEM_ID,
    DIAMOND_ITEM_ID,
    PANEL_CACHE_MS,
    updateCachedSummary,
    invalidatePanelCache,
    getTravelInfo,
    getTravelInfoForPanel,
    claimInitialItem,
    placeItem,
    claimSettle,
    claimLetter,
    buyGoods,
    getMap,
    getDiaries,
    getTravelRedDot,
    markRedDot,
    listSentInvites,
    listReceivedInvites,
    sendInvite,
};
