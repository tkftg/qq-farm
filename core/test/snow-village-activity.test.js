const test = require('node:test');
const assert = require('node:assert/strict');

const { loadProto, types } = require('../src/utils/proto');
const gameConfig = require('../src/config/gameConfig');
const snow = require('../src/services/snow-village-activity');
const plumWine = require('../src/services/plum-wine-activity');

test('2026-12-23 基础配置同步完整：280级经验表、347+植物、雪乡新道具与19种变异效果', () => {
  const expTable = gameConfig.getLevelExpTable();
  assert.ok(Array.isArray(expTable), 'RoleLevel 应加载为数组');
  assert.ok(expTable[280] > 900000000, 'RoleLevel 应包含 280 级经验');

  const plants = gameConfig.getAllPlants();
  assert.ok(plants.length >= 340, `Plant 数量应 >= 340，实际 ${plants.length}`);

  for (const [id, expectedName] of [
    [1055, '星尘'],
    [1056, '祈愿券'],
    [1059, '有福同享礼包'],
    [5013, '珍品催化剂'],
    [200000, '雪乡围炉'],
    [610314, '雪落琉璃'],
    [101628, '雪乡种子礼包'],
  ]) {
    const item = gameConfig.getItemById(id);
    assert.ok(item, `ItemInfo 缺少道具 #${id}`);
    assert.equal(item.name, expectedName);
  }

  const mutants = gameConfig.getAllMutantEffects();
  assert.equal(mutants.length, 19);
  const snowMutant = gameConfig.getMutantEffectById(19);
  assert.ok(snowMutant, 'MutantEffect 缺少 id=19 雪乡变异');
  assert.equal(snowMutant.name, '雪乡');
  assert.equal(snowMutant.actions, '2:4');
  assert.equal(snowMutant.icon, 'snow');
  assert.match(snowMutant.description, /祈愿券/);
  const crystalMutant = gameConfig.getMutantEffectById(14);
  assert.equal(crystalMutant?.name, '晶辉');
  assert.equal(crystalMutant?.icon, 'crystal');
});

function encodeLiveSnowGroup(nowSec) {
  const group = {
    head: {
      activity_id: snow.SNOW_VILLAGE_ROOT_ACTIVITY_ID,
      title: '雪乡围炉',
      begin_time: nowSec - 3600,
      settle_start_time: nowSec + 86400 * 10,
      end_time: nowSec + 86400 * 13,
    },
    children: [
      {
        head: {
          activity_id: snow.SNOW_VILLAGE_WISH_ACTIVITY_ID,
          parent_id: snow.SNOW_VILLAGE_ROOT_ACTIVITY_ID,
          title: '雪乡围炉',
          client_id: snow.CLIENT_ID_WISH,
          begin_time: nowSec - 3600,
          settle_start_time: nowSec + 86400 * 10,
          end_time: nowSec + 86400 * 13,
        },
        wish: {
          total_wish_count: 14,
          special_progress: 4,
          owned_goods: [1004],
          skip_anim: false,
          settle_shown: false,
          daily_wish_count: 10,
        },
      },
      {
        head: {
          activity_id: snow.SNOW_VILLAGE_SHOP_ACTIVITY_ID,
          parent_id: snow.SNOW_VILLAGE_ROOT_ACTIVITY_ID,
          title: '雪乡兑换商店',
          client_id: snow.CLIENT_ID_SHOP,
          begin_time: nowSec - 3600,
          end_time: nowSec + 86400 * 13,
        },
        shop: {
          goods: [
            {
              id: 501,
              name: '雪乡盆栽',
              item: [{ id: 204014, count: 1 }],
              cost: [{ id: 1055, count: 50 }],
              purchase_limit: 1,
              purchased_count: 0,
              order: 1,
              is_hide: false,
              blocked_by_ownership: false,
            },
            {
              id: 502,
              name: '隐藏测试商品',
              item: [{ id: 1055, count: 1 }],
              cost: [{ id: 1055, count: 1 }],
              is_hide: true,
            },
            {
              id: 503,
              name: '雪乡头像框',
              item: [{ id: 2170, count: 1 }],
              cost: [{ id: 1055, count: 30 }],
              purchase_limit: 1,
              purchased_count: 1,
              order: 2,
              blocked_by_ownership: true,
            },
          ],
        },
      },
      {
        head: {
          activity_id: snow.SNOW_VILLAGE_SHARE_ACTIVITY_ID,
          parent_id: snow.SNOW_VILLAGE_ROOT_ACTIVITY_ID,
          title: '有福同享',
          client_id: snow.CLIENT_ID_SHARE,
          begin_time: nowSec - 3600,
          end_time: nowSec + 86400 * 13,
        },
        share_reward: {
          summary: {
            score_item_id: 1059,
            current_score: 5,
            daily: { claimed_count: 2, claim_limit: 3 },
            my_pool: { claimed_count: 3, claim_limit: 5 },
            milestones: [
              { tier_id: 1, threshold: 3, rewards: [{ id: 1056, count: 5 }], state: 2 },
              { tier_id: 2, threshold: 10, rewards: [{ id: 1056, count: 10 }], state: 1 },
            ],
            red_dots: { milestone: true },
          },
        },
      },
    ],
  };
  return {
    listBody: types.SnowVillageListReply.encode(types.SnowVillageListReply.create({ groups: [group] })).finish(),
    groupBody: types.SnowVillageGetGroupReply.encode(types.SnowVillageGetGroupReply.create({ group })).finish(),
  };
}

