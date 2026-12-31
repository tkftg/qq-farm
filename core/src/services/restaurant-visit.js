/**
 * 好友餐厅互动（第二阶段）
 *
 * 与 pasture-visit.js 同构：
 *   - 5 分钟默认冷却，每轮最多互动 5 位好友，不抢农场核心预算。
 *   - 一次调用 FriendService.GetAll(global_scene_id=3) 直接读取全量好友的
 *     FriendRestaurant 摘要（can_mooch / can_clean_trash / can_study），绝不盲扫。
 *
 * 能力（默认全部关闭，由用户按需开启）：
 *   1. 帮好友清理垃圾（restaurant_friend_clean）：获取访客视图垃圾列表后 CleanTrash
 *   2. 去好友餐厅蹭饭（restaurant_friend_mooch）：MoochDish
 *   3. 派驻好友餐厅学艺（restaurant_study_dispatch）：当前无进行中学艺时选候选菜品 DispatchStudy
 */

const { toNum, log, logWarn } = require('../utils/utils');
const { getAutomation } = require('../models/store');
const { getUserState } = require('../utils/network');
const { recordEvent } = require('./daily-events');
const api = require('./restaurant-api');
const { getDishName } = require('./restaurant-analyzer');

const VISIT_COOLDOWN_MS = 5 * 60_000;
const MAX_FRIENDS_PER_ROUND = 5;

let lastVisitAtMs = 0;

function logVisit(message, extra) {
    log('餐厅', message, { module: 'restaurant', ...(extra || {}) });
}

function noteEvent(level, message) {
    try {
        recordEvent((getUserState() || {}).accountId, level, 'restaurant', message);
    } catch { /* ignore */ }
}

function extractCode(err) {
    const direct = Number(err && (err.serverErrorCode ?? err.code));
    if (Number.isFinite(direct) && direct > 0) return direct;
    const m = String((err && err.message) || '').match(/code=\s*(\d+)/);
    return m ? Number(m[1]) : 0;
}

function isTransientError(err) {
    const msg = String((err && err.message) || '');
    return /请求超时|连接未打开|连接已关闭|WebSocket|LOCAL_BUSINESS_PAUSED|ECONNRESET|ETIMEDOUT/.test(msg);
}

/**
 * 执行一轮好友餐厅互动（帮清垃圾 / 蹭饭 / 派驻学艺）。
 * @param {{ force?: boolean, activeStudyCount?: number }} [options]
 */
