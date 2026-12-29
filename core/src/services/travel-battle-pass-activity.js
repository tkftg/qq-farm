/**
 * 川蜀纪行（游历战令 / GrowthFund，2026122500 族）读加写与面板手动操作服务
 *
 * 协议证据来自本机 PC QQ 小游戏客户端展开源码（activitypb.ts / ActivityBodyGrowthFundModel.ts /
 * TravelBattlePassUI.ts / TravelBattlePassBuyExpUI.ts）及线上 ActivityService.List/GetGroup 实测：
 * - 根活动：2026122500（type=1）
 * - 主玩法子节点：2026122501（type=23 GROWTH_FUND，TravelBattlePassUI，ActivityNode field 122）
 * - Operate 命令字（id = 2026122501）：
 *   75  = GROWTH_FUND_UNLOCK（解锁进阶战令，不附带请求体，回包 field 175）
 *   76  = GROWTH_FUND_CLAIM（领奖：一键全部领取不附带 field 200；单档领取传 field 200 { tier_id }；回包 field 176）
 *   100 = GROWTH_FUND_BUY_EXP（钻石购买经验：传 field 201 { diamond_count }；回包 field 200）
 */

const { sendMsgAsync, getWs, getUserState, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, log } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const CONFIG = require('../gameConfig/TravelBattlePassActivity.json');

const TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID = Number(CONFIG.rootActivityId) || 2026122500;
const TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID = Number(CONFIG.activityId) || 2026122501;
const SCORE_ITEM_ID = Number(CONFIG.scoreItemId) || 1009;
const DEFAULT_DIAMOND_ITEM_ID = Number(CONFIG.diamondItemId) || 1004;

const OPERATIONS = {
  unlock: [TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID, 75, null, { emptyBody: true }],
  claimAll: [TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID, 76, null, { emptyBody: true }],
  claimTier: [TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID, 76, 'growth_fund_claim'],
  buyExp: [TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID, 100, 'growth_fund_buy_exp'],
};

const MANUAL_ACTIONS = new Set(['claimAll', 'claimTier', 'unlock', 'buyExp']);

function businessError(code, message) {
  const err = new Error(message);
  err.code = code;
  err.business = true;
  return err;
}

function fail(code, message) {
  throw businessError(code, message);
}

function num64(value) {
  return Number(value) || 0;
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function trimTo(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function inputPositiveInt(value, max = 999999999) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) return Number.NaN;
    return value;
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : Number.NaN;
  }
  return Number.NaN;
}

function parseTips(payloadRaw) {
  if (!payloadRaw) return { title: '活动说明', lines: [] };
  let parsed = payloadRaw;
  if (typeof payloadRaw === 'string') {
    try {
      parsed = JSON.parse(payloadRaw);
    } catch {
      return { title: '活动说明', lines: [trimTo(payloadRaw, 1000)].filter(Boolean) };
    }
  }
  const title = trimTo(parsed?.tips?.title, 40) || '活动说明';
  const rawLines = Array.isArray(parsed?.tips?.txt) ? parsed.tips.txt : [];
  const lines = rawLines
    .filter(item => typeof item === 'string')
    .map(item => item.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 60);
  return { title, lines };
}

function normalizeRewardItem(raw) {
  const itemId = num64(raw?.id);
  const count = num64(raw?.count);
  if (itemId <= 0 || count <= 0) return null;
  const meta = getItemById(itemId);
  return {
    itemId,
    count,
    itemName: trimTo(meta?.name, 40) || `物品 #${itemId}`,
    image: getItemImageById(itemId) || '',
  };
}

function parseListRootNode(reply) {
  const groups = list(reply?.groups);
  for (const node of groups) {
    const act = node?.activity || node;
    const id = num64(act?.id);
    const parentId = num64(act?.parent_id);
    if (id === TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID && parentId === 0) {
      return {
        id,
        parentId,
        type: num64(act?.type),
        title: trimTo(act?.title, 60) || CONFIG.title || '川蜀纪行',
        startTime: num64(act?.start_time),
        endTime: num64(act?.end_time),
        visible: act?.visible === true,
        enabled: act?.enabled === true,
        status: num64(act?.status),
      };
    }
  }
  return null;
}