test('雪乡围炉开服前优雅降级预览，并完成4品+作物与雪乡变异体检', async () => {
  await loadProto();
  snow.resetSnowVillageStateForTest();
  const preLaunchNowMs = Date.parse('2026-12-23T23:55:00+08:00');
  const emptyList = types.SnowVillageListReply.encode(types.SnowVillageListReply.create({ groups: [] })).finish();

  // 严格按官方 mutant_probability 校验：黑布林（group 4002）与 4 品油菜达标，1~3 品白萝卜/土豆不达标
  assert.equal(snow.isSnowMutationEligiblePlant(20017), true, '黑布林种子(20017)应支持雪乡变异');
  assert.equal(snow.isSnowMutationEligiblePlant(20099), true, '4品油菜种子(20099)应支持雪乡变异');
  assert.equal(snow.isSnowMutationEligiblePlant(20002), false, '1品白萝卜种子(20002)不支持雪乡变异');
  assert.equal(snow.isSnowMutationEligiblePlant(20005), false, '3品土豆种子(20005)不支持雪乡变异');

  const highPlant = gameConfig.getPlantBySeedId(20017); // 黑布林
  const lowPlant = gameConfig.getPlantBySeedId(20002); // 1品白萝卜
  assert.ok(highPlant && lowPlant, '应存在黑布林与1品白萝卜样本');

  const data = await snow.getSnowVillageActivity({
    isConnected: () => true,
    nowMs: () => preLaunchNowMs,
    sendMsgAsync: async (_svc, method) => {
      assert.equal(method, 'List');
      return { body: emptyList };
    },
    getBag: async () => ({ items: [{ id: 1056, count: 25 }, { id: 1055, count: 88 }] }),
    getBagItems: r => r.items,
    getAutomation: () => ({ snow_village_auto_claim_milestones: true }),
    getOwnPlantedLandsSnapshot: () => [
      { id: 1, unlocked: true, plant: { id: highPlant.id, phases: [{ phase: 2 }], mutant_config_ids: [19] } },
      { id: 2, unlocked: true, plant: { id: lowPlant.id, phases: [{ phase: 2 }], mutant_config_ids: [] } },
    ],
  });

  assert.equal(data.onlineFound, false);
  assert.equal(data.timing.phase, 'upcoming');
  assert.equal(data.inventory.ticketCount, 25);
  assert.equal(data.inventory.stardustCount, 88);
  assert.equal(data.wish.normalPool.length, 11);
  assert.equal(data.wish.specialPool.length, 5);
  assert.equal(data.farmCheck.plantedCount, 2);
  assert.equal(data.farmCheck.qualifiedCount, 1);
  assert.equal(data.farmCheck.lowRarityCount, 1);
  assert.equal(data.farmCheck.snowMutatedCount, 1);
  assert.equal(data.farmCheck.status, 'partial');
});