async function checkFriendRestaurants(options = {}) {
    const auto = getAutomation() || {};
    const wantClean = !!auto.restaurant_friend_clean || options.forceClean === true;
    const wantMooch = !!auto.restaurant_friend_mooch || options.forceMooch === true;
    const wantStudy = !!auto.restaurant_study_dispatch || options.forceStudy === true;
    if (!wantClean && !wantMooch && !wantStudy) {
        return { cleaned: 0, mooched: 0, studied: 0 };
    }

    const now = Date.now();
    if (!options.force && now - lastVisitAtMs < VISIT_COOLDOWN_MS) {
        return { cleaned: 0, mooched: 0, studied: 0 };
    }
    lastVisitAtMs = now;

    let friends;
    try {
        friends = await api.getRestaurantFriends();
    } catch (err) {
        if (!isTransientError(err)) {
            logWarn('餐厅', `拉取好友餐厅列表失败: ${err.message}`);
        }
        return { cleaned: 0, mooched: 0, studied: 0 };
    }

    const selfGid = api.selfGid();
    const candidates = (Array.isArray(friends) ? friends : []).filter(f => {
        const gid = toNum(f && f.gid);
        return gid > 0 && gid !== selfGid && f.restaurant;
    });

    let cleaned = 0;
    let mooched = 0;
    let studied = 0;
    let visited = 0;

    const runInHostRestaurant = (hostGid, hostType, fn) => (
        typeof api.withFriendRestaurantVisit === 'function'
            ? api.withFriendRestaurantVisit(hostGid, hostType, fn)
            : fn()
    );

    // 1. 帮好友清垃圾
    if (wantClean) {
        for (const friend of candidates) {
            if (visited >= MAX_FRIENDS_PER_ROUND) break;
            if (!friend.restaurant.social || !friend.restaurant.social.can_clean_trash) continue;
            const gid = toNum(friend.gid);
            const hostType = toNum(friend.host_type);
            visited += 1;
            try {
                await runInHostRestaurant(gid, hostType, async () => {
                    const viewReply = await api.getRestaurantVisitorView(gid, hostType);
                    const trashes = (viewReply && viewReply.restaurant && viewReply.restaurant.social
                        && Array.isArray(viewReply.restaurant.social.trashes))
                        ? viewReply.restaurant.social.trashes
                        : [];
                    const trashIds = trashes.map(t => toNum(t.trash_id)).filter(id => id > 0);
                    if (!trashIds.length) return;
                    const cleanReply = await api.cleanTrash(gid, trashIds);
                    const cnt = toNum(cleanReply && cleanReply.cleaned_count) || trashIds.length;
                    cleaned += cnt;
                });
            } catch (err) {
                if (!isTransientError(err)) {
                    logWarn('餐厅', `帮好友 ${friend.name || gid} 清理餐厅垃圾失败: ${err.message}`);
                }
            }
        }
    }

    // 2. 去好友餐厅蹭饭
    if (wantMooch) {
        for (const friend of candidates) {
            if (visited >= MAX_FRIENDS_PER_ROUND) break;
            if (!friend.restaurant.social || !friend.restaurant.social.can_mooch) continue;
            const gid = toNum(friend.gid);
            const hostType = toNum(friend.host_type);
            visited += 1;
            try {
                await runInHostRestaurant(gid, hostType, async () => {
                    const reply = await api.moochDish(gid);
                    const dishes = Array.isArray(reply && reply.dishes) ? reply.dishes : [];
                    const coin = toNum(reply && reply.coin);
                    if (dishes.length > 0 || coin > 0) {
                        mooched += 1;
                    }
                });
            } catch (err) {
                if (!isTransientError(err)) {
                    logWarn('餐厅', `去好友 ${friend.name || gid} 餐厅蹭饭失败: ${err.message}`);
                }
            }
        }
    }

    // 3. 派驻好友餐厅学艺（仅当目前无进行中的学艺时）
    if (wantStudy && !(Number(options.activeStudyCount) > 0)) {
        for (const friend of candidates) {
            if (visited >= MAX_FRIENDS_PER_ROUND) break;
            const study = friend.restaurant.study;
            if (!study || !study.can_study || toNum(study.reception_free) <= 0) continue;
            const gid = toNum(friend.gid);
            const hostType = toNum(friend.host_type);
            visited += 1;
            let dispatched = false;
            try {
                await runInHostRestaurant(gid, hostType, async () => {
                    const candReply = await api.getStudyCandidates(gid, hostType);
                    const list = Array.isArray(candReply && candReply.candidates) ? candReply.candidates : [];
                    // 优先选本菜系且未满熟练度的菜品
                    const picked = list
                        .filter(c => toNum(c.dish_id) > 0 && toNum(c.total_proficiency) < toNum(c.proficiency_cap))
                        .sort((a, b) => Number(!!b.is_my_cuisine) - Number(!!a.is_my_cuisine)
                            || toNum(b.preview && b.preview.expected_proficiency) - toNum(a.preview && a.preview.expected_proficiency))[0];
                    if (!picked) return;
                    await api.dispatchStudy(gid, toNum(picked.dish_id), hostType);
                    studied += 1;
                    dispatched = true;
                    logVisit(`已派驻到好友 ${friend.name || gid} 餐厅学艺（${getDishName(picked.dish_id)}）`, {
                        event: '餐厅派驻学艺', hostGid: gid, dishId: toNum(picked.dish_id),
                    });
                });
                if (dispatched) break;
            } catch (err) {
                const code = extractCode(err);
                if (code === api.RESTAURANT_ERROR_CODES.STUDY_LOCKED
                    || code === api.RESTAURANT_ERROR_CODES.STUDY_SLOT_FULL) {
                    break;
                }
                if (!isTransientError(err)) {
                    logWarn('餐厅', `派驻好友 ${friend.name || gid} 学艺失败: ${err.message}`);
                }
            }
        }
    }

    if (cleaned > 0 || mooched > 0 || studied > 0) {
        const parts = [];
        if (cleaned > 0) parts.push(`帮清垃圾 ${cleaned}`);
        if (mooched > 0) parts.push(`蹭饭 ${mooched} 次`);
        if (studied > 0) parts.push(`派驻学艺 ${studied} 次`);
        const summary = `好友餐厅互动完成：${parts.join('，')}`;
        logVisit(summary, { event: '好友餐厅互动', cleaned, mooched, studied });
        noteEvent('info', summary);
    }

    return { cleaned, mooched, studied };
}

function resetRestaurantVisitForTests() {
    lastVisitAtMs = 0;
}

module.exports = {
    MAX_FRIENDS_PER_ROUND,
    VISIT_COOLDOWN_MS,
    checkFriendRestaurants,
    resetRestaurantVisitForTests,
};
