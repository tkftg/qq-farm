/**
 * 琼酿换万金（PlumWine / QingMeiActivity，2026121700 族）服务
 *
 * 协议与静态资源对照 PC QQ 小游戏最新展开源码及线上 ActivityService 实测：
 * - 根活动：2026121700（type=1）
 * - 每日领黑布林种子子节点：2026121701（type=4，ActivityNode field 103 ActivityBodyDailySignin）
 *   Operate cmd=4（DAILY_SIGNIN_CLAIM），请求 field 103 { reward_id }，回包 field 104 { awards }
 * - 酿造紫琼酿子节点：2026121702（type=12，uid='QingMeiActivity'，ActivityNode field 108 ActivityBodyDoubleRewards）
 *   Operate cmd=14（DOUBLE_REWARDS_START），请求 field 112 { items: [{ uid, count }] }，回包 field 113 { total_value }
 *   Operate cmd=15（DOUBLE_REWARDS_STEP），请求 field 113 {}，回包 field 114 { step, step_multiplier, step_amount, finished }
 *   Operate cmd=16（DOUBLE_REWARDS_CLAIM），请求 field 114 { claim_type: 1|2 }，回包 field 115 { claim_type, reward_gold, awards }
 */

const { sendMsgAsync, getWs, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, log } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');

const PLUM_WINE_ROOT_ACTIVITY_ID = 2026121700;
const PLUM_WINE_SIGNIN_ACTIVITY_ID = 2026121701;
const PLUM_WINE_BREW_ACTIVITY_ID = 2026121702;
const PLUM_WINE_ACTIVITY_UID = 'QingMeiActivity';

const PLUM_WINE_SEED_ITEM_ID = 20017;
const PLUM_WINE_FRUIT_ITEM_ID = 40017;
const PLUM_WINE_REWARD_ITEM_ID = 1005;
const PLUM_WINE_SHARE_ID = 32; // confShareID.QingMeiNiangJiuActivity3

const CLAIM_TYPE_NORMAL = 1;
const CLAIM_TYPE_SHARE = 2;
const MAX_BREW_STEP_LOOPS = 12;

const OPERATIONS = {
  claimSeed: [PLUM_WINE_SIGNIN_ACTIVITY_ID, 4, 'daily_signin_claim'],
  startBrew: [PLUM_WINE_BREW_ACTIVITY_ID, 14, 'double_rewards_start'],
  stepBrew: [PLUM_WINE_BREW_ACTIVITY_ID, 15, 'double_rewards_step'],
  stepAllBrew: [PLUM_WINE_BREW_ACTIVITY_ID, 131, 'double_rewards_step_all'],
  claimReward: [PLUM_WINE_BREW_ACTIVITY_ID, 16, 'double_rewards_claim'],
};

const MANUAL_ACTIONS = new Set([
  'claimSeed',
  'startBrew',
  'stepBrew',
  'stepAllBrew',
  'claimReward',
  'brewAndSell',
]);

const DEFAULT_STEP_DELAY_MS = 650;
const DAILY_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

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