test('雪乡围炉上线态解析、手动祈愿/兑换/查历史/领福气里程碑与零消耗自动领奖', async () => {
  await loadProto();
  snow.resetSnowVillageStateForTest();
  const nowSec = Math.floor(Date.parse('2026-12-24T12:00:00+08:00') / 1000);
  const { listBody, groupBody } = encodeLiveSnowGroup(nowSec);
  const recordedOps = [];

  const deps = {
    isConnected: () => true,
    nowMs: () => nowSec * 1000,
    getBag: async () => ({ items: [{ id: 1056, count: 120 }, { id: 1055, count: 80 }, { id: 1059, count: 2 }] }),
    getBagItems: r => r.items,
    getAutomation: () => ({ snow_village_auto_claim_milestones: true }),
    getOwnPlantedLandsSnapshot: () => [],
    sendMsgAsync: async (_svc, method, reqBytes) => {
      if (method === 'List') return { body: listBody };
      if (method === 'GetGroup') return { body: groupBody };
      if (method === 'Operate') {
        const req = types.SnowVillageOperateRequest.decode(reqBytes);
        const cmd = Number(req.cmd);
        recordedOps.push({ id: Number(req.id), cmd });
        if (cmd === 106) {
          assert.equal(Number(req.wish_do.count), 10);
          return {
            body: types.SnowVillageOperateReply.encode(types.SnowVillageOperateReply.create({
              id: req.id,
              cmd,
              wish_do: {
                normal_rewards: [{ goods_id: 2001, source: 1, items: [{ id: 1055, count: 10 }] }],
                special_rewards: [{ goods_id: 1001, source: 2, is_new: true, items: [{ id: 200000, count: 1 }] }],
                drop_rewards: [{ id: 1056, count: 2 }],
                costs: [{ id: 1056, count: 100 }],
                total_wish_count: 24,
                daily_wish_count: 20,
                special_progress: 4,
              },
            })).finish(),
          };
        }
        if (cmd === 1) {
          assert.equal(Number(req.shop_buy.goods_id), 501);
          return {
            body: types.SnowVillageOperateReply.encode(types.SnowVillageOperateReply.create({
              id: req.id,
              cmd,
              shop_buy: { awards: [{ id: 204014, count: 1 }], costs: [{ id: 1055, count: 50 }] },
            })).finish(),
          };
        }
        if (cmd === 71) {
          return {
            body: types.SnowVillageOperateReply.encode(types.SnowVillageOperateReply.create({
              id: req.id,
              cmd,
              share_reward_claim_milestones: { rewards: [{ id: 1056, count: 5 }] },
            })).finish(),
          };
        }
        if (cmd === 107) {
          return {
            body: types.SnowVillageOperateReply.encode(types.SnowVillageOperateReply.create({
              id: req.id,
              cmd,
              wish_get_history: {
                records: [{ timestamp: nowSec, results: { goods_id: 1001, source: 2, items: [{ id: 200000, count: 1 }] } }],
              },
            })).finish(),
          };
        }
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const view = await snow.getSnowVillageActivity(deps);
  assert.equal(view.onlineFound, true);
  assert.equal(view.wish.totalWishCount, 14);
  assert.equal(view.wish.specialProgress, 4);
  assert.equal(view.wish.canWishTen, true);
  assert.equal(view.shop.goods.length, 2); // 隐藏商品 502 被过滤
  assert.equal(view.shareReward.hasClaimableMilestone, true);

  const wishRes = await snow.operateSnowVillage('wish', { count: 10 }, deps);
  assert.equal(wishRes.ok, true);
  assert.match(wishRes.message, /雪乡围炉×1/);

  const buyRes = await snow.operateSnowVillage('shopBuy', { goodsId: 501, count: 1 }, deps);
  assert.equal(buyRes.ok, true);
  assert.match(buyRes.message, /雪乡盆栽×1/);

  // 已拥有商品 503 禁止重复兑换
  await assert.rejects(
    () => snow.operateSnowVillage('shopBuy', { goodsId: 503, count: 1 }, deps),
    err => err.code === 'SNOW_VILLAGE_ALREADY_OWNED',
  );

  const histRes = await snow.operateSnowVillage('getHistory', {}, deps);
  assert.equal(histRes.records.length, 1);

  // 零消耗自动领奖仅触发 cmd=71，不触发祈愿或购买
  recordedOps.length = 0;
  const autoRes = await snow.performDailySnowVillageAutoClaim(true, deps);
  assert.equal(autoRes.ok, true);
  assert.equal(autoRes.claimed, true);
  assert.deepEqual(recordedOps.map(o => o.cmd), [71]);
});


// 使用真正的 protobuf 编解码模拟 PC QQ，不连接游戏服务器。
async function snowFixture(t) {
  await loadProto();
  snow.resetSnowVillageStateForTest();
  t.after(() => snow.resetSnowVillageStateForTest());
  const nowSec = Math.floor(Date.now() / 1000);
  const { group } = types.SnowVillageGetGroupReply.decode(encodeLiveSnowGroup(nowSec).groupBody);
  const uid = '9123456789012345678';
  const [wish, shop, share] = group.children;
  share.share_reward.item_links = [{ item_uid: uid, item_id: 1059, claim_limit: 5, claimed_count: 1 }];
  group.children.push({
    head: { client_id: 216, activity_id: snow.SNOW_VILLAGE_DROP_ACTIVITY_ID },
    random_drop: { displays: [{ id: 11, daily_limit: 20, drop_count: 7, gain_item: { id: 1056, count: 1 } }] },
  });
  const opts = {};
  let now = nowSec * 1000;
  const ops = [];
  const replies = {};
  const deps = {
    isConnected: () => true,
    getAutomation: () => opts,
    getOwnPlantedLandsSnapshot: () => [],
    getBag: async () => [{ id: 1056, count: 110 }, { id: 1055, count: 200 }],
    getBagItems: items => items,
    nowMs: () => now,
    sendMsgAsync: async (_svc, method, bytes) => {
      if (method === 'List') return { body: types.SnowVillageListReply.encode({ groups: [group] }).finish() };
      if (method === 'GetGroup') return { body: types.SnowVillageGetGroupReply.encode({ group }).finish() };
      assert.equal(method, 'Operate');
      const req = types.SnowVillageOperateRequest.decode(bytes);
      ops.push(req);
      const cmd = Number(req.cmd);
      assert.ok(Object.hasOwn(replies, cmd), 'unexpected command ' + cmd);
      return { body: types.SnowVillageOperateReply.encode({ cmd, id: req.id, ...replies[cmd] }).finish() };
    },
  };
  return { group, uid, wish, shop, share, deps, opts, ops, replies, advance: sec => { now += sec * 1000; },
    run: (action, args) => snow.operateSnowVillage(action, args, deps) };
}

test('雪乡 216 掉落、超长礼包 UID、ARK 分享与领取、单包记录、领取上限', async (t) => {
  const { deps, uid, share, ops, replies, run } = await snowFixture(t);
  const state = await snow.getSnowVillageActivity(deps);
  assert.equal(state.farmCheck.drops[0].count, 7);
  assert.equal(state.shareReward.gifts[0].uid, uid);
  const params = types.SnowVillageArkClickParam.encode({ activity_id: snow.SNOW_VILLAGE_SHARE_ACTIVITY_ID, ark_token: '模拟令牌' }).finish();
  replies[70] = { share_reward_share: { ark: { ark_biz_type: 1, ark_biz_param: params, share_key: 'not-public' } } };
  const shared = await run('shareGift', { uid });
  assert.equal(String(ops[0].share_reward_share.item_uid), uid);
  assert.ok(!JSON.stringify(shared).includes('not-public'));
  replies[105] = { share_reward_get_link: { link: { claimers: [{ actor: { name: 'A' }, rewards: [{ id: 1056, count: 1 }] }] } } };
  assert.equal((await run('getGiftDetail', { uid })).claimers[0].name, 'A');
  assert.equal(String(ops[1].share_reward_get_link.item_uid), uid);
  replies[73] = { share_reward_resolve: { activity_id: snow.SNOW_VILLAGE_SHARE_ACTIVITY_ID, result: 2, rewards: [{ id: 1056, count: 3 }] } };
  const result = await run('receiveGift', { query: 'https://example.invalid/?' + shared.query });
  assert.equal(result.rewards[0].count, 3);
  assert.equal(ops[2].share_reward_resolve.ark_token, '模拟令牌');
  replies[73].share_reward_resolve.result = 3;
  assert.equal((await run('receiveGift', { query: shared.query })).ok, false);
  const other = types.SnowVillageArkClickParam.encode({ activity_id: 999, ark_token: 'x' }).finish();
  await assert.rejects(run('receiveGift', { query: 'ark_biz_type=1&ark_biz_param=' + Buffer.from(other).toString('base64') }), /本期/);
  share.share_reward.summary.daily.claimed_count = 3;
  await assert.rejects(run('receiveGift', { query: shared.query }), /用完/);
  await assert.rejects(run('shareGift', { uid: '123' }), /不存在/);
  assert.equal(ops.length, 4);
});

test('商城助力只处理实际下发且可以免费领取的商品，重复检查状态', async (t) => {
  const { deps, run, opts, advance } = await snowFixture(t);
  const item = id => types.CoreItem.encode({ id, count: 1 }).finish();
  const product = {
    goods_id: 1099, item_ids: [item(1056)], price: item(1002),
    share: { share_id: 31, share_status: 1, share_only: false },
  };
  deps.getMallGoodsList = async () => [types.MallGoods.decode(types.MallGoods.encode(product).finish())];
  const purchases = [];
  deps.purchaseMallGoods = async (id, n) => {
    purchases.push([id, n]);
    return { success: true, goods_id: id, share_free: true, reward_items: [{ id: 1056, count: 1 }] };
  };
  assert.equal((await run('getTicketOffer')).offer.canClaim, false);
  product.share.share_status = 2;
  await assert.rejects(run('claimTicket', { id: 1099 }), /未购买/);
  product.share.share_only = true;
  assert.equal((await run('getTicketOffer')).offer.canClaim, true);
  product.share.share_status = 1;
  await assert.rejects(run('claimTicket', { id: 1099 }), /未购买/);
  product.share.share_status = 2;
  await assert.rejects(run('claimTicket', { id: 2000 }), /未购买/);
  assert.equal(purchases.length, 0);
  opts.snow_village_auto_ticket = true;
  await snow.runSnowVillageAutomation(deps);
  advance(602);
  await snow.runSnowVillageAutomation(deps);
  assert.deepEqual(purchases, [[1099, 1]]);
});

test('雪乡祈愿自动化默认关闭、保留日上限、十连优先、未确认时停止重试', async (t) => {
  const { deps, opts, ops, replies, wish, advance } = await snowFixture(t);
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 0);
  replies[106] = { wish_do: { total_wish_count: 24, daily_wish_count: 20, costs: [{ id: 1056, count: 100 }] } };
  opts.snow_village_auto_wish = true;
  await snow.runSnowVillageAutomation(deps);
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 1);
  assert.equal(Number(ops[0].wish_do.count), 10);
  advance(601);
  wish.wish.daily_wish_count = 300;
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 1);
  advance(601);
  wish.wish.daily_wish_count = 299;
  replies[106] = {};
  await snow.runSnowVillageAutomation(deps);
  assert.equal(Number(ops[1].wish_do.count), 1);
  advance(601);
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 2);
  assert.match((await snow.getSnowVillageActivity(deps)).automation.status, /未确认/);
});

