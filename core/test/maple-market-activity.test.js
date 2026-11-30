const assert = require('node:assert/strict');
const test = require('node:test');

const { loadConfigs, getItemById, getPlantById, getPlantBySeedId, getPlantByFruitId } = require('../src/config/gameConfig');
const { loadProto, types } = require('../src/utils/proto');
const {
  MAPLE_MARKET_ROOT_ACTIVITY_ID,
  MAPLE_MARKET_MAIN_ACTIVITY_ID,
  CROP_ITEM_ID,
  SEED_ITEM_ID,
  COIN_ITEM_ID,
  decodeMapleMarketGroup,
  getMapleMarketActivity,
  queryMapleMarketActivity,
  operateMapleMarket,
  performDailyMapleMarketClaimSeed,
  getMapleMarketClaimSeedDailyState,
  performDailyMapleMarketShareBoost,
  getMapleMarketShareBoostDailyState,
  resetMapleMarketDailyStateForTest,
} = require('../src/services/maple-market-activity');
const { getDefaultAccountConfig } = require('../src/models/store');
const { registerAdminMapleMarketActivityRoutes } = require('../src/controllers/admin-maple-market-activity-routes');

function encodeListReply(endTimeOffsetSec = 86400) {
  const nowSec = Math.floor(Date.now() / 1000);
  return types.ActivityListReply.encode(types.ActivityListReply.create({
    groups: [
      {
        activity: {
          id: MAPLE_MARKET_ROOT_ACTIVITY_ID,
          parent_id: 0,
          type: 1,
          title: '以薯换福',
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

function encodeGroupReply(bodyOverrides = {}) {
  const tipsPayload = JSON.stringify({
    uid: 'YiShuHuanFuMainUI',
    tips: { title: '活动说明', txt: ['<b>1. 每日领取红薯种子</b>', '2. 售卖蜜薯得福气币'] },
  });
  return types.MapleMarketGetGroupReply.encode(types.MapleMarketGetGroupReply.create({
    group: {
      head: { activity_id: MAPLE_MARKET_ROOT_ACTIVITY_ID, type: 1, title: '以薯换福' },
      children: [
        {
          head: {
            activity_id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
            parent_id: MAPLE_MARKET_ROOT_ACTIVITY_ID,
            type: 26,
            title: '以薯换福',
            payload: tipsPayload,
          },
          maple_market: {
            daily_state: { seed_claimed: false, shared_today: false },
            share_boost: { bonus_price: 25, boosted: false },
            coin_balance: 12000,
            red_dot: { has_pending_reward: true },
            base_price: 150,
            bonus_price: 20,
            yesterday_settled_coin: 3200,
            pending_commission_coin: 600,
            pending_commission_gold: 0,
            pending_reward_count: 1,
            ...bodyOverrides,
          },
        },
      ],
    },
  })).finish();
}

function encodeShopReply({ coinBalance = 12000, goodsOverrides = [] } = {}) {
  const goods = goodsOverrides.length ? goodsOverrides : [
    { goods_id: 1, price: 1000000, restriction_type: 2, restriction_times: 1, daily_bought: 0, total_bought: 0, can_exchange: true },
    { goods_id: 10, price: 7000, restriction_type: 2, restriction_times: 50, daily_bought: 0, total_bought: 2, can_exchange: true },
  ];
  return types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
    id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
    cmd: 97,
    get_shop: { goods, coin_balance: coinBalance },
  })).finish();
}

function encodeStallReply({ gid = 10001, basePrice = 185, bonusPrice = 40, remainQuota = 200, isSelf = true } = {}) {
  return types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
    id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
    cmd: 92,
    get_stall: {
      stall: {
        base_price: basePrice,
        bonus_price: bonusPrice,
        remain_quota: remainQuota,
        owner: { gid, name: isSelf ? '我的农场' : `好友_${gid}`, level: 42 },
      },
      is_self: isSelf,
    },
  })).finish();
}

function makeDeps({ bodyOverrides = {}, bagItems = [], shopOpts = {}, stallHandler, onOperate } = {}) {
  const ws = {};
  const operateCalls = [];
  const deps = {
    getWs: () => ws,
    isConnected: () => true,
    getUserState: () => ({ gid: 10001, name: '测试号' }),
    getBag: async () => ({ items: bagItems }),
    getBagItems: bag => bag.items || [],
    sendMsgAsync: async (service, method, reqBytes) => {
      if (service !== 'gamepb.activitypb.ActivityService') throw new Error(`unexpected service ${service}`);
      if (method === 'List') return { body: encodeListReply() };
      if (method === 'GetGroup') return { body: encodeGroupReply(bodyOverrides) };
      if (method === 'Operate') {
        const req = types.MapleMarketOperateRequest.decode(reqBytes);
        const cmd = Number(req.cmd);
        operateCalls.push({ cmd, req, rawBytes: Buffer.from(reqBytes) });
        if (onOperate) {
          const custom = await onOperate(cmd, req, reqBytes);
          if (custom) return custom;
        }
        if (cmd === 97) return { body: encodeShopReply(shopOpts) };
        if (cmd === 92) {
          const gid = Number(req.get_stall?.target_gid) || 10001;
          return {
            body: encodeStallReply(
              stallHandler ? stallHandler(gid) : { gid, isSelf: gid === 10001 },
            ),
          };
        }
        if (cmd === 95) {
          return {
            body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
              id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
              cmd: 95,
              get_records: {
                records: [
                  {
                    seller_gid: 20002,
                    sell_time: 1795672000,
                    sell_count: 15,
                    earned_coin: 3000,
                    commission_coin: 60,
                    seller_name: '小红',
                    unit_price: 200,
                  },
                ],
              },
            })).finish(),
          };
        }
        if (cmd === 91) {
          return {
            body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
              id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
              cmd: 91,
              claim_seed: { reward: { id: SEED_ITEM_ID, count: 28 } },
            })).finish(),
          };
        }
        if (cmd === 93) {
          const cnt = Number(req.sell?.sell_count) || 0;
          return {
            body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
              id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
              cmd: 93,
              sell: {
                sold_count: cnt,
                unit_price: 170,
                earned_coin: cnt * 170,
                remain_quota: 50,
                coin_balance: 12000 + cnt * 170,
                owner_commission: 0,
              },
            })).finish(),
          };
        }
        if (cmd === 96) {
          return {
            body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
              id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
              cmd: 96,
              exchange: {
                cost_coin: 7000,
                rewards: [{ id: 80001, count: 1 }],
                coin_balance: 5000,
                daily_bought: 1,
                total_bought: 3,
              },
            })).finish(),
          };
        }
        if (cmd === 99) {
          return {
            body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
              id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
              cmd: 99,
              claim_reward: {
                claimed_coin: 600,
                claimed_gold: 0,
                coin_balance: 12600,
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

test('静态配置与活动植物/道具映射完整', async () => {
  loadConfigs();
  await loadProto();

  assert.equal(getItemById(20307)?.name, '红薯种子');
  assert.equal(getItemById(1032)?.name, '蜜薯');
  assert.equal(getItemById(1033)?.name, '福气币');
  assert.equal(getItemById(40307)?.name, '红薯');
  assert.equal(getItemById(1040307)?.name, '黄金·红薯');
  assert.equal(getItemById(101627)?.name, '福气金豆礼包');
  assert.equal(getItemById(204013)?.name, '七彩花弦');

  assert.equal(getPlantById(1020307)?.name, '红薯');
  assert.equal(getPlantBySeedId(20307)?.id, 1020307);
  assert.equal(getPlantByFruitId(40307)?.id, 1020307);

  assert.ok(types.MapleMarketGetGroupReply);
  assert.ok(types.MapleMarketOperateRequest);
  assert.ok(types.MapleMarketOperateReply);

  const decoded = decodeMapleMarketGroup(encodeGroupReply());
  assert.equal(Number(decoded.body.base_price), 150);
  assert.equal(Number(decoded.body.coin_balance), 12000);
});

test('以薯换福读快照与显式查询（铺子/商店/记录）正常返回', async () => {
  loadConfigs();
  await loadProto();

  const { deps } = makeDeps({
    bagItems: [
      { id: SEED_ITEM_ID, count: 28 },
      { id: CROP_ITEM_ID, count: 35 },
      { id: COIN_ITEM_ID, count: 12000 },
    ],
  });

  const snap = await getMapleMarketActivity(deps);
  assert.equal(snap.activityId, MAPLE_MARKET_ROOT_ACTIVITY_ID);
  assert.equal(snap.inventory.seedCount, 28);
  assert.equal(snap.inventory.sweetPotatoCount, 35);
  assert.equal(snap.inventory.coinBalance, 12000);
  assert.equal(snap.market.finalPrice, 170);
  assert.equal(snap.market.basePriceTier.tierName, '高价');
  assert.equal(snap.exchangeShop.synced, true);
  assert.equal(snap.exchangeShop.items.length, 10);
  const fert = snap.exchangeShop.items.find(i => i.goodsId === 10);
  assert.equal(fert.remainingLimit, 48);
  assert.equal(fert.maxExchangeCount, 1);

  const friendStall = await queryMapleMarketActivity('stall', { targetGid: '20002' }, {
    ...deps,
    stallHandler: undefined,
  });
  assert.equal(friendStall.data.isSelf, false);
  assert.equal(friendStall.data.owner.gid, '20002');

  const records = await queryMapleMarketActivity('records', {}, deps);
  assert.equal(records.data.records.length, 1);
  assert.equal(records.data.records[0].commissionCoin, 60);
});

test('以薯换福写前业务校验拒绝与成功路径（领种/卖出/兑换/领奖）', async () => {
  loadConfigs();
  await loadProto();

  // 1) 重复领种拦截
  const { deps: claimedDeps } = makeDeps({ bodyOverrides: { daily_state: { seed_claimed: true } } });
  await assert.rejects(
    operateMapleMarket('claimSeed', {}, claimedDeps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_SEED_CLAIMED',
  );

  // 2) 领种成功
  const { deps: okDeps, operateCalls } = makeDeps({
    bagItems: [
      { id: CROP_ITEM_ID, count: 12 },
      { id: COIN_ITEM_ID, count: 12000 },
    ],
  });
  const seedRes = await operateMapleMarket('claimSeed', {}, okDeps);
  assert.equal(seedRes.ok, true);
  assert.equal(seedRes.rewards[0].count, 28);

  // 3) 卖出超库存 & 超好友铺子额度拦截，以及卖出成功
  await assert.rejects(
    operateMapleMarket('sell', { count: 99 }, okDeps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_NO_POTATO',
  );
  const { deps: quotaDeps } = makeDeps({
    bagItems: [{ id: CROP_ITEM_ID, count: 50 }],
    stallHandler: gid => ({ gid, remainQuota: 5, isSelf: false }),
  });
  await assert.rejects(
    operateMapleMarket('sell', { targetGid: '20002', count: 10 }, quotaDeps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_QUOTA_LIMIT',
  );
  const sellRes = await operateMapleMarket('sell', { count: 10 }, okDeps);
  assert.equal(sellRes.ok, true);
  assert.equal(sellRes.sellResult.earnedCoin, 1700);

  // 4) 商店兑换余额不足/超限购拦截 + 兑换成功
  await assert.rejects(
    operateMapleMarket('exchange', { goodsId: 10, count: 2 }, okDeps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_NO_COIN',
  );
  await assert.rejects(
    operateMapleMarket('exchange', { goodsId: 1, count: 2 }, okDeps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_EXCHANGE_LIMIT',
  );
  const exRes = await operateMapleMarket('exchange', { goodsId: 10, count: 1 }, okDeps);
  assert.equal(exRes.ok, true);
  assert.equal(exRes.costCoin, 7000);

  // 5) 领奖：无待领拦截 + 有待领成功且不发送 field 199 子消息
  const { deps: noRewardDeps } = makeDeps({
    bodyOverrides: { pending_reward_count: 0, pending_commission_coin: 0, pending_commission_gold: 0 },
  });
  await assert.rejects(
    operateMapleMarket('claimReward', {}, noRewardDeps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_NO_REWARD',
  );
  const claimRes = await operateMapleMarket('claimReward', {}, okDeps);
  assert.equal(claimRes.ok, true);
  assert.equal(claimRes.claimedCoin, 600);
  const cmd99Call = operateCalls.find(c => c.cmd === 99);
  assert.ok(cmd99Call, 'should invoke cmd=99');
  assert.equal(cmd99Call.req.claim_reward, null, 'cmd=99 should match client wire format without field 199');
});

test('admin-maple-market-activity-routes 路由鉴权、白名单、缓存与 400 业务错误映射', async () => {
  const routes = new Map();
  const fakeApp = {
    get: (p, h) => routes.set(`GET ${p}`, h),
    post: (p, h) => routes.set(`POST ${p}`, h),
  };
  let readCalls = 0;
  let cleared = '';
  const fakeProvider = {
    getStatus: () => ({ connection: { connected: true } }),
    isAccountRunning: async () => true,
    getMapleMarketActivity: async () => {
      readCalls += 1;
      return { activityId: MAPLE_MARKET_ROOT_ACTIVITY_ID };
    },
    queryMapleMarketActivity: async (_id, kind) => ({ kind, data: {} }),
    operateMapleMarket: async (_id, action) => {
      if (action === 'claimSeed') {
        const err = new Error('今日已领');
        err.business = true;
        err.code = 'SEASON_WISH_MAPLE_MARKET_SEED_CLAIMED';
        throw err;
      }
      return { ok: true, action };
    },
  };
  const fakeCache = {
    data: new Map(),
    async read(k, loader) {
      if (this.data.has(k)) return { value: this.data.get(k), upstreamCached: true };
      const v = await loader(k);
      this.data.set(k, v);
      return { value: v, upstreamCached: false };
    },
    clear(k) {
      cleared = k;
      this.data.clear();
    },
  };

  registerAdminMapleMarketActivityRoutes({
    app: fakeApp,
    provider: fakeProvider,
    getAccountIdFromRequest: req => req.headers['x-account-id'] || '',
    canAccessAccount: () => true,
    sendProviderError: (res, err) => res.status(502).json({ ok: false, error: err.message }),
    activityReader: fakeCache,
  });

  const mockRes = () => {
    const out = { statusCode: 200, body: null };
    return {
      out,
      status(code) { out.statusCode = code; return this; },
      json(payload) { out.body = payload; return this; },
    };
  };

  // GET 命中缓存
  const r1 = mockRes();
  await routes.get('GET /api/activity/maple-market')({ headers: { 'x-account-id': 'acc1' } }, r1);
  assert.equal(r1.out.body.ok, true);
  assert.equal(readCalls, 1);

  const r2 = mockRes();
  await routes.get('GET /api/activity/maple-market')({ headers: { 'x-account-id': 'acc1' } }, r2);
  assert.equal(r2.out.body.upstreamCached, true);
  assert.equal(readCalls, 1);

  // POST query 非法 kind 返回 400
  const rBad = mockRes();
  await routes.get('POST /api/activity/maple-market/query')({ headers: { 'x-account-id': 'acc1' }, body: { kind: 'hack' } }, rBad);
  assert.equal(rBad.out.statusCode, 400);

  // POST operate 业务拒绝返回 400 + code 且不清空缓存
  const rBiz = mockRes();
  await routes.get('POST /api/activity/maple-market/operate')({ headers: { 'x-account-id': 'acc1' }, body: { action: 'claimSeed' } }, rBiz);
  assert.equal(rBiz.out.statusCode, 400);
  assert.equal(rBiz.out.body.code, 'SEASON_WISH_MAPLE_MARKET_SEED_CLAIMED');
  assert.equal(cleared, '');

  // POST operate 成功触发缓存清理
  const rOk = mockRes();
  await routes.get('POST /api/activity/maple-market/operate')({ headers: { 'x-account-id': 'acc1' }, body: { action: 'sell', input: { count: 1 } } }, rOk);
  assert.equal(rOk.out.body.ok, true);
  assert.equal(cleared, 'acc1');

  // POST operate shareBoost 放行并清理缓存
  cleared = '';
  const rShare = mockRes();
  await routes.get('POST /api/activity/maple-market/operate')({ headers: { 'x-account-id': 'acc1' }, body: { action: 'shareBoost', input: {} } }, rShare);
  assert.equal(rShare.out.statusCode, 200);
  assert.equal(rShare.out.body.ok, true);
  assert.equal(rShare.out.body.action, 'shareBoost');
  assert.equal(cleared, 'acc1');
});

test('cmd=98 shareBoost Proto 编解码与服务端读写/重复拦截校验', async () => {
  loadConfigs();
  loadProto();

  const reqBytes = types.MapleMarketOperateRequest.encode(types.MapleMarketOperateRequest.create({
    id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
    cmd: 98,
    share_boost: {},
  })).finish();
  const decodedReq = types.MapleMarketOperateRequest.decode(reqBytes);
  assert.equal(Number(decodedReq.cmd), 98);
  assert.ok(decodedReq.share_boost, 'cmd=98 request should carry share_boost field 198');

  // 正常分享暴击并附带额外种子奖励
  const { deps, operateCalls } = makeDeps({
    onOperate: (cmd) => {
      if (cmd === 98) {
        return {
          body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
            id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
            cmd: 98,
            share_boost: {
              reward: { id: SEED_ITEM_ID, count: 4 },
              bonus_price: 100,
              final_price: 250,
              share_info: { gid: 10001, title: '分享暴击', desc: '高价收薯', type: 1, payload: Buffer.from('ok') },
              extra_num: 4,
              is_crit: true,
            },
          })).finish(),
        };
      }
      return null;
    },
  });

  const shareRes = await operateMapleMarket('shareBoost', {}, deps);
  assert.equal(shareRes.ok, true);
  assert.equal(shareRes.command, 98);
  assert.equal(shareRes.bonusPrice, 100);
  assert.equal(shareRes.finalPrice, 250);
  assert.equal(shareRes.isCrit, true);
  assert.deepEqual(shareRes.rewards, [{ itemId: SEED_ITEM_ID, itemName: '红薯种子', count: 4 }]);
  assert.equal(operateCalls.length, 1);
  assert.equal(operateCalls[0].cmd, 98);

  // 已分享拦截（daily_state.shared_today = true）
  const alreadyShared = makeDeps({
    bodyOverrides: { daily_state: { seed_claimed: false, shared_today: true } },
  });
  await assert.rejects(
    () => operateMapleMarket('shareBoost', {}, alreadyShared.deps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_ALREADY_SHARED',
  );
  assert.equal(alreadyShared.operateCalls.length, 0);

  // 已分享拦截（share_boost.boosted = true）
  const alreadyBoosted = makeDeps({
    bodyOverrides: { share_boost: { bonus_price: 80, boosted: true } },
  });
  await assert.rejects(
    () => operateMapleMarket('shareBoost', {}, alreadyBoosted.deps),
    err => err.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_ALREADY_SHARED',
  );
  assert.equal(alreadyBoosted.operateCalls.length, 0);
});

test('以薯换福每日自动领种子/分享暴击开关默认值与调度生命周期', async () => {
  loadConfigs();
  loadProto();
  resetMapleMarketDailyStateForTest();

  // store.js 默认两个新开关均为 false
  const defaultAuto = getDefaultAccountConfig().automation;
  assert.equal(defaultAuto.maple_market_auto_claim_seed, false);
  assert.equal(defaultAuto.maple_market_auto_share_boost, false);

  // 1) 开关关闭时不触发任何请求且不标记今日完成；随后打开开关可立即补跑一次，之后同日不再重复
  const nowMs = Date.now();
  let autoEnabled = false;
  const calls1 = [];
  const { deps: rawDeps1 } = makeDeps({
    onOperate: (cmd) => {
      calls1.push(cmd);
      if (cmd === 91) {
        return {
          body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
            id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
            cmd: 91,
            claim_seed: { reward: { id: SEED_ITEM_ID, count: 28 } },
          })).finish(),
        };
      }
      if (cmd === 98) {
        return {
          body: types.MapleMarketOperateReply.encode(types.MapleMarketOperateReply.create({
            id: MAPLE_MARKET_MAIN_ACTIVITY_ID,
            cmd: 98,
            share_boost: { bonus_price: 90, final_price: 240, is_crit: true },
          })).finish(),
        };
      }
      return null;
    },
  });
  const deps1 = {
    ...rawDeps1,
    now: () => nowMs,
    getAutomation: () => ({
      maple_market_auto_claim_seed: autoEnabled,
      maple_market_auto_share_boost: autoEnabled,
    }),
  };

  assert.equal(await performDailyMapleMarketClaimSeed(false, deps1), false);
  assert.equal(await performDailyMapleMarketShareBoost(false, deps1), false);
  assert.deepEqual(calls1, []);
  assert.equal(getMapleMarketClaimSeedDailyState().doneToday, false);
  assert.equal(getMapleMarketShareBoostDailyState().doneToday, false);

  // 打开开关后立即自动执行
  autoEnabled = true;
  assert.equal(await performDailyMapleMarketClaimSeed(false, deps1), true);
  assert.equal(await performDailyMapleMarketShareBoost(false, deps1), true);
  assert.deepEqual(calls1, [91, 98]);
  assert.equal(getMapleMarketClaimSeedDailyState().doneToday, true);
  assert.equal(getMapleMarketShareBoostDailyState().doneToday, true);

  // 当天重复调用去重
  assert.equal(await performDailyMapleMarketClaimSeed(false, deps1), false);
  assert.equal(await performDailyMapleMarketShareBoost(false, deps1), false);
  assert.deepEqual(calls1, [91, 98]);

  // 2) 服务端已领/已分享时跳过实际 Operate 并标记今日已完成
  resetMapleMarketDailyStateForTest();
  const { deps: rawDepsDone, operateCalls: doneCalls } = makeDeps({
    bodyOverrides: {
      daily_state: { seed_claimed: true, shared_today: true },
    },
  });
  const depsDone = {
    ...rawDepsDone,
    now: () => nowMs,
    getAutomation: () => ({
      maple_market_auto_claim_seed: true,
      maple_market_auto_share_boost: true,
    }),
  };
  assert.equal(await performDailyMapleMarketClaimSeed(false, depsDone), false);
  assert.equal(await performDailyMapleMarketShareBoost(false, depsDone), false);
  assert.equal(doneCalls.length, 0);
  assert.equal(getMapleMarketClaimSeedDailyState().doneToday, true);
  assert.equal(getMapleMarketShareBoostDailyState().doneToday, true);

  // 3) 活动未由 List 下发时安全退出并标记今日完成，避免反复探测
  resetMapleMarketDailyStateForTest();
  const emptyListDeps = {
    isConnected: () => true,
    now: () => nowMs,
    getAutomation: () => ({ maple_market_auto_claim_seed: true }),
    sendMsgAsync: async (_svc, method) => {
      if (method === 'List') {
        return { body: types.ActivityListReply.encode(types.ActivityListReply.create({ groups: [] })).finish() };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  assert.equal(await performDailyMapleMarketClaimSeed(false, emptyListDeps), false);
  assert.equal(getMapleMarketClaimSeedDailyState().doneToday, true);
});
