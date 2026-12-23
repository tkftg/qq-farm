const assert = require('node:assert/strict');
const test = require('node:test');

const { loadConfigs, getItemById } = require('../src/config/gameConfig');
const { loadProto, types } = require('../src/utils/proto');
const activity = require('../src/services/activity');
const {
  TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
  TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
  SCORE_ITEM_ID,
  DEFAULT_DIAMOND_ITEM_ID,
  decodeTravelBattlePassGroup,
  normalizeGrowthFundBody,
  calcDiamondForLevels,
  getTravelBattlePassActivity,
  operateTravelBattlePass,
  performDailyTravelBattlePassClaim,
  getTravelBattlePassClaimDailyState,
  resetTravelBattlePassDailyStateForTest,
} = require('../src/services/travel-battle-pass-activity');
const { getDefaultAccountConfig } = require('../src/models/store');
const { registerAdminTravelBattlePassRoutes } = require('../src/controllers/admin-travel-battle-pass-routes');
const { selectUnknownOnlineActivities } = require('../src/controllers/admin-activity-update-routes');

function encodeListReply(endTimeOffsetSec = 86400) {
  const nowSec = Math.floor(Date.now() / 1000);
  return types.ActivityListReply.encode(types.ActivityListReply.create({
    groups: [
      {
        activity: {
          id: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
          parent_id: 0,
          type: 1,
          title: '川蜀纪行',
          start_time: nowSec - 3600,
          end_time: nowSec + endTimeOffsetSec,
          visible: true,
          enabled: false,
          status: 0,
        },
      },
    ],
  })).finish();
}

function makeDefaultTiers() {
  return [
    {
      tier_id: 1,
      conditions: [{ type: 'score', current_value: 1500, target_value: 0, reached: true }],
      free_reward: [{ id: 206012, count: 1 }],
      reward: [{ id: 209002, count: 1 }],
      state: 2,
      free_claimed: true,
      paid_claimed: false,
    },
    {
      tier_id: 2,
      conditions: [{ type: 'score', current_value: 1500, target_value: 1000, reached: true }],
      free_reward: [{ id: 1005, count: 200 }],
      reward: [{ id: 1005, count: 300 }],
      state: 2,
      free_claimed: false,
      paid_claimed: false,
    },
    {
      tier_id: 3,
      conditions: [{ type: 'score', current_value: 1500, target_value: 2000, reached: false }],
      free_reward: [{ id: 101620, count: 1 }],
      reward: [{ id: 70110004, count: 5 }],
      state: 1,
      free_claimed: false,
      paid_claimed: false,
    },
    {
      tier_id: 40,
      conditions: [{ type: 'score', current_value: 1500, target_value: 39000, reached: false }],
      free_reward: [{ id: 201013, count: 1 }, { id: 202012, count: 1 }],
      reward: [{ id: 610312, count: 1 }, { id: 1002, count: 688 }],
      state: 1,
      free_claimed: false,
      paid_claimed: false,
    },
  ];
}

function encodeGroupReply(bodyOverrides = {}) {
  const tipsPayload = JSON.stringify({
    uid: 'TravelBattlePassUI',
    tips: { title: '活动说明', txt: ['<b>1. 宠物旅行获取纪行之证</b>', '2. 提升纪行等级领奖'] },
  });
  return types.TravelBattlePassGetGroupReply.encode(types.TravelBattlePassGetGroupReply.create({
    group: {
      head: { activity_id: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID, type: 1, title: '川蜀纪行' },
      children: [
        {
          head: {
            activity_id: TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
            parent_id: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID,
            type: 23,
            title: '川蜀纪行',
            payload: tipsPayload,
          },
          growth_fund: {
            unlocked: false,
            unlock_cost: [{ id: DEFAULT_DIAMOND_ITEM_ID, count: 680 }],
            tiers: makeDefaultTiers(),
            score: 1500,
            level: 2,
            pass_type: 2,
            exp_per_diamond: 10,
            score_item_id: SCORE_ITEM_ID,
            anim_played_tiers: { 1: 1 },
            ...bodyOverrides,
          },
        },
      ],
    },
  })).finish();
}