test('四品优先不覆盖普通配置，延期后恢复并禁止分享、抽奖、购券', async (t) => {
  const { opts, deps, advance, run, ops, replies, shop } = await snowFixture(t);
  const { preferSnowSeeds } = require('../src/services/planting-service');
  const blackPlum = { seedId: 20017 }; // 黑布林（group 4002，可触发雪乡变异）
  const rape = { seedId: 20099 }; // 4品油菜（可触发雪乡变异）
  const radish = { seedId: 20002 }; // 1品白萝卜（不可触发雪乡变异）
  const list = [radish, blackPlum, rape];
  assert.deepEqual(preferSnowSeeds(list), list);
  opts.snow_village_prefer_rare = true;
  await snow.runSnowVillageAutomation(deps);
  assert.deepEqual(preferSnowSeeds(list), [blackPlum, rape]);
  assert.deepEqual(preferSnowSeeds(list, true), [blackPlum, rape, radish]);
  assert.deepEqual(preferSnowSeeds([radish]), [radish]);
  shop.shop.goods.push({ id: 888, item: [{ id: 1056, count: 1 }], bonus_need: 50 });
  replies[108] = { wish_set_skip_anim: {} };
  assert.equal((await run('setSkipAnim', { value: true })).ok, true);
  assert.equal(ops[0].wish_set_skip_anim.skip_anim, true);
  advance(11 * 86400);
  await snow.runSnowVillageAutomation(deps);
  assert.deepEqual(preferSnowSeeds(list), list);
  await assert.rejects(run('wish', { count: 1 }), /延期/);
  await assert.rejects(run('shopBuy', { goodsId: 888 }), /不能购券/);
  await assert.rejects(run('shareGift'), /延期/);
  await assert.rejects(run('receiveGift'), /延期/);
  await assert.rejects(run('claimMilestones'), /延期/);
  replies[109] = { wish_set_settle_shown: {} };
  assert.equal((await run('markSettlement')).ok, true);
  assert.equal(ops[1].wish_set_settle_shown.settle_shown, true);
});