function delay(ms) {
  const duration = Math.max(0, Number(ms) || 0);
  if (duration <= 0) return Promise.resolve();
  return new Promise(resolve => setTimeout(resolve, duration));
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

function normalizeItem(raw) {
  const itemId = num64(raw?.id ?? raw?.itemId);
  const count = num64(raw?.count);
  if (itemId <= 0 || count <= 0) return null;
  const meta = getItemById(itemId);
  const fallbackName = itemId === 1001
    ? '金币'
    : itemId === 1005
      ? '金豆豆'
      : itemId === 1004
        ? '钻石'
        : `物品 #${itemId}`;
  return {
    itemId,
    count,
    itemName: trimTo(meta?.name, 40) || fallbackName,
    image: getItemImageById(itemId) || '',
  };
}

function summarizeAwards(rawAwards) {
  const merged = new Map();
  for (const raw of list(rawAwards)) {
    const item = normalizeItem(raw);
    if (!item) continue;
    const prev = merged.get(item.itemId);
    if (prev) prev.count += item.count;
    else merged.set(item.itemId, { ...item });
  }
  return [...merged.values()];
}

function parseListRootNode(reply) {
  const groups = list(reply?.groups);
  for (const node of groups) {
    const act = node?.activity || node;
    const id = num64(act?.id);
    const parentId = num64(act?.parent_id);
    if (id === PLUM_WINE_ROOT_ACTIVITY_ID && parentId === 0) {
      return {
        id,
        parentId,
        type: num64(act?.type),
        title: trimTo(act?.title, 60) || '琼酿换万金',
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
    fail('PLUM_WINE_ENDED', '琼酿换万金已过截止时间，活动已结束');
  }
  if (timing.phase === 'beforeStart') {
    fail('PLUM_WINE_UNAVAILABLE', '琼酿换万金尚未开始，暂不可用');
  }
}

function decodePlumWineGroup(rawBody) {
  if (!rawBody || !types.PlumWineGetGroupReply) return null;
  const reply = types.PlumWineGetGroupReply.decode(
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  );
  const group = reply?.group;
  if (!group || num64(group.head?.activity_id) !== PLUM_WINE_ROOT_ACTIVITY_ID) return null;
  const children = list(group.children);
  const signinNode = children.find(c => num64(c?.head?.activity_id) === PLUM_WINE_SIGNIN_ACTIVITY_ID) || null;
  const brewNode = children.find(c => num64(c?.head?.activity_id) === PLUM_WINE_BREW_ACTIVITY_ID) || null;
  return {
    head: group.head,
    signinNode,
    brewNode,
    dailySignin: signinNode?.daily_signin || null,
    doubleRewards: brewNode?.double_rewards || null,
  };
}

function normalizeDailySignin(signinNode, rawBody, nowSec) {
  const head = signinNode?.head || null;
  const claimStartTime = num64(head?.begin_time);
  const claimEndTime = num64(head?.end_time);
  const claimActive = (!claimStartTime || nowSec >= claimStartTime) && (!claimEndTime || nowSec < claimEndTime);
  const claimedToday = rawBody?.claimed_today === true;
  const rewards = list(rawBody?.rewards)
    .filter(Boolean)
    .map(r => ({
      id: num64(r.id),
      desc: trimTo(r.desc, 120),
      items: list(r.item).map(normalizeItem).filter(Boolean),
    }))
    .filter(r => r.id > 0);
  const firstReward = rewards[0] || null;
  const seedMeta = getItemById(PLUM_WINE_SEED_ITEM_ID);
  const primaryItem = firstReward?.items?.[0] || {
    itemId: PLUM_WINE_SEED_ITEM_ID,
    count: 0,
    itemName: trimTo(seedMeta?.name, 40) || '黑布林种子',
    image: getItemImageById(PLUM_WINE_SEED_ITEM_ID) || '',
  };

  return {
    activityId: num64(head?.activity_id) || PLUM_WINE_SIGNIN_ACTIVITY_ID,
    startTime: claimStartTime,
    endTime: claimEndTime,
    claimActive,
    claimedToday,
    // 注意：官方 ActivityHead 不含 field 22 (enabled)，protobufjs 解码默认值为 false，
    // 不能用 head.enabled !== false 门控（对照 QingMeiMainUI.ts 仅依赖活动有效期内未领取且存在奖励档位）。
    claimable: claimActive && !claimedToday && rewards.length > 0 && num64(head?.status) !== 2,
    rewardId: firstReward?.id || 0,
    rewardItem: primaryItem,
    rewards,
    seedBagCount: 0,
  };
}

function computeMultiplierFactor(multipliers, baseMultiplier) {
  const base = num64(baseMultiplier) || 100;
  let factor = 1;
  for (const m of list(multipliers)) {
    const val = num64(m);
    if (val > 0 && base > 0) factor *= val / base;
  }
  return Math.round((factor + Number.EPSILON) * 100) / 100;
}

function normalizeDoubleRewards(brewNode, rawBody) {
  const head = brewNode?.head || null;
  const dr = rawBody || {};
  const totalValue = num64(dr.total_value);
  const step = num64(dr.step);
  const stepCount = num64(dr.step_count);
  const stepMultipliers = list(dr.step_multipliers).map(num64);
  const stepAmounts = list(dr.step_amounts).map(num64);
  const canClaim = dr.can_claim === true;
  const baseMultiplier = num64(dr.base_multiplier) || 100;
  const allowedItemIds = list(dr.allowed_item_ids).map(num64).filter(id => id > 0);
  const shareRewardMultiplier = num64(dr.share_reward_multiplier);
  const rewardItemId = num64(dr.reward_item_id) || PLUM_WINE_REWARD_ITEM_ID;
  const rewardMeta = getItemById(rewardItemId);
  const isSettled = stepCount > 0 && step >= stepCount && !canClaim;
  const inProgress = totalValue > 0 && !isSettled;
  const currentAmount = stepAmounts.length > 0 ? stepAmounts[stepAmounts.length - 1] : totalValue;
  const totalMultiplierFactor = computeMultiplierFactor(stepMultipliers, baseMultiplier);
  const shareMultiplierRatio = baseMultiplier > 0 && shareRewardMultiplier > 0
    ? Math.round((shareRewardMultiplier / baseMultiplier) * 100) / 100
    : 2;
  const remainingSteps = inProgress ? Math.max(0, stepCount - step) : Math.max(0, stepCount);
  const shareEstimateAmount = currentAmount > 0
    ? (baseMultiplier > 0 && shareRewardMultiplier > 0
      ? Math.round((currentAmount * shareRewardMultiplier) / baseMultiplier)
      : Math.round(currentAmount * shareMultiplierRatio))
    : 0;

  return {
    activityId: num64(head?.activity_id) || PLUM_WINE_BREW_ACTIVITY_ID,
    startTime: num64(head?.begin_time),
    endTime: num64(head?.end_time),
    totalValue,
    step,
    stepCount,
    remainingSteps,
    stepMultipliers,
    stepAmounts,
    canClaim,
    isSettled,
    inProgress,
    canStart: !inProgress,
    canStep: inProgress && step < stepCount,
    baseMultiplier,
    allowedItemIds: allowedItemIds.length > 0 ? allowedItemIds : [PLUM_WINE_FRUIT_ITEM_ID],
    shareRewardMultiplier,
    shareMultiplierRatio,
    shareEstimateAmount,
    totalMultiplierFactor,
    currentAmount,
    rewardItemId,
    rewardItemName: trimTo(rewardMeta?.name, 40) || (rewardItemId === 1005 ? '金豆豆' : '金币'),
    rewardItemImage: getItemImageById(rewardItemId) || '',
    steps: stepMultipliers.map((mult, index) => ({
      index: index + 1,
      multiplier: mult,
      factor: baseMultiplier > 0 ? Math.round((mult / baseMultiplier) * 100) / 100 : 1,
      amount: stepAmounts[index] ?? 0,
      boosted: mult > baseMultiplier,
    })),
  };
}

function defaultDeps() {
  const warehouse = require('./warehouse');
  const store = require('../models/store');
  return {
    sendMsgAsync,
    getWs,
    isConnected,
    getBag: warehouse.getBag,
    getBagItems: warehouse.getBagItems,
    getAutomation: () => store.getAutomation(),
    stepDelayMs: DEFAULT_STEP_DELAY_MS,
    now: Date.now,
  };
}

let inFlightLease = null;

function acquireLease() {
  if (inFlightLease) return null;
  inFlightLease = Symbol('plum-wine');
  return inFlightLease;
}

function releaseLease(token) {
  if (token && inFlightLease === token) inFlightLease = null;
}

function assertConnectionStable(deps, initialWs) {
  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) {
    fail('PLUM_WINE_UNAVAILABLE', '账号未就绪或连接已断开，请稍后重试');
  }
  if (typeof deps.getWs === 'function' && initialWs !== undefined && deps.getWs() !== initialWs) {
    fail('PLUM_WINE_UNAVAILABLE', '连接状态已变化，请重新发起');
  }
}

async function fetchListRoot(deps) {
  const req = types.ActivityListRequest.encode(types.ActivityListRequest.create({ game_scene_id: 1 })).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'List', req);
  const reply = require('./activity-scenes').filterActivityList(types.ActivityListReply.decode(body));
  const root = parseListRootNode(reply);
  if (!root) {
    // 保留固定短语「未由当前 ActivityService.List 下发」供路由识别下架状态
    fail('PLUM_WINE_UNAVAILABLE', '琼酿换万金未由当前 ActivityService.List 下发');
  }
  return root;
}

async function fetchPlumWineGroup(deps) {
  let lastErr = null;
  for (const uid of [PLUM_WINE_ACTIVITY_UID, '']) {
    try {
      const req = types.ActivityGetGroupRequest.encode(
        types.ActivityGetGroupRequest.create({
          id: PLUM_WINE_ROOT_ACTIVITY_ID,
          uid,
        }),
      ).finish();
      const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', req);
      const decoded = decodePlumWineGroup(body);
      if (decoded && (decoded.dailySignin || decoded.doubleRewards)) {
        return decoded;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  fail('PLUM_WINE_UNAVAILABLE', '服务端未返回琼酿换万金活动数据');
}

async function sendPlumWineOperate(operation, params, deps) {
  const [targetId, cmd, selector] = operation;
  const payload = { id: toLong(targetId), cmd };
  if (selector) {
    payload[selector] = params || {};
  }
  const req = types.PlumWineOperateRequest.encode(
    types.PlumWineOperateRequest.create(payload),
  ).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', req);
  const reply = types.PlumWineOperateReply.decode(body);
  if (num64(reply.id) !== targetId || num64(reply.cmd) !== cmd) {
    const err = new Error('琼酿换万金活动响应不匹配，请刷新核对结果');
    err.code = 'PLUM_WINE_REPLY_MISMATCH';
    throw err;
  }
  return reply;
}

async function readMaterialInventory(deps, allowedItemIds) {
  const allowedSet = new Set(
    list(allowedItemIds).map(num64).filter(id => id > 0),
  );
  if (allowedSet.size === 0) allowedSet.add(PLUM_WINE_FRUIT_ITEM_ID);

  if (typeof deps.getBag !== 'function' || typeof deps.getBagItems !== 'function') {
    return { available: false, seedBagCount: 0, materials: [], totalMaterialCount: 0 };
  }
  try {
    const bag = await deps.getBag();
    const rawItems = list(deps.getBagItems(bag));
    let seedBagCount = 0;
    const materials = [];

    for (const raw of rawItems) {
      const id = num64(raw?.id);
      const uid = num64(raw?.uid);
      const count = Math.max(0, num64(raw?.count));
      if (id === PLUM_WINE_SEED_ITEM_ID && count > 0) {
        seedBagCount += count;
      }
      if (!allowedSet.has(id) || uid <= 0 || count <= 0) continue;
      if (raw?.is_lock === true || raw?.isLock === true) continue;
      const meta = getItemById(id);
      const mutantTypes = list(raw?.mutant_types).map(num64).filter(v => v > 0);
      materials.push({
        uid,
        itemId: id,
        itemName: trimTo(meta?.name, 40) || '黑布林',
        image: getItemImageById(id) || '',
        count,
        mutantTypes,
      });
    }

    materials.sort((a, b) => {
      const aMin = a.mutantTypes.length ? Math.min(...a.mutantTypes) : Number.MAX_SAFE_INTEGER;
      const bMin = b.mutantTypes.length ? Math.min(...b.mutantTypes) : Number.MAX_SAFE_INTEGER;
      if (aMin !== bMin) return aMin - bMin;
      return a.uid - b.uid;
    });

    const totalMaterialCount = materials.reduce((sum, item) => sum + item.count, 0);
    return { available: true, seedBagCount, materials, totalMaterialCount };
  } catch {
    return { available: false, seedBagCount: 0, materials: [], totalMaterialCount: 0 };
  }
}

function summarizeSnapshot({ root, decoded, inventory, timing }) {
  const dailySignin = normalizeDailySignin(decoded.signinNode, decoded.dailySignin, Math.floor(Date.now() / 1000));
  dailySignin.seedBagCount = inventory.seedBagCount;
  const brew = normalizeDoubleRewards(decoded.brewNode, decoded.doubleRewards);
  const tips = parseTips(decoded.brewNode?.head?.payload || decoded.signinNode?.head?.payload || decoded.head?.payload);
  const seedMeta = getItemById(PLUM_WINE_SEED_ITEM_ID);
  const fruitMeta = getItemById(PLUM_WINE_FRUIT_ITEM_ID);

  return {
    activityId: PLUM_WINE_ROOT_ACTIVITY_ID,
    signinActivityId: PLUM_WINE_SIGNIN_ACTIVITY_ID,
    brewActivityId: PLUM_WINE_BREW_ACTIVITY_ID,
    title: root.title || '琼酿换万金',
    timing,
    dailySignin,
    brew,
    materials: inventory.materials,
    totalMaterialCount: inventory.totalMaterialCount,
    inventoryAvailable: inventory.available,
    seedInfo: {
      itemId: PLUM_WINE_SEED_ITEM_ID,
      itemName: trimTo(seedMeta?.name, 40) || '黑布林种子',
      image: getItemImageById(PLUM_WINE_SEED_ITEM_ID) || '',
      count: inventory.seedBagCount,
    },
    fruitInfo: {
      itemId: PLUM_WINE_FRUIT_ITEM_ID,
      itemName: trimTo(fruitMeta?.name, 40) || '黑布林',
      image: getItemImageById(PLUM_WINE_FRUIT_ITEM_ID) || '',
      count: inventory.totalMaterialCount,
    },
    rulesTitle: tips.title,
    rules: tips.lines,
  };
}

async function getPlumWineActivity(customDeps = {}) {
  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  assertConnectionStable(deps, initialWs);

  const nowMs = typeof deps.now === 'function' ? deps.now() : Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const root = await fetchListRoot(deps);
  assertConnectionStable(deps, initialWs);
  const timing = timingOf(root, nowSec);
  assertTimingOpen(timing);

  const decoded = await fetchPlumWineGroup(deps);
  assertConnectionStable(deps, initialWs);

  const allowedIds = list(decoded.doubleRewards?.allowed_item_ids).map(num64).filter(id => id > 0);
  const inventory = await readMaterialInventory(deps, allowedIds);
  const snapshot = summarizeSnapshot({ root, decoded, inventory, timing });
  // 校准 dailySignin 的 claimActive 时间戳为外部注入 nowSec
  snapshot.dailySignin = normalizeDailySignin(decoded.signinNode, decoded.dailySignin, nowSec);
  snapshot.dailySignin.seedBagCount = inventory.seedBagCount;

  log('活动', '琼酿换万金只读状态刷新', {
    module: 'activity',
    event: 'plum_wine_activity_read',
    activityId: PLUM_WINE_ROOT_ACTIVITY_ID,
    claimedToday: snapshot.dailySignin.claimedToday,
    inProgress: snapshot.brew.inProgress,
    step: snapshot.brew.step,
    totalMaterialCount: snapshot.totalMaterialCount,
  });

  return snapshot;
}

async function reportShareForDouble(deps) {
  const checkReq = types.CheckCanShareRequest.encode(
    types.CheckCanShareRequest.create({}),
  ).finish();
  const { body: checkBody } = await deps.sendMsgAsync('gamepb.sharepb.ShareService', 'CheckCanShare', checkReq);
  const checkRsp = types.CheckCanShareReply.decode(checkBody);
  if (!checkRsp || checkRsp.can_share === false) {
    fail('PLUM_WINE_SHARE_UNAVAILABLE', '当前不可分享翻倍（今日分享次数已用完或暂未开放），请改用直接卖出');
  }

  const shareReqType = types.ReportShareRequest;
  const payload = { share_id: toLong(PLUM_WINE_SHARE_ID), params: [], channel: 0, doc_id: toLong(0) };
  const reportReq = shareReqType.encode(shareReqType.create(payload)).finish();
  await deps.sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', reportReq);
  return true;
}

function formatStepFactor(stepMultiplier, baseMultiplier) {
  const base = num64(baseMultiplier) || 100;
  const mult = num64(stepMultiplier);
  if (mult <= 0 || base <= 0) return 1;
  return Math.round(((mult / base) + Number.EPSILON) * 100) / 100;
}

function formatStepCritSummary(steps, baseMultiplier) {
  const stepList = list(steps);
  if (stepList.length === 0) {
    return { boostedCount: 0, text: '' };
  }
  const base = num64(baseMultiplier) || 100;
  let boostedCount = 0;
  const parts = stepList.map((s, idx) => {
    const stepNum = num64(s?.step ?? s?.index) || (idx + 1);
    const mult = num64(s?.stepMultiplier ?? s?.multiplier);
    const factor = s?.factor != null ? Number(s.factor) : formatStepFactor(mult, base);
    const boosted = s?.boosted === true || mult > base || factor > 1;
    if (boosted) boostedCount += 1;
    return boosted ? `第${stepNum}步 ×${factor}暴击` : `第${stepNum}步 价格不变`;
  });
  return { boostedCount, text: parts.join('、') };
}

async function ensureBrewStartedAndStepAll(initialBrew, safeInput, deps, initialWs) {
  let brew = { ...initialBrew };
  let started = false;

  if (!brew.inProgress) {
    const inventory = await readMaterialInventory(deps, brew.allowedItemIds);
    const selectItems = resolveSelectItems(safeInput, inventory);
    const startReply = await sendPlumWineOperate(OPERATIONS.startBrew, { items: selectItems }, deps);
    started = true;
    const replyDr = startReply?.activity?.double_rewards;
    const totalValue = num64(startReply?.double_rewards_start?.total_value) || num64(replyDr?.total_value);
    const nextStepCount = num64(replyDr?.step_count) || brew.stepCount || 3;
    const nextShareMult = num64(replyDr?.share_reward_multiplier) || brew.shareRewardMultiplier;
    brew = {
      ...brew,
      inProgress: true,
      totalValue,
      currentAmount: totalValue || brew.currentAmount,
      step: num64(replyDr?.step),
      stepCount: nextStepCount,
      shareRewardMultiplier: nextShareMult,
      canStep: true,
      canClaim: replyDr?.can_claim === true,
    };
    await delay(deps.stepDelayMs);
  }

  const alreadyFinished = brew.canClaim === true || (brew.stepCount > 0 && brew.step >= brew.stepCount);
  const steps = [];
  if (!alreadyFinished) {
    const remainingSteps = Math.max(0, (brew.stepCount || 3) - brew.step);
    let fastStepAllHandled = false;
    // 2026-12-23 官方客户端新增 DOUBLE_REWARDS_STEP_ALL (cmd=131, field 236)：
    // 多步精酿优先尝试单次一键步进，若服务端暂未开启或未返回步骤明细则无缝回退到逐次 stepBrew (cmd=15)
    if (remainingSteps > 1 && deps.preferStepAllCmd === true) {
      try {
        assertConnectionStable(deps, initialWs);
        const allReply = await sendPlumWineOperate(OPERATIONS.stepAllBrew, {}, deps);
        const fastList = list(allReply?.double_rewards_step_all?.steps);
        if (fastList.length > 0) {
          for (const stepRsp of fastList) {
            const stepMult = num64(stepRsp.step_multiplier);
            const factor = formatStepFactor(stepMult, brew.baseMultiplier);
            const boosted = stepMult > (num64(brew.baseMultiplier) || 100) || factor > 1;
            const item = {
              step: num64(stepRsp.step),
              stepMultiplier: stepMult,
              factor,
              stepAmount: num64(stepRsp.step_amount),
              boosted,
              finished: stepRsp.finished === true,
            };
            steps.push(item);
            brew.step = item.step || (brew.step + 1);
            brew.currentAmount = item.stepAmount || brew.currentAmount;
            if (item.finished) {
              brew.canStep = false;
              brew.canClaim = true;
            }
          }
          fastStepAllHandled = brew.canClaim === true || (brew.stepCount > 0 && brew.step >= brew.stepCount);
        }
      } catch {
        // 回退到逐次 stepBrew (cmd=15)
      }
    }
    const maxLoops = fastStepAllHandled ? 0 : Math.min(MAX_BREW_STEP_LOOPS, Math.max(remainingSteps, 10));
    for (let i = 0; i < maxLoops; i += 1) {
      assertConnectionStable(deps, initialWs);
      const stepReply = await sendPlumWineOperate(OPERATIONS.stepBrew, {}, deps);
      const stepRsp = stepReply?.double_rewards_step;
      if (!stepRsp) break;
      const stepMult = num64(stepRsp.step_multiplier);
      const factor = formatStepFactor(stepMult, brew.baseMultiplier);
      const boosted = stepMult > (num64(brew.baseMultiplier) || 100) || factor > 1;
      const item = {
        step: num64(stepRsp.step),
        stepMultiplier: stepMult,
        factor,
        stepAmount: num64(stepRsp.step_amount),
        boosted,
        finished: stepRsp.finished === true,
      };
      steps.push(item);
      brew.step = item.step || (brew.step + 1);
      brew.currentAmount = item.stepAmount || brew.currentAmount;
      if (item.finished) {
        brew.canStep = false;
        brew.canClaim = true;
        break;
      }
      await delay(deps.stepDelayMs);
    }
  }

  const summary = formatStepCritSummary(steps, brew.baseMultiplier);
  return {
    brew,
    started,
    steps,
    critSummary: summary.text,
    boostedCount: summary.boostedCount,
  };
}

function resolveSelectItems(safeInput, inventory) {
  const reqItems = list(safeInput.items);
  if (reqItems.length === 0) {
    if (inventory.materials.length === 0) {
      fail('PLUM_WINE_NO_MATERIAL', '背包内没有可用于酿造的黑布林果实');
    }
    return inventory.materials.map(m => ({ uid: toLong(m.uid), count: toLong(m.count) }));
  }

  const byUid = new Map(inventory.materials.map(m => [m.uid, m]));
  const selected = [];
  const seen = new Set();
  for (const raw of reqItems) {
    const uid = inputPositiveInt(raw?.uid);
    if (!Number.isInteger(uid)) {
      fail('PLUM_WINE_INVALID_INPUT', '所选原料批次 UID 无效');
    }
    if (seen.has(uid)) continue;
    const owned = byUid.get(uid);
    if (!owned) {
      fail('PLUM_WINE_NO_MATERIAL', `未找到可用的原料批次 #${uid}`);
    }
    const count = raw?.count == null ? owned.count : inputPositiveInt(raw.count, owned.count);
    if (!Number.isInteger(count) || count > owned.count) {
      fail('PLUM_WINE_INVALID_INPUT', `原料批次 #${uid} 数量无效（可用 ${owned.count}）`);
    }
    seen.add(uid);
    selected.push({ uid: toLong(uid), count: toLong(count) });
  }
  if (selected.length === 0) {
    fail('PLUM_WINE_NO_MATERIAL', '请至少选择一份黑布林果实用于酿造');
  }
  return selected;
}

function formatClaimSummary(claimRsp, fallbackRewardItemId) {
  const awards = summarizeAwards(claimRsp?.awards);
  const rewardGold = num64(claimRsp?.reward_gold);
  if (awards.length === 0 && rewardGold > 0) {
    const normalized = normalizeItem({ id: fallbackRewardItemId || 1001, count: rewardGold });
    if (normalized) awards.push(normalized);
  }
  const summaryText = awards.length > 0
    ? awards.map(item => `${item.itemName}×${item.count}`).join('、')
    : '已结算本次紫琼酿';
  return { awards, rewardGold, summaryText };
}

function isAlreadyClaimedSeedError(err) {
  const msg = String(err?.message || '');
  return Number(err?.code) === 1009001
    || msg.includes('1009001')
    || msg.includes('已经领取')
    || msg.includes('已领取');
}

async function operatePlumWine(action, input = {}, customDeps = {}) {
  if (!MANUAL_ACTIONS.has(action)) {
    fail('PLUM_WINE_INVALID_INPUT', `不支持的操作: ${action || '(空)'}`);
  }
  const safeInput = input && typeof input === 'object' ? input : {};
  const lease = acquireLease();
  if (!lease) {
    fail('PLUM_WINE_BUSY', '琼酿换万金操作正在进行中，请稍后重试');
  }

  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  const nowSecFn = () => Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);

  try {
    assertConnectionStable(deps, initialWs);
    const root = await fetchListRoot(deps);
    assertConnectionStable(deps, initialWs);
    const nowSec = nowSecFn();
    const timing = timingOf(root, nowSec);
    assertTimingOpen(timing);

    const decoded = await fetchPlumWineGroup(deps);
    assertConnectionStable(deps, initialWs);

    if (action === 'claimSeed') {
      const signin = normalizeDailySignin(decoded.signinNode, decoded.dailySignin, nowSec);
      if (!signin.claimActive) {
        fail('PLUM_WINE_SIGNIN_ENDED', '黑布林种子每日领取时段已结束，当前处于酿酒结算期');
      }
      if (signin.claimedToday) {
        return {
          action,
          ok: true,
          alreadyClaimed: true,
          command: 4,
          rewards: [],
          message: '今日黑布林种子已领取',
        };
      }
      const rewardId = inputPositiveInt(safeInput.rewardId, 999999);
      const targetRewardId = Number.isInteger(rewardId) ? rewardId : signin.rewardId;
      if (!targetRewardId) {
        fail('PLUM_WINE_UNAVAILABLE', '未获取到每日黑布林种子领取档位 ID');
      }
      const reply = await sendPlumWineOperate(
        OPERATIONS.claimSeed,
        { reward_id: toLong(targetRewardId) },
        deps,
      );
      const awards = summarizeAwards(reply?.daily_signin_claim?.awards);
      const summaryText = awards.length > 0
        ? awards.map(r => `${r.itemName}×${r.count}`).join('、')
        : '黑布林种子';
      log('活动', `琼酿换万金领取种子成功: ${summaryText}`, {
        module: 'activity', event: 'plum_wine_claim_seed', action, command: 4, rewardId: targetRewardId,
      });
      return {
        action,
        ok: true,
        command: 4,
        rewardId: targetRewardId,
        rewards: awards,
        message: `成功领取：${summaryText}`,
      };
    }

    const brew = normalizeDoubleRewards(decoded.brewNode, decoded.doubleRewards);

    if (action === 'startBrew') {
      if (brew.inProgress) {
        fail('PLUM_WINE_ALREADY_IN_PROGRESS', '当前已有进行中的酿造，请继续精酿或先售卖结算');
      }
      const inventory = await readMaterialInventory(deps, brew.allowedItemIds);
      const selectItems = resolveSelectItems(safeInput, inventory);
      const reply = await sendPlumWineOperate(OPERATIONS.startBrew, { items: selectItems }, deps);
      const totalValue = num64(reply?.double_rewards_start?.total_value);
      log('活动', `开始酿造紫琼酿，初始总价值 ${totalValue}`, {
        module: 'activity', event: 'plum_wine_start_brew', action, command: 14, itemBatches: selectItems.length, totalValue,
      });
      return {
        action,
        ok: true,
        command: 14,
        totalValue,
        message: `已投入 ${selectItems.length} 批黑布林开始酿造（基础估值 ${totalValue}）`,
      };
    }

    if (action === 'stepBrew') {
      if (!brew.inProgress) {
        fail('PLUM_WINE_NO_RECORD', '当前没有进行中的酿造记录');
      }
      if (!brew.canStep) {
        fail('PLUM_WINE_STEP_FINISHED', '本次酿造已完成全部精酿步骤，可直接售卖结算');
      }
      const reply = await sendPlumWineOperate(OPERATIONS.stepBrew, {}, deps);
      const stepRsp = reply?.double_rewards_step;
      if (!stepRsp) {
        return { action, ok: false, outcome: 'unknown', command: 15, error: '精酿回复缺少步骤明细，请刷新确认' };
      }
      const stepNum = num64(stepRsp.step);
      const stepMult = num64(stepRsp.step_multiplier);
      const stepAmount = num64(stepRsp.step_amount);
      const finished = stepRsp.finished === true;
      const factor = formatStepFactor(stepMult, brew.baseMultiplier);
      const boosted = stepMult > (num64(brew.baseMultiplier) || 100) || factor > 1;
      const boostedCount = boosted ? 1 : 0;
      const critTag = boosted ? `暴击 ×${factor}` : '价格不变';
      log('活动', `紫琼酿精酿第 ${stepNum} 步完成（${critTag}），当前估值 ${stepAmount}`, {
        module: 'activity', event: 'plum_wine_step_brew', action, command: 15, step: stepNum, stepAmount, factor, boosted, finished,
      });
      return {
        action,
        ok: true,
        command: 15,
        step: stepNum,
        stepMultiplier: stepMult,
        factor,
        boosted,
        boostedCount,
        shareMultiplierRatio: brew.shareMultiplierRatio,
        stepAmount,
        finished,
        message: `精酿第 ${stepNum} 步完成（${critTag}），当前估值 ${stepAmount}${finished ? `（已满步，分享可再暴击 ×${brew.shareMultiplierRatio}）` : ''}`,
      };
    }

    if (action === 'stepAllBrew') {
      const {
        brew: nextBrew,
        started,
        steps,
        critSummary,
        boostedCount,
      } = await ensureBrewStartedAndStepAll(brew, safeInput, deps, initialWs);
      const last = steps[steps.length - 1] || null;
      return {
        action,
        ok: true,
        command: 15,
        started,
        steps,
        boostedCount,
        shareMultiplierRatio: nextBrew.shareMultiplierRatio,
        stepAmount: last?.stepAmount || nextBrew.currentAmount,
        message: last
          ? `已完成 ${steps.length} 步精酿（暴击 ${boostedCount} 次${critSummary ? `：${critSummary}` : ''}），当前估值 ${last.stepAmount}，分享可再暴击 ×${nextBrew.shareMultiplierRatio}`
          : `当前已达满步状态，分享可再暴击 ×${nextBrew.shareMultiplierRatio} 或直接卖出`,
      };
    }

    if (action === 'claimReward') {
      if (!brew.inProgress || !brew.canClaim) {
        fail('PLUM_WINE_NOT_CLAIMABLE', '当前没有可售卖结算的紫琼酿');
      }
      const useShare = safeInput.share === true;
      if (useShare) {
        await reportShareForDouble(deps);
      }
      const claimType = useShare ? CLAIM_TYPE_SHARE : CLAIM_TYPE_NORMAL;
      const reply = await sendPlumWineOperate(
        OPERATIONS.claimReward,
        { claim_type: claimType },
        deps,
      );
      const { awards, rewardGold, summaryText } = formatClaimSummary(
        reply?.double_rewards_claim,
        brew.rewardItemId,
      );
      const historicalCritCount = brew.steps.filter(s => s.boosted).length;
      const sellModeLabel = useShare ? `分享再暴击售卖(×${brew.shareMultiplierRatio})` : '直接卖出';
      log('活动', `紫琼酿${sellModeLabel}完成: ${summaryText}`, {
        module: 'activity', event: 'plum_wine_claim_reward', action, command: 16, claimType, rewardGold,
      });
      return {
        action,
        ok: true,
        command: 16,
        claimType,
        shared: useShare,
        boostedCount: historicalCritCount,
        shareMultiplierRatio: brew.shareMultiplierRatio,
        rewardGold,
        rewards: awards,
        message: `${useShare ? '分享再暴击售卖成功' : '直接卖出成功'}：${summaryText}`,
      };
    }

    // action === 'brewAndSell'：一键投入、多步精酿暴击至满步，再分享暴击售卖
    const {
      brew: nextBrew,
      started,
      steps,
      boostedCount,
    } = await ensureBrewStartedAndStepAll(brew, safeInput, deps, initialWs);

    let useShare = safeInput.share !== false;
    let shareFallbackNote = '';
    if (useShare) {
      try {
        await reportShareForDouble(deps);
      } catch (err) {
        if (safeInput.fallbackToNormal === true) {
          useShare = false;
          shareFallbackNote = '（今日分享不可用，已自动改用直接卖出）';
        } else {
          throw err;
        }
      }
    }

    const claimType = useShare ? CLAIM_TYPE_SHARE : CLAIM_TYPE_NORMAL;
    const claimReply = await sendPlumWineOperate(
      OPERATIONS.claimReward,
      { claim_type: claimType },
      deps,
    );
    const { awards, rewardGold, summaryText } = formatClaimSummary(
      claimReply?.double_rewards_claim,
      nextBrew.rewardItemId,
    );
    const totalStepCount = steps.length > 0 ? steps.length : (nextBrew.stepCount || nextBrew.step || 0);
    const totalCritCount = steps.length > 0 ? boostedCount : nextBrew.steps.filter(s => s.boosted).length;
    const sellLabel = useShare ? '分享再暴击售卖' : '直接卖出';
    log('活动', `琼酿换万金一键酿造并${sellLabel}完成: ${summaryText}`, {
      module: 'activity', event: 'plum_wine_brew_and_sell', action, command: 16, claimType, rewardGold, boostedCount: totalCritCount,
    });
    return {
      action,
      ok: true,
      command: 16,
      started,
      steps,
      boostedCount: totalCritCount,
      shareMultiplierRatio: nextBrew.shareMultiplierRatio,
      claimType,
      shared: useShare,
      rewardGold,
      rewards: awards,
      message: `${sellLabel}成功（共精酿 ${totalStepCount} 步/暴击 ${totalCritCount} 次）${shareFallbackNote}：${summaryText}`,
    };
  } finally {
    releaseLease(lease);
  }
}

const dailyClaimSeedState = {
  key: 'plum_wine_claim_seed',
  doneDateKey: '',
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
 * 每日自动领取「琼酿换万金」黑布林种子（默认开启：仅显式设为 false 时跳过）
 */
async function performDailyPlumWineClaimSeed(force = false, customDeps = {}) {
  const deps = { ...defaultDeps(), ...customDeps };
  const autoConfig = typeof deps.getAutomation === 'function' ? deps.getAutomation() : {};
  if (autoConfig?.plum_wine_auto_claim_seed === false) {
    return false;
  }

  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  const today = getDateKey(now);
  if (!force && dailyClaimSeedState.doneDateKey === today) return false;
  if (!force && dailyClaimSeedState.lastCheckAt > 0 && now - dailyClaimSeedState.lastCheckAt < DAILY_CHECK_COOLDOWN_MS) {
    return false;
  }

  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) return false;

  dailyClaimSeedState.lastCheckAt = now;

  try {
    const nowSec = Math.floor(now / 1000);
    const root = await fetchListRoot(deps);
    const timing = timingOf(root, nowSec);
    if (timing.phase !== 'open') {
      dailyClaimSeedState.doneDateKey = today;
      return false;
    }

    const decoded = await fetchPlumWineGroup(deps);
    const signin = normalizeDailySignin(decoded.signinNode, decoded.dailySignin, nowSec);
    if (!signin.claimActive) {
      dailyClaimSeedState.doneDateKey = today;
      return false;
    }
    if (signin.claimedToday) {
      dailyClaimSeedState.doneDateKey = today;
      return false;
    }
    if (!signin.claimable || !signin.rewardId) {
      return false;
    }

    const res = await operatePlumWine('claimSeed', { rewardId: signin.rewardId }, deps);
    if (res && res.ok === true) {
      dailyClaimSeedState.doneDateKey = today;
      dailyClaimSeedState.lastDoneAt = now;
      log('活动', `琼酿换万金每日自动领种子: ${res.message || '执行成功'}`, {
        module: 'activity',
        event: dailyClaimSeedState.key,
        result: 'ok',
      });
      return true;
    }
    return false;
  } catch (err) {
    if (isAlreadyClaimedSeedError(err)) {
      dailyClaimSeedState.doneDateKey = today;
      return false;
    }
    if (err && (err.code === 'PLUM_WINE_ENDED' || err.code === 'PLUM_WINE_SIGNIN_ENDED')) {
      dailyClaimSeedState.doneDateKey = today;
      return false;
    }
    if (
      err
      && err.code === 'PLUM_WINE_UNAVAILABLE'
      && String(err.message || '').includes('未由当前 ActivityService.List 下发')
    ) {
      dailyClaimSeedState.doneDateKey = today;
      return false;
    }
    if (err && err.code === 'PLUM_WINE_BUSY') {
      return false;
    }
    log('活动', `琼酿换万金每日自动领种子失败: ${err?.message || err}`, {
      module: 'activity',
      event: dailyClaimSeedState.key,
      result: 'warn',
    });
    return false;
  }
}

function getPlumWineClaimSeedDailyState() {
  const today = getDateKey(Date.now());
  return {
    key: dailyClaimSeedState.key,
    doneToday: dailyClaimSeedState.doneDateKey === today,
    lastCheckAt: dailyClaimSeedState.lastCheckAt,
    lastDoneAt: dailyClaimSeedState.lastDoneAt,
  };
}

function resetPlumWineDailyStateForTest() {
  dailyClaimSeedState.doneDateKey = '';
  dailyClaimSeedState.lastCheckAt = 0;
  dailyClaimSeedState.lastDoneAt = 0;
}

module.exports = {
  PLUM_WINE_ROOT_ACTIVITY_ID,
  PLUM_WINE_SIGNIN_ACTIVITY_ID,
  PLUM_WINE_BREW_ACTIVITY_ID,
  PLUM_WINE_ACTIVITY_UID,
  PLUM_WINE_SEED_ITEM_ID,
  PLUM_WINE_FRUIT_ITEM_ID,
  PLUM_WINE_REWARD_ITEM_ID,
  PLUM_WINE_SHARE_ID,
  OPERATIONS,
  MANUAL_ACTIONS,
  decodePlumWineGroup,
  normalizeDailySignin,
  normalizeDoubleRewards,
  getPlumWineActivity,
  operatePlumWine,
  performDailyPlumWineClaimSeed,
  getPlumWineClaimSeedDailyState,
  resetPlumWineDailyStateForTest,
};