function makeDeps({ bodyOverrides = {}, bagItems = [], endTimeOffsetSec = 86400, onOperate } = {}) {
  const ws = {};
  const operateCalls = [];
  const deps = {
    getWs: () => ws,
    isConnected: () => true,
    getUserState: () => ({ gid: 10001, name: '测试号', diamond: 360 }),
    getBag: async () => ({ items: bagItems }),
    getBagItems: bag => bag.items || [],
    sendMsgAsync: async (service, method, reqBytes) => {
      assert.equal(service, 'gamepb.activitypb.ActivityService');
      if (method === 'List') {
        return { body: encodeListReply(endTimeOffsetSec) };
      }
      if (method === 'GetGroup') {
        return { body: encodeGroupReply(bodyOverrides) };
      }
      if (method === 'Operate') {
        const req = types.TravelBattlePassOperateRequest.decode(reqBytes);
        const cmd = Number(req.cmd);
        operateCalls.push({ id: Number(req.id), cmd, req });
        if (onOperate) {
          const custom = onOperate(cmd, req);
          if (custom) return custom;
        }
        if (cmd === 75) {
          return {
            body: types.TravelBattlePassOperateReply.encode(types.TravelBattlePassOperateReply.create({
              id: TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
              cmd: 75,
              growth_fund_unlock: {},
            })).finish(),
          };
        }
        if (cmd === 76) {
          const tierId = Number(req.growth_fund_claim?.tier_id) || 0;
          return {
            body: types.TravelBattlePassOperateReply.encode(types.TravelBattlePassOperateReply.create({
              id: TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
              cmd: 76,
              growth_fund_claim: {
                claimed_tier_ids: tierId > 0 ? [tierId] : [2],
                awards: [{ id: 1005, count: 200 }],
              },
            })).finish(),
          };
        }
        if (cmd === 100) {
          const diamond = Number(req.growth_fund_buy_exp?.diamond_count) || 0;
          return {
            body: types.TravelBattlePassOperateReply.encode(types.TravelBattlePassOperateReply.create({
              id: TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID,
              cmd: 100,
              growth_fund_buy_exp: {
                added_score: diamond * 10,
                score: 1500 + diamond * 10,
                level: 3,
              },
            })).finish(),
          };
        }
      }
      throw new Error(`unhandled ${method}`);
    },
  };
  return { deps, operateCalls };
}

test('川蜀纪行静态物品名、Proto 编解码与活动登记正确', async () => {
  loadConfigs();
  await loadProto();

  assert.equal(getItemById(610312)?.name, '熊有成竹');
  assert.equal(getItemById(1009)?.name, '纪行之证');
  assert.equal(getItemById(209002)?.name, '川蜀远山');

  assert.ok(types.TravelBattlePassGetGroupReply);
  assert.ok(types.TravelBattlePassOperateRequest);
  assert.ok(types.TravelBattlePassOperateReply);

  const decoded = decodeTravelBattlePassGroup(encodeGroupReply());
  assert.ok(decoded);
  assert.equal(Number(decoded.body.level), 2);
  assert.equal(Number(decoded.body.score), 1500);
  assert.equal(decoded.body.tiers.length, 4);

  const knownIds = Object.entries(activity)
    .filter(([k, v]) => k.endsWith('_ACTIVITY_ID') && Number.isFinite(Number(v)))
    .map(([, v]) => Number(v));
  const unknown = selectUnknownOnlineActivities([
    { id: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID },
    { id: TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID },
  ], knownIds);
  assert.deepEqual(unknown, []);
});