test('兑换历史使用商店节点 123，缺失明细时保留累计数量与本次确认记录', async (t) => {
  const { ops, replies, run } = await snowFixture(t);
  replies[1] = {};
  assert.equal((await run('shopBuy', { goodsId: 501 })).outcome, 'unknown');
  replies[1] = { shop_buy: { awards: [{ id: 204014, count: 1 }] } };
  await run('shopBuy', { goodsId: 501 });
  replies[123] = {};
  const res = await run('getExchanges');
  assert.equal(res.remote, false);
  assert.equal(res.records.length, 1);
  assert.equal(res.totals[0].count, 1);
  assert.equal(Number(ops[2].id), 2026122202);
  assert.equal(Number(ops[2].cmd), 123);
  replies[72] = { share_reward_get_logs: { total: 0 } };
  await run('getShareLogs', { tab: 0 });
  assert.equal(ops[3].share_reward_get_logs.tab, 0);
});

test('只识别雪乡签到中的迎新券，错过活动或重复领取时不发请求', async (t) => {
  const { deps, group, run, ops, replies, advance } = await snowFixture(t);
  group.children.push({
    head: { activity_id: 999 },
    daily_signin: { rewards: [{ id: 12, item: [{ id: 1001, count: 1000 }] }] },
  });
  await assert.rejects(run('claimWelcome'), /迎新券/);
  const welcome = {
    head: { activity_id: 888 },
    daily_signin: { rewards: [{ id: 15, item: [{ id: 1057, count: 9 }] }] },
  };
  group.children.push(welcome);
  assert.equal((await snow.getSnowVillageActivity(deps)).welcome.items[0].count, 9);
  replies[4] = { daily_signin_claim: { awards: [{ id: 1057, count: 9 }] } };
  assert.equal((await run('claimWelcome')).awards[0].count, 9);
  assert.equal(Number(ops[0].id), 888);
  assert.equal(Number(ops[0].daily_signin_claim.reward_id), 15);
  welcome.daily_signin.claimed_today = true;
  await assert.rejects(run('claimWelcome'), /迎新券/);
  advance(11 * 86400);
  await assert.rejects(run('claimWelcome'), /延期/);
  assert.equal(ops.length, 1);
});