function decodeTravelBattlePassGroup(rawBody) {
  if (!rawBody || !types.TravelBattlePassGetGroupReply) return null;
  const reply = types.TravelBattlePassGetGroupReply.decode(
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  );
  const group = reply?.group;
  if (!group || num64(group.head?.activity_id) !== TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID) return null;
  const children = list(group.children);
  const mainNode = children.find(c => num64(c?.head?.activity_id) === TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID) || null;
  return {
    head: group.head,
    mainNode,
    body: mainNode?.growth_fund || null,
  };
}

function normalizeGrowthFundBody(body) {
  if (!body) return null;
  const unlocked = body.unlocked === true;
  const score = num64(body.score);
  const level = num64(body.level);
  const passType = num64(body.pass_type) || Number(CONFIG.passType) || 2;
  const scoreItemId = num64(body.score_item_id) || SCORE_ITEM_ID;
  const expPerDiamond = num64(body.exp_per_diamond) || Number(CONFIG.expPerDiamond) || 0;
  const convertFactorBp = Number(CONFIG.convertFactorBp) || 10000;
  const canBuyExp = expPerDiamond > 0 && convertFactorBp > 0;

  const unlockCost = list(body.unlock_cost)
    .map(normalizeRewardItem)
    .filter(Boolean);

  const rawTiers = list(body.tiers).filter(Boolean);
  const tiers = rawTiers
    .map((tier) => {
      const tierId = num64(tier.tier_id);
      const state = num64(tier.state);
      const conditions = list(tier.conditions).filter(Boolean).map(cond => ({
        type: trimTo(cond.type, 40),
        currentValue: num64(cond.current_value),
        targetValue: num64(cond.target_value),
        reached: cond.reached === true,
      }));
      const targetValue = conditions.length > 0 ? conditions[0].targetValue : 0;
      const currentValue = conditions.length > 0 ? conditions[0].currentValue : score;
      const isReached = conditions.length > 0
        ? conditions.every(cond => cond.reached)
        : (state === 2 || state === 3);
      const freeRewards = list(tier.free_reward).map(normalizeRewardItem).filter(Boolean);
      const paidRewards = list(tier.reward).map(normalizeRewardItem).filter(Boolean);
      const freeClaimed = tier.free_claimed === true;
      const paidClaimed = tier.paid_claimed === true;
      const canClaimFree = isReached && freeRewards.length > 0 && !freeClaimed;
      const canClaimPaid = unlocked && isReached && paidRewards.length > 0 && !paidClaimed;
      return {
        tierId,
        state,
        targetValue,
        currentValue,
        isReached,
        freeRewards,
        paidRewards,
        freeClaimed,
        paidClaimed,
        canClaimFree,
        canClaimPaid,
        claimable: canClaimFree || canClaimPaid,
      };
    })
    .sort((a, b) => a.tierId - b.tierId);

  const curTier = tiers.find(t => t.tierId === level) || null;
  const nextTier = tiers.find(t => t.tierId > level) || null;
  const isMaxLevel = tiers.length > 0 && !nextTier;
  const baseTarget = curTier ? curTier.targetValue : 0;
  const needInTier = nextTier ? Math.max(1, nextTier.targetValue - baseTarget) : 0;
  const currentInTier = nextTier ? Math.max(0, score - baseTarget) : needInTier;
  const progress = isMaxLevel
    ? 1
    : (needInTier > 0 ? Math.min(1, Math.max(0, currentInTier / needInTier)) : 0);

  let claimableTierCount = 0;
  let claimableFreeCount = 0;
  let claimablePaidCount = 0;
  for (const tier of tiers) {
    if (tier.claimable) claimableTierCount += 1;
    if (tier.canClaimFree) claimableFreeCount += 1;
    if (tier.canClaimPaid) claimablePaidCount += 1;
  }

  const buyableTiers = tiers.filter(t => t.tierId > level);
  const maxTierLevel = tiers.length > 0 ? tiers[tiers.length - 1].tierId : (Number(CONFIG.maxLevel) || 40);
  const scoreItemMeta = getItemById(scoreItemId);

  return {
    unlocked,
    unlockCost,
    unlockCostItemId: unlockCost[0]?.itemId || DEFAULT_DIAMOND_ITEM_ID,
    unlockCostCount: unlockCost[0]?.count || 0,
    score,
    level,
    maxLevel: maxTierLevel,
    passType,
    scoreItemId,
    scoreItemName: trimTo(scoreItemMeta?.name, 40) || '纪行之证',
    scoreItemImage: getItemImageById(scoreItemId) || '',
    expPerDiamond,
    convertFactorBp,
    canBuyExp,
    buyableLevelCount: buyableTiers.length,
    isMaxLevel,
    currentInTier,
    needInTier,
    progress,
    nextTierTarget: nextTier ? nextTier.targetValue : (curTier?.targetValue || 0),
    claimableTierCount,
    claimableFreeCount,
    claimablePaidCount,
    hasClaimable: claimableTierCount > 0,
    tiers,
  };
}