test('川蜀纪行快照解析、公式计算与异常边界处理', async () => {
  loadConfigs();
  await loadProto();

  const { deps } = makeDeps({
    bagItems: [
      { id: SCORE_ITEM_ID, count: 1500 },
      { id: DEFAULT_DIAMOND_ITEM_ID, count: 1000 },
    ],
  });

  const snap = await getTravelBattlePassActivity(deps);
  assert.equal(snap.activityId, TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID);
  assert.equal(snap.mainActivityId, TRAVEL_BATTLE_PASS_MAIN_ACTIVITY_ID);
  assert.equal(snap.fund.level, 2);
  assert.equal(snap.fund.score, 1500);
  assert.equal(snap.fund.currentInTier, 500);
  assert.equal(snap.fund.needInTier, 1000);
  assert.equal(snap.fund.claimableTierCount, 1);
  assert.equal(snap.fund.hasClaimable, true);
  assert.equal(snap.inventory.diamondCount, 360);
  assert.equal(snap.fund.tiers[3].paidRewards[0].itemName, '熊有成竹');

  // 官方公式校验：升至 Lv.3 (target=2000, score=1500, diff=500, 10 exp/钻) -> 50 钻
  assert.equal(calcDiamondForLevels(snap.fund, 1), 50);

  // 已结束拦截
  const { deps: endedDeps } = makeDeps({ endTimeOffsetSec: -60 });
  await assert.rejects(
    getTravelBattlePassActivity(endedDeps),
    err => err.business === true && err.code === 'TRAVEL_BATTLE_PASS_ENDED',
  );

  // 未下发拦截
  const emptyListDeps = {
    isConnected: () => true,
    sendMsgAsync: async (_svc, method) => {
      if (method === 'List') {
        return { body: types.ActivityListReply.encode(types.ActivityListReply.create({ groups: [] })).finish() };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  await assert.rejects(
    getTravelBattlePassActivity(emptyListDeps),
    err => err.business === true && err.code === 'TRAVEL_BATTLE_PASS_UNAVAILABLE' && err.message.includes('未由当前 ActivityService.List 下发'),
  );
});

test('川蜀纪行操作安全校验（免费领奖与钻石二次确认）', async () => {
  loadConfigs();
  await loadProto();

  // 1) 一键领取 & 单档领取
  const { deps, operateCalls } = makeDeps({
    bagItems: [{ id: DEFAULT_DIAMOND_ITEM_ID, count: 1000 }],
  });
  const claimAllRes = await operateTravelBattlePass('claimAll', {}, deps);
  assert.equal(claimAllRes.ok, true);
  assert.equal(claimAllRes.command, 76);
  assert.equal(operateCalls[0].req.growth_fund_claim, null);

  const claimTierRes = await operateTravelBattlePass('claimTier', { tierId: 2 }, deps);
  assert.equal(claimTierRes.ok, true);
  assert.equal(Number(operateCalls[1].req.growth_fund_claim?.tier_id), 2);

  // 2) 未传 confirmDiamond 时解锁与买经验必须拦截
  await assert.rejects(
    operateTravelBattlePass('unlock', {}, deps),
    err => err.business === true && err.code === 'DIAMOND_CONFIRM_REQUIRED',
  );
  await assert.rejects(
    operateTravelBattlePass('buyExp', { levelCount: 1 }, deps),
    err => err.business === true && err.code === 'DIAMOND_CONFIRM_REQUIRED',
  );

  // 3) 预期钻石价格不一致拦截
  await assert.rejects(
    operateTravelBattlePass('buyExp', { levelCount: 1, expectedDiamond: 30, confirmDiamond: true }, deps),
    err => err.business === true && err.code === 'TRAVEL_BATTLE_PASS_PRICE_CHANGED',
  );

  // 背包中的 1000 不能覆盖官方余额 360，未知余额也不能发起扣费。
  await assert.rejects(
    operateTravelBattlePass('unlock', { confirmDiamond: true }, deps),
    err => err.code === 'TRAVEL_BATTLE_PASS_INSUFFICIENT_CURRENCY',
  );
  const state = deps.getUserState();
  deps.getUserState = () => ({ ...state, diamond: null });
  await assert.rejects(
    operateTravelBattlePass('buyExp', { levelCount: 1, confirmDiamond: true }, deps),
    err => err.code === 'TRAVEL_BATTLE_PASS_BALANCE_UNKNOWN',
  );
  assert.equal(operateCalls.length, 2);

  // 4) 官方余额足够且已确认，背包无钻石条目也允许购买。
  deps.getUserState = () => ({ ...state, diamond: 1000 });
  deps.getBag = async () => ({ items: [] });
  const unlockRes = await operateTravelBattlePass('unlock', { confirmDiamond: true }, deps);
  assert.equal(unlockRes.ok, true);
  assert.equal(unlockRes.command, 75);

  const buyRes = await operateTravelBattlePass('buyExp', { levelCount: 1, expectedDiamond: 50, confirmDiamond: true }, deps);
  assert.equal(buyRes.ok, true);
  assert.equal(buyRes.command, 100);
  assert.equal(buyRes.diamondCount, 50);
  assert.equal(Number(operateCalls[3].req.growth_fund_buy_exp?.diamond_count), 50);
});

test('川蜀纪行自动领奖开关默认值、只领奖且绝不消耗钻石', async () => {
  loadConfigs();
  await loadProto();
  resetTravelBattlePassDailyStateForTest();

  const defaultAuto = getDefaultAccountConfig().automation;
  assert.equal(defaultAuto.travel_battle_pass_auto_claim, false);

  const nowMs = Date.now();
  let autoEnabled = false;
  const { deps, operateCalls } = makeDeps();
  const autoDeps = {
    ...deps,
    now: () => nowMs,
    getAutomation: () => ({ travel_battle_pass_auto_claim: autoEnabled }),
  };

  // 关闭不执行
  assert.equal(await performDailyTravelBattlePassClaim(false, autoDeps), false);
  assert.equal(operateCalls.length, 0);

  // 开启后仅发 cmd=76 一键领取
  autoEnabled = true;
  assert.equal(await performDailyTravelBattlePassClaim(false, autoDeps), true);
  assert.equal(operateCalls.length, 1);
  assert.equal(operateCalls[0].cmd, 76);
  assert.ok(!operateCalls.some(c => c.cmd === 75 || c.cmd === 100));
  assert.ok(getTravelBattlePassClaimDailyState().lastDoneAt > 0);
});

test('川蜀纪行 HTTP 路由鉴权、缓存失效与业务错误码透传', async () => {
  const routes = {};
  const app = {
    get: (path, handler) => { routes[`GET ${path}`] = handler; },
    post: (path, handler) => { routes[`POST ${path}`] = handler; },
  };
  let clearedAccount = '';
  const provider = {
    getStatus: () => ({ connection: { connected: true } }),
    isAccountRunning: async () => true,
    getTravelBattlePassActivity: async () => ({ activityId: TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID, title: '川蜀纪行' }),
    operateTravelBattlePass: async (_accId, action, input) => {
      if (action === 'unlock' && input.confirmDiamond !== true) {
        const err = new Error('需要二次确认');
        err.business = true;
        err.code = 'DIAMOND_CONFIRM_REQUIRED';
        throw err;
      }
      return { ok: true, action };
    },
  };
  registerAdminTravelBattlePassRoutes({
    app,
    provider,
    getAccountIdFromRequest: req => req.headers['x-account-id'] || '',
    canAccessAccount: (_req, accId) => accId === 'acc-1',
    sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    activityReader: {
      read: async (_key, loader) => ({ value: await loader(), upstreamCached: false }),
      clear: (accId) => { clearedAccount = accId; },
    },
  });

  function makeRes() {
    return {
      statusCode: 200,
      payload: null,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.payload = data; return this; },
    };
  }

  // GET 成功
  const resGet = makeRes();
  await routes['GET /api/activity/travel-battle-pass']({ headers: { 'x-account-id': 'acc-1' } }, resGet);
  assert.equal(resGet.payload.ok, true);
  assert.equal(resGet.payload.activity.activityId, TRAVEL_BATTLE_PASS_ROOT_ACTIVITY_ID);

  // POST 非法操作拒绝
  const resBadAction = makeRes();
  await routes['POST /api/activity/travel-battle-pass/operate']({
    headers: { 'x-account-id': 'acc-1' },
    body: { action: 'unknownAction' },
  }, resBadAction);
  assert.equal(resBadAction.statusCode, 400);

  // POST 业务错误码透传
  const resBizErr = makeRes();
  await routes['POST /api/activity/travel-battle-pass/operate']({
    headers: { 'x-account-id': 'acc-1' },
    body: { action: 'unlock', input: {} },
  }, resBizErr);
  assert.equal(resBizErr.statusCode, 400);
  assert.equal(resBizErr.payload.code, 'DIAMOND_CONFIRM_REQUIRED');

  // POST 成功清除缓存
  const resOk = makeRes();
  await routes['POST /api/activity/travel-battle-pass/operate']({
    headers: { 'x-account-id': 'acc-1' },
    body: { action: 'claimAll', input: {} },
  }, resOk);
  assert.equal(resOk.payload.ok, true);
  assert.equal(clearedAccount, 'acc-1');
});

test('normalizeGrowthFundBody 在无条件列表时根据 state 判断达成', () => {
  const fund = normalizeGrowthFundBody({
    unlocked: true,
    score: 1000,
    level: 1,
    tiers: [
      { tier_id: 1, state: 2, free_reward: [{ id: 1005, count: 10 }], reward: [{ id: 1002, count: 20 }] },
    ],
  });
  assert.equal(fund.tiers[0].isReached, true);
  assert.equal(fund.tiers[0].canClaimFree, true);
  assert.equal(fund.tiers[0].canClaimPaid, true);
});