test('钻石购券读取账号余额，核对全部成本和确认时价格，自动祈愿不动限时券', async (t) => {
  const { deps, shop, replies, ops, run, opts } = await snowFixture(t);
  deps.getBag = async () => [{ id: 1057, count: 100 }, { id: 1056, count: 12, expire_time: 123 }];
  opts.snow_village_auto_wish = true;
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 0);
  deps.getUserState = () => ({ diamond: 9 });
  shop.shop.goods.push({ id: 555, cost: [{ id: 1004, count: 3 }], item: [{ id: 1056, count: 1 }] });
  assert.equal((await snow.getSnowVillageActivity(deps)).shop.ticketGoods[0].canBuy, true);
  await assert.rejects(run('shopBuy', { goodsId: 555, count: 4 }), /不足/);
  await assert.rejects(run('shopBuy', { goodsId: 555, count: 1, costs: [[1004, 2]] }), /价格已变化/);
  replies[1] = { shop_buy: { awards: [{ id: 1056, count: 3 }], costs: [{ id: 1004, count: 9 }] } };
  await run('shopBuy', { goodsId: 555, count: 3, costs: [[1004, 3]] });
  assert.equal(Number(ops[0].shop_buy.count), 3);
});

test('连接切换时中止操作，不向新连接发送旧账号请求', async (t) => {
  const { deps, ops, run } = await snowFixture(t);
  deps.getWs = () => ({});
  await assert.rejects(run('wish', { count: 1 }), /连接已变化/);
  assert.equal(ops.length, 0);
});

test('自动祈愿与手动请求共用锁，关闭开关后中止在途扣券', async (t) => {
  const { opts, deps, run, ops } = await snowFixture(t);
  opts.snow_village_auto_wish = true;
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  let entered;
  const readingBag = new Promise(resolve => { entered = resolve; });
  let reads = 0;
  deps.getBag = async () => {
    if (++reads === 2) {
      entered();
      await blocked;
    }
    return [{ id: 1056, count: 100 }];
  };
  const task = snow.runSnowVillageAutomation(deps);
  await readingBag;
  await assert.rejects(run('wish', { count: 1 }), /正在执行其他操作/);
  opts.snow_village_auto_wish = false;
  release();
  await task;
  assert.equal(ops.length, 0);
});

test('雪乡管理路由限制跨账号访问，拒绝未注册动作，完整透传礼包 UID', async () => {
  const { registerAdminSnowVillageActivityRoutes } = require('../src/controllers/admin-snow-village-activity-routes');
  let post;
  let calls = 0;
  registerAdminSnowVillageActivityRoutes({
    app: { get() {}, post(_path, handler) { post = handler; } },
    getAccountIdFromRequest: req => req.accountId,
    canAccessAccount: (_req, id) => id === 'A',
    provider: {
      getStatus: () => ({ connection: { connected: true } }),
      isAccountRunning: async () => true,
      operateSnowVillage: async (accountId, action, input) => {
        calls++;
        return { ok: true, action, accountId, uid: input.uid };
      },
    },
  });
  const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  const body = { action: 'shareGift', input: { uid: '9123456789012345678' } };
  await post({ accountId: 'B', body }, res);
  assert.equal(res.data.ok, false);
  await post({ accountId: 'A', body: { action: 'unsupported' } }, res);
  assert.equal(res.code, 400);
  assert.equal(calls, 0);
  await post({ accountId: 'A', body }, res);
  assert.equal(res.data.uid, body.input.uid);
  assert.equal(res.data.accountId, 'A');
  assert.equal(calls, 1);
});