/**
 * 与官方 ActivityBodyGrowthFundModel.calcDiamondForLevels 一致：
 * ceil(10000 * (targetTier.targetValue - score) / (expPerDiamond * convertFactorBp))
 */
function calcDiamondForLevels(fund, levelCount) {
  if (!fund || !fund.canBuyExp) return 0;
  const count = Number(levelCount);
  if (!Number.isInteger(count) || count <= 0) return 0;
  const futureTiers = list(fund.tiers).filter(t => t.tierId > fund.level);
  if (futureTiers.length === 0) return 0;
  const targetTier = futureTiers[Math.min(count, futureTiers.length) - 1];
  if (!targetTier) return 0;
  const diff = num64(targetTier.targetValue) - num64(fund.score);
  if (diff <= 0) return 0;
  const denom = num64(fund.expPerDiamond) * num64(fund.convertFactorBp);
  if (denom <= 0) return 0;
  return Math.ceil((10000 * diff) / denom);
}

function timingOf(rootNode, nowSec) {
  const startTime = num64(rootNode?.startTime);
  const endTime = num64(rootNode?.endTime);
  let phase = 'open';
  if (endTime > 0 && nowSec >= endTime) phase = 'ended';
  else if (startTime > 0 && nowSec < startTime) phase = 'beforeStart';
  return { startTime, endTime, phase };
}

function assertTimingOpen(timing) {
  if (timing.phase === 'ended') {
    fail('TRAVEL_BATTLE_PASS_ENDED', '川蜀纪行已过截止时间，活动已结束');
  }
  if (timing.phase === 'beforeStart') {
    fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '川蜀纪行尚未开始，暂不可用');
  }
}

function defaultDeps() {
  const warehouse = require('./warehouse');
  const store = require('../models/store');
  return {
    sendMsgAsync,
    getWs,
    getUserState,
    isConnected,
    getBag: warehouse.getBag,
    getBagItems: warehouse.getBagItems,
    getAutomation: () => store.getAutomation(),
    now: Date.now,
  };
}

let inFlightLease = null;

function acquireLease() {
  if (inFlightLease) return null;
  inFlightLease = Symbol('travel-battle-pass');
  return inFlightLease;
}

function releaseLease(token) {
  if (token && inFlightLease === token) inFlightLease = null;
}

function assertConnectionStable(deps, initialWs) {
  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) {
    fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '账号未就绪或连接已断开，请稍后重试');
  }
  if (typeof deps.getWs === 'function' && initialWs !== undefined && deps.getWs() !== initialWs) {
    fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '连接状态已变化，请重新发起');
  }
}

async function fetchListRoot(deps) {
  const req = types.ActivityListRequest.encode(types.ActivityListRequest.create({ game_scene_id: 1 })).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'List', req);
  const reply = require('./activity-scenes').filterActivityList(types.ActivityListReply.decode(body));
  const root = parseListRootNode(reply);
  if (!root) {
    // 保留固定短语「未由当前 ActivityService.List 下发」供路由识别下架状态
    fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '川蜀纪行未由当前 ActivityService.List 下发');
  }
  return root;
}

async function fetchTravelBattlePassGroup(deps) {
  const req = types.ActivityGetGroupRequest.encode(
    types.ActivityGetGroupRequest.create({
      id: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
      uid: '',
    }),
  ).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', req);
  const decoded = decodeTravelBattlePassGroup(body);
  if (!decoded || !decoded.body) {
    fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '服务端未返回川蜀纪行战令数据');
  }
  return decoded;
}