test('开服购券：隐藏满赠商品单独展示、按 50 份计价、不混入兑换、十连缺券可购买 100 份', async (t) => {
  const { deps, shop, run, replies, ops } = await snowFixture(t);
  deps.getUserState = () => ({ diamond: 300 });
  shop.shop.goods.push({
    id: 991, is_hide: true, bonus_need: 50, bonus_progress: 0,
    item: [{ id: 1001, count: 1000 }, { id: 1056, count: 1 }],
    cost: [{ id: 1004, count: 3 }],
  });
  const view = await snow.getSnowVillageActivity(deps);
  const pack = view.shop.ticketGoods[0];
  assert.equal(view.inventory.diamondCount, 300);
  assert.equal(pack.bonusRemaining, 50);
  assert.equal(pack.maxCount, 999);
  assert.equal(pack.maxAffordable, 100);
  assert.equal(pack.primaryCost.count * pack.bonusRemaining, 150);
  assert.deepEqual(pack.awards.map(i => i.count * pack.bonusRemaining), [50000, 50]);
  assert.equal(view.shop.exchangeGoods.length, 2);
  await assert.rejects(run('shopBuy', { goodsId: 991, count: 101 }), /不足/);
  await assert.rejects(run('shopBuy', { goodsId: 991, count: 1000 }), { code: 'SNOW_VILLAGE_COUNT' });
  await assert.rejects(run('shopBuy', { goodsId: 502, count: 1 }), /未找到/);
  assert.equal(ops.length, 0);
  replies[1] = { shop_buy: { awards: [{ id: 1056, count: 100 }], costs: [{ id: 1004, count: 300 }] } };
  await run('shopBuy', { goodsId: 991, count: 100, costs: [[1004, 3]] });
  assert.equal(Number(ops[0].shop_buy.count), 100);
});

test('开服商店：优先展示未获得的最高价装扮，兑换与祈愿共同计算两池已获得状态', async (t) => {
  const { deps, shop, wish } = await snowFixture(t);
  wish.wish.owned_goods = [];
  shop.shop.goods.push({
    id: 601, category_tag: '主题装扮', name: '雪乡围炉', order: 20,
    cost: [{ id: 1055, count: 388 }], item: [{ id: 200000, count: 1 }], purchase_limit: 1,
  });
  const view = await snow.getSnowVillageActivity(deps);
  assert.equal(view.shop.exchangeGoods[0].id, 601);
  assert.equal(view.shop.preview.price, 388);
  assert.equal(view.shop.preview.shortage, 188);
  assert.equal(view.wish.normalPool.find(i => i.itemId === 2170).owned, true);
  assert.equal(view.wish.normalPool.find(i => i.itemId === 200000).owned, false);
  shop.shop.goods.at(-1).purchased_count = 1;
  const bought = await snow.getSnowVillageActivity(deps);
  assert.equal(bought.wish.normalPool.find(i => i.itemId === 200000).owned, true);
  assert.equal(bought.wish.specialPool.find(i => i.itemId === 200000).owned, true);
  assert.equal(bought.shop.preview.price, 50);
  assert.equal(bought.shop.preview.shortage, 0);
  assert.equal(bought.wish.normalPool[0].probability, '0.01%');
  assert.equal(bought.wish.specialPool[0].probability, '0.10%');
});

test('活动详情合并祈愿和兑换并标明来源，官方记录缺失时不把本地兑换当作远端记录', async (t) => {
  const { ops, replies, deps, run } = await snowFixture(t);
  const now = deps.nowMs() / 1000;
  replies[1] = { shop_buy: { awards: [{ id: 204014, count: 1 }] } };
  replies[107] = { wish_get_history: { records: [
    { timestamp: now - 2, results: { source: 1, items: [{ id: 1055, count: 2 }] } },
    { timestamp: now + 2, results: { source: 2, items: [{ id: 1055, count: 18 }] } },
  ] } };
  replies[123] = {};
  await run('shopBuy', { goodsId: 501 });
  const recent = await run('getHistory', { includeExchanges: true });
  assert.deepEqual(ops.map(r => Number(r.cmd)), [1, 107, 123]);
  assert.deepEqual(recent.records.map(r => r.source), [2, 3, 1]);
  assert.equal(recent.records[1].local, true);
  assert.equal(recent.records[1].items[0].itemId, 204014);
  assert.equal(recent.exchangeSource, 'session');
});