async function sendTravelBattlePassOperate(operation, params, deps) {
  const [targetId, cmd, selector, opts] = operation;
  const payload = { id: toLong(targetId), cmd };
  if (selector && !opts?.emptyBody) {
    payload[selector] = params || {};
  }
  const req = types.TravelBattlePassOperateRequest.encode(
    types.TravelBattlePassOperateRequest.create(payload),
  ).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', req);
  const reply = types.TravelBattlePassOperateReply.decode(body);
  if (num64(reply.id) !== targetId || num64(reply.cmd) !== cmd) {
    const err = new Error('川蜀纪行活动响应不匹配，请刷新核对结果');
    err.code = 'TRAVEL_BATTLE_PASS_REPLY_MISMATCH';
    throw err;
  }
  return reply;
}

async function readBagSnapshot(deps) {
  const counts = new Map();
  if (typeof deps.getBag !== 'function' || typeof deps.getBagItems !== 'function') {
    return { available: false, counts };
  }
  try {
    const bag = await deps.getBag();
    for (const item of deps.getBagItems(bag) || []) {
      const id = num64(item?.id);
      if (id <= 0) continue;
      counts.set(id, (counts.get(id) || 0) + num64(item?.count));
    }
    return { available: true, counts };
  } catch {
    return { available: false, counts };
  }
}

function currencyBalance(itemId, diamond, bag) {
  if (itemId === DEFAULT_DIAMOND_ITEM_ID) {
    return Number.isSafeInteger(diamond) && diamond >= 0 ? diamond : null;
  }
  return bag?.available ? bag.counts.get(itemId) || 0 : null;
}

async function checkPurchaseBalance(deps, initialWs, itemId, cost, name) {
  const bag = itemId === DEFAULT_DIAMOND_ITEM_ID ? null : await readBagSnapshot(deps);
  assertConnectionStable(deps, initialWs);
  const owned = currencyBalance(itemId, deps.getUserState()?.diamond, bag);
  if (owned === null) {
    fail('TRAVEL_BATTLE_PASS_BALANCE_UNKNOWN', `${name}余额尚未同步，请刷新后重试`);
  }
  if (owned < cost) {
    fail('TRAVEL_BATTLE_PASS_INSUFFICIENT_CURRENCY', `${name}不足（需要 ${cost}，当前持有 ${owned}）`);
  }
}

function summarizeSnapshot({ root, decoded, bag, timing, diamond }) {
  const fund = normalizeGrowthFundBody(decoded.body);
  const mainHead = decoded.mainNode?.head || decoded.head;
  const tips = parseTips(mainHead?.payload);
  const diamondItemId = fund?.unlockCostItemId || DEFAULT_DIAMOND_ITEM_ID;
  const diamondMeta = getItemById(diamondItemId);

  return {
    activityId: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
    mainActivityId: TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
    title: root.title || CONFIG.title || '川蜀纪行',
    timing,
    fund,
    inventory: {
      available: bag.available,
      scoreItemId: fund?.scoreItemId || SCORE_ITEM_ID,
      scoreItemName: fund?.scoreItemName || '纪行之证',
      scoreBagCount: bag.counts.get(fund?.scoreItemId || SCORE_ITEM_ID) || 0,
      diamondItemId,
      diamondItemName: trimTo(diamondMeta?.name, 40) || '钻石',
      diamondCount: currencyBalance(diamondItemId, diamond, bag),
    },
    rulesTitle: tips.title,
    rules: tips.lines,
  };
}

async function getTravelBattlePassActivity(customDeps = {}) {
  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  assertConnectionStable(deps, initialWs);

  const nowSec = Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);
  const root = await fetchListRoot(deps);
  assertConnectionStable(deps, initialWs);
  const timing = timingOf(root, nowSec);
  assertTimingOpen(timing);

  const decoded = await fetchTravelBattlePassGroup(deps);
  assertConnectionStable(deps, initialWs);
  const bag = await readBagSnapshot(deps);

  const snapshot = summarizeSnapshot({ root, decoded, bag, timing, diamond: deps.getUserState()?.diamond });

  log('活动', '川蜀纪行只读状态刷新', {
    module: 'activity',
    event: 'travel_battle_pass_activity_read',
    activityId: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
    level: snapshot.fund?.level || 0,
    score: snapshot.fund?.score || 0,
    unlocked: snapshot.fund?.unlocked === true,
    claimableTierCount: snapshot.fund?.claimableTierCount || 0,
  });

  return snapshot;
}

function summarizeAwards(rawAwards) {
  const merged = new Map();
  for (const raw of list(rawAwards)) {
    const item = normalizeRewardItem(raw);
    if (!item) continue;
    const prev = merged.get(item.itemId);
    if (prev) prev.count += item.count;
    else merged.set(item.itemId, { ...item });
  }
  return [...merged.values()];
}

async function operateTravelBattlePass(action, input = {}, customDeps = {}) {
  if (!MANUAL_ACTIONS.has(action)) {
    fail('TRAVEL_BATTLE_PASS_INVALID_INPUT', `不支持的操作: ${action || '(空)'}`);
  }
  const safeInput = input && typeof input === 'object' ? input : {};
  const lease = acquireLease();
  if (!lease) {
    fail('TRAVEL_BATTLE_PASS_BUSY', '川蜀纪行操作正在进行中，请稍后重试');
  }

  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  const nowSec = () => Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);

  try {
    assertConnectionStable(deps, initialWs);
    const root = await fetchListRoot(deps);
    assertConnectionStable(deps, initialWs);
    assertTimingOpen(timingOf(root, nowSec()));

    const decoded = await fetchTravelBattlePassGroup(deps);
    assertConnectionStable(deps, initialWs);
    const fund = normalizeGrowthFundBody(decoded.body);
    if (!fund) {
      fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '服务端未返回川蜀纪行战令数据');
    }

    if (action === 'claimAll') {
      if (!fund.hasClaimable) {
        fail('TRAVEL_BATTLE_PASS_NO_CLAIMABLE', '当前没有可领取的川蜀纪行奖励');
      }
      const reply = await sendTravelBattlePassOperate(OPERATIONS.claimAll, {}, deps);
      const claimRsp = reply.growth_fund_claim;
      if (!claimRsp) {
        return { action, ok: false, outcome: 'unknown', command: 76, error: '一键领奖回复缺少明细数据，请刷新确认' };
      }
      const claimedTierIds = list(claimRsp.claimed_tier_ids).map(num64).filter(id => id > 0);
      const rewards = summarizeAwards(claimRsp.awards);
      const summaryText = rewards.length > 0
        ? rewards.map(r => `${r.itemName}×${r.count}`).join('、')
        : `共 ${claimedTierIds.length} 档奖励`;
      log('活动', `川蜀纪行一键领取奖励: ${summaryText}`, {
        module: 'activity', event: 'travel_battle_pass_operate', action, command: 76, claimedTierIds,
      });
      return {
        action,
        ok: true,
        command: 76,
        claimedTierIds,
        rewards,
        message: `成功一键领取：${summaryText}`,
      };
    }

    if (action === 'claimTier') {
      const tierId = inputPositiveInt(safeInput.tierId, 1000);
      if (!Number.isInteger(tierId)) {
        fail('TRAVEL_BATTLE_PASS_INVALID_INPUT', '请输入有效的档位编号');
      }
      const tier = fund.tiers.find(t => t.tierId === tierId);
      if (!tier) {
        fail('TRAVEL_BATTLE_PASS_INVALID_INPUT', `未知川蜀纪行档位: ${tierId}`);
      }
      if (!tier.claimable) {
        fail('TRAVEL_BATTLE_PASS_TIER_NOT_CLAIMABLE', `第 ${tierId} 档暂无可领取奖励`);
      }
      const reply = await sendTravelBattlePassOperate(OPERATIONS.claimTier, { tier_id: tierId }, deps);
      const claimRsp = reply.growth_fund_claim;
      if (!claimRsp) {
        return { action, ok: false, outcome: 'unknown', command: 76, error: '单档领奖回复缺少明细数据，请刷新确认' };
      }
      const claimedTierIds = list(claimRsp.claimed_tier_ids).map(num64).filter(id => id > 0);
      const rewards = summarizeAwards(claimRsp.awards);
      const summaryText = rewards.length > 0
        ? rewards.map(r => `${r.itemName}×${r.count}`).join('、')
        : `第 ${tierId} 档奖励`;
      log('活动', `川蜀纪行领取第 ${tierId} 档: ${summaryText}`, {
        module: 'activity', event: 'travel_battle_pass_operate', action, command: 76, tierId,
      });
      return {
        action,
        ok: true,
        command: 76,
        tierId,
        claimedTierIds,
        rewards,
        message: `成功领取第 ${tierId} 档：${summaryText}`,
      };
    }

    if (action === 'unlock') {
      if (fund.unlocked) {
        fail('TRAVEL_BATTLE_PASS_ALREADY_UNLOCKED', '进阶战令已解锁，无需重复购买');
      }
      const hasCost = fund.unlockCost.length > 0 && fund.unlockCostCount > 0;
      if (hasCost && safeInput.confirmDiamond !== true) {
        fail('DIAMOND_CONFIRM_REQUIRED', `解锁进阶战令需要消耗 ${fund.unlockCostCount}，请先手动二次确认`);
      }
      if (hasCost) {
        await checkPurchaseBalance(deps, initialWs, fund.unlockCostItemId, fund.unlockCostCount, fund.unlockCost[0]?.itemName || '货币');
        assertConnectionStable(deps, initialWs);
      }
      await sendTravelBattlePassOperate(OPERATIONS.unlock, {}, deps);
      log('活动', `川蜀纪行手动解锁进阶战令（消耗 ${fund.unlockCostCount}）`, {
        module: 'activity', event: 'travel_battle_pass_operate', action, command: 75,
      });
      return {
        action,
        ok: true,
        command: 75,
        message: '成功解锁川蜀纪行进阶战令',
      };
    }

    // action === 'buyExp'
    if (!fund.canBuyExp) {
      fail('TRAVEL_BATTLE_PASS_UNAVAILABLE', '当前战令未配置购买等级汇率');
    }
    if (fund.buyableLevelCount <= 0) {
      fail('TRAVEL_BATTLE_PASS_MAX_LEVEL', '川蜀纪行已达到最高等级，无需购买');
    }
    const levelCount = inputPositiveInt(safeInput.levelCount, fund.buyableLevelCount);
    if (!Number.isInteger(levelCount) || levelCount > fund.buyableLevelCount) {
      fail(
        'TRAVEL_BATTLE_PASS_INVALID_INPUT',
        `购买等级数无效（可选 1 ~ ${fund.buyableLevelCount} 级）`,
      );
    }
    const diamondCount = calcDiamondForLevels(fund, levelCount);
    if (diamondCount <= 0) {
      fail('TRAVEL_BATTLE_PASS_INVALID_INPUT', '计算所得购买钻石数量为 0，已取消');
    }
    if (safeInput.confirmDiamond !== true) {
      fail('DIAMOND_CONFIRM_REQUIRED', `购买 ${levelCount} 级战令需要消耗 ${diamondCount} 钻石，请先手动二次确认`);
    }
    if (safeInput.expectedDiamond != null) {
      const expected = inputPositiveInt(safeInput.expectedDiamond, 999999999);
      if (!Number.isInteger(expected) || expected !== diamondCount) {
        fail(
          'TRAVEL_BATTLE_PASS_PRICE_CHANGED',
          `当前购买 ${levelCount} 级实际需 ${diamondCount} 钻石（与确认时的 ${safeInput.expectedDiamond} 不符），请刷新后重试`,
        );
      }
    }

    await checkPurchaseBalance(deps, initialWs, DEFAULT_DIAMOND_ITEM_ID, diamondCount, '钻石');
    assertConnectionStable(deps, initialWs);

    const reply = await sendTravelBattlePassOperate(
      OPERATIONS.buyExp,
      { diamond_count: toLong(diamondCount) },
      deps,
    );
    const buyRsp = reply.growth_fund_buy_exp;
    if (!buyRsp) {
      return { action, ok: false, outcome: 'unknown', command: 100, error: '购买经验回复缺少明细数据，请刷新确认' };
    }
    const addedScore = num64(buyRsp.added_score);
    const score = num64(buyRsp.score);
    const level = num64(buyRsp.level);
    log('活动', `川蜀纪行手动购买等级 +${levelCount}（消耗 ${diamondCount} 钻石），当前 Lv.${level}`, {
      module: 'activity', event: 'travel_battle_pass_operate', action, command: 100, levelCount, diamondCount, addedScore, level,
    });
    return {
      action,
      ok: true,
      command: 100,
      levelCount,
      diamondCount,
      addedScore,
      score,
      level,
      message: `成功购买 ${levelCount} 级（消耗 ${diamondCount} 钻石，获得 ${addedScore} 积分，当前 Lv.${level}）`,
    };
  } finally {
    releaseLease(lease);
  }
}