test('同享按独立节点关闭，祈愿没有结算时间时不提前三天关停', async (t) => {
  const { share, wish, uid, ops, run, deps, advance } = await snowFixture(t);
  wish.head.settle_start_time = 0;
  share.head.end_time = deps.nowMs() / 1000 + 100;
  advance(11 * 86400);
  const view = await snow.getSnowVillageActivity(deps);
  assert.equal(view.timing.phase, 'active');
  assert.equal(view.shareReward.open, false);
  await assert.rejects(run('shareGift', { uid }), /有福同享/);
  await assert.rejects(run('claimMilestones'), /有福同享/);
  assert.equal(ops.length, 0);
});

test('开服前在线也能在 10 点检查福气，同日跨档不重复抽奖或购买', async (t) => {
  const { deps, opts, ops, replies, wish, share } = await snowFixture(t);
  const start = Date.parse('2026-12-24T10:00:00+08:00');
  let time = start - 60000;
  deps.nowMs = () => time;
  for (const node of [wish, share]) {
    node.head.begin_time = start / 1000;
    node.head.settle_start_time = start / 1000 + 86400;
    node.head.end_time = start / 1000 + 4 * 86400;
  }
  opts.snow_village_auto_claim_milestones = true;
  replies[71] = { share_reward_claim_milestones: { rewards: [{ id: 101628, count: 1 }] } };
  await snow.performDailySnowVillageAutoClaim(false, deps);
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 0);
  time = start;
  await snow.runSnowVillageAutomation(deps);
  await snow.runSnowVillageAutomation(deps);
  assert.deepEqual(ops.map(op => Number(op.cmd)), [71]);
  share.share_reward.summary.milestones[0].state = 3;
  share.share_reward.summary.milestones[1].state = 2;
  time += 600000;
  await snow.runSnowVillageAutomation(deps);
  assert.deepEqual(ops.map(op => Number(op.cmd)), [71, 71]);
  opts.snow_village_auto_claim_milestones = false;
  time += 600000;
  await snow.runSnowVillageAutomation(deps);
  assert.equal(ops.length, 2);
});

test('琼酿换万金兼容 12-23 新增 DoubleRewardsStepAll (cmd=131, field 236) 编解码', async () => {
  await loadProto();
  const reqBytes = types.PlumWineOperateRequest.encode(types.PlumWineOperateRequest.create({
    id: plumWine.PLUM_WINE_BREW_ACTIVITY_ID,
    cmd: 131,
    double_rewards_step_all: {},
  })).finish();
  const decodedReq = types.PlumWineOperateRequest.decode(reqBytes);
  assert.equal(Number(decodedReq.cmd), 131);
  assert.ok(decodedReq.double_rewards_step_all);

  const rspBytes = types.PlumWineOperateReply.encode(types.PlumWineOperateReply.create({
    id: plumWine.PLUM_WINE_BREW_ACTIVITY_ID,
    cmd: 131,
    double_rewards_step_all: {
      steps: [
        { step: 1, step_multiplier: 200, step_amount: 160, finished: false },
        { step: 2, step_multiplier: 100, step_amount: 160, finished: true },
      ],
    },
  })).finish();
  const decodedRsp = types.PlumWineOperateReply.decode(rspBytes);
  assert.equal(decodedRsp.double_rewards_step_all.steps.length, 2);
  assert.equal(decodedRsp.double_rewards_step_all.steps[1].finished, true);
});

test('商店历史按 123 和字段 222 区分远端明细与远端空记录', async (t) => {
  const { ops, replies, run } = await snowFixture(t);
  replies[123] = { shop_get_exchange_record: { records: [
    { timestamp: 1798099000, awards: [{ id: 204014, count: 1 }], costs: [{ id: 1001, count: 35 }] },
  ] } };
  const history = await run('getExchanges');
  assert.ok(ops[0].shop_get_exchange_record);
  assert.equal(history.remote, true);
  assert.equal(history.records[0].timestamp, 1798099000);
  assert.equal(history.records[0].costs[0].count, 35);
  assert.equal(history.records[0].awards[0].itemId, 204014);
  replies[123] = { shop_get_exchange_record: {} };
  const empty = await run('getExchanges');
  assert.equal(empty.remote, true);
  assert.deepEqual(empty.records, []);
});

test('商店提前结束不查询兑换记录，合并历史只发祈愿请求', async t => {
  const { shop, deps, ops, replies, run } = await snowFixture(t);
  shop.head.end_time = deps.nowMs() / 1000 - 1;
  await assert.rejects(run('getExchanges'), /未开放/);
  assert.equal(ops.length, 0);
  replies[107] = { wish_get_history: { records: [] } };
  await run('getHistory', { includeExchanges: true });
  assert.equal(ops.length, 1);
  assert.notEqual(Number(ops[0].cmd), 123);
});