const DAILY_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

const dailyClaimState = {
  key: 'travel_battle_pass_claim',
  unavailableDateKey: '',
  lastCheckAt: 0,
  lastDoneAt: 0,
};

function getDateKey(nowMs) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 定时巡查并自动领取「川蜀纪行」已解锁档位奖励（仅发 cmd 76 一键领奖，绝不自动消耗钻石）
 */
async function performDailyTravelBattlePassClaim(force = false, customDeps = {}) {
  const deps = { ...defaultDeps(), ...customDeps };
  const autoConfig = typeof deps.getAutomation === 'function' ? deps.getAutomation() : {};
  if (autoConfig?.travel_battle_pass_auto_claim !== true) {
    return false;
  }

  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  const today = getDateKey(now);
  if (!force && dailyClaimState.unavailableDateKey === today) return false;
  if (!force && dailyClaimState.lastCheckAt > 0 && now - dailyClaimState.lastCheckAt < DAILY_CHECK_COOLDOWN_MS) {
    return false;
  }

  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) return false;

  dailyClaimState.lastCheckAt = now;

  try {
    const root = await fetchListRoot(deps);
    const timing = timingOf(root, Math.floor(now / 1000));
    if (timing.phase !== 'open') {
      dailyClaimState.unavailableDateKey = today;
      return false;
    }

    const decoded = await fetchTravelBattlePassGroup(deps);
    const fund = normalizeGrowthFundBody(decoded.body);
    if (!fund || !fund.hasClaimable) {
      return false;
    }

    const res = await operateTravelBattlePass('claimAll', {}, deps);
    if (res && res.ok === true) {
      dailyClaimState.lastDoneAt = now;
      log('活动', `川蜀纪行自动领奖: ${res.message || '执行成功'}`, {
        module: 'activity',
        event: dailyClaimState.key,
        result: 'ok',
      });
      return true;
    }
    return false;
  } catch (err) {
    if (err && (err.code === 'TRAVEL_BATTLE_PASS_NO_CLAIMABLE' || err.code === 'TRAVEL_BATTLE_PASS_BUSY')) {
      return false;
    }
    if (err && err.code === 'TRAVEL_BATTLE_PASS_ENDED') {
      dailyClaimState.unavailableDateKey = today;
      return false;
    }
    if (
      err
      && err.code === 'TRAVEL_BATTLE_PASS_UNAVAILABLE'
      && String(err.message || '').includes('未由当前 ActivityService.List 下发')
    ) {
      dailyClaimState.unavailableDateKey = today;
      return false;
    }
    log('活动', `川蜀纪行自动领奖失败: ${err?.message || err}`, {
      module: 'activity',
      event: dailyClaimState.key,
      result: 'warn',
    });
    return false;
  }
}

function getTravelBattlePassClaimDailyState() {
  return {
    key: dailyClaimState.key,
    doneToday: false,
    lastCheckAt: dailyClaimState.lastCheckAt,
    lastDoneAt: dailyClaimState.lastDoneAt,
  };
}

function resetTravelBattlePassDailyStateForTest() {
  dailyClaimState.unavailableDateKey = '';
  dailyClaimState.lastCheckAt = 0;
  dailyClaimState.lastDoneAt = 0;
}

module.exports = {
  TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
  TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
  SCORE_ITEM_ID,
  DEFAULT_DIAMOND_ITEM_ID,
  OPERATIONS,
  MANUAL_ACTIONS,
  decodeTravelBattlePassGroup,
  normalizeGrowthFundBody,
  calcDiamondForLevels,
  getTravelBattlePassActivity,
  operateTravelBattlePass,
  performDailyTravelBattlePassClaim,
  getTravelBattlePassClaimDailyState,
  resetTravelBattlePassDailyStateForTest,
};
