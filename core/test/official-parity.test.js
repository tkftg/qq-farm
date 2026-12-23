const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { types, loadProto } = require('../src/utils/proto');

// 合成线格式样本独立于项目的 .proto，不连接游戏或加载真实账号。
const hex = text => Buffer.from(text.replace(/ /g, ''), 'hex');
const network = require.resolve('../src/utils/network');
const routes = new Map();
const calls = [];
require.cache[network] = {
  id: network, filename: network, loaded: true,
  exports: {
    getUserState: () => ({ globalSceneId: 2 }),
    sendMsgAsync: async (_service, method, bytes) => {
      calls.push([method, Buffer.from(bytes).toString('hex')]);
      const handler = routes.get(method);
      if (!handler) throw new Error(`Unexpected RPC ${method}`);
      return { body: typeof handler === 'function' ? handler(bytes) : hex(handler) };
    },
  },
};
before(async () => { await loadProto(); });
beforeEach(() => { routes.clear(); calls.length = 0; });

test('奖励摘要区分点券、金币与种植经验', () => {
  const { getRewardSummary } = require('../src/services/reward-summary');
  assert.equal(getRewardSummary([{ id: 1002, count: 30 }, { id: 1101, count: 10 }, { id: 1001, count: 50 }]),
    '点券30/经验10/金币50');
});

test('邮箱按场景、邮箱和 ID 批领，排除已读与重复项，部分失败不标记完成', async () => {
  const mail = require('../src/services/email');
  routes.set('GetEmailList', bytes => bytes[1] === 1
    ? hex('0a05 0a0161 2801 0a05 0a0162 2801 0a05 0a0161 2801 0a07 0a0163 2001 2801')
    : hex('0a05 0a0161 2801'));
  routes.set('BatchClaimEmail', bytes => bytes[1] === 1
    ? hex('0a05 08ea07 1001 120162') : hex('0a05 08ea07 1002'));
  assert.deepEqual(await mail.checkAndClaimEmails(true), { claimed: 2, rewardItems: 2 });
  assert.deepEqual(calls, [
    ['GetEmailList', '08011002'], ['GetEmailList', '08021002'],
    ['BatchClaimEmail', '08011201611201621802'], ['BatchClaimEmail', '08021201611802'],
  ]);
  assert.equal(mail.getEmailDailyState().doneToday, false);
  calls.length = 0;
  routes.set('BatchClaimEmail', () => { throw new Error('timeout'); });
  assert.equal((await mail.checkAndClaimEmails(true)).claimed, 0);
  assert.equal(calls.length, 4);
  assert.equal(mail.getEmailDailyState().doneToday, false);
});

test('每日分享使用 ID 1 的状态，忽略其他分享、已领及无奖励回包', async () => {
  const { performDailyShare } = require('../src/services/share');
  routes.set('CheckCanShare', '0801');
  routes.set('ReportShare', '0a06 0820 1202 0801');
  assert.equal(await performDailyShare(true), false);
  routes.set('ReportShare', '0a08 0801 1204 0801 1001');
  assert.equal(await performDailyShare(true), false);
  assert.equal(calls.length, 4);
  routes.set('ReportShare', '0a06 0801 1202 0801');
  routes.set('ClaimShareReward', '');
  assert.equal(await performDailyShare(true), false);
  routes.set('ClaimShareReward', '0a05 08ea07 1001 1208 0801 1204 0801 1001');
  assert.equal(await performDailyShare(true), true);
  assert.deepEqual(calls.slice(-2), [['ReportShare', '0801'], ['ClaimShareReward', '0801']]);
});

test('月卡忽略过期和仅展示奖励，处理激活奖励及每日奖励', async () => {
  const card = require('../src/services/monthcard');
  routes.set('GetMonthCardInfos', '0a04 0801 1801 0a0b 0802 1205 08ea07 1001 3801 0a06 0803 3801 6001 0a06 0804 1801 3801');
  routes.set('ClaimMonthCardReward', '0a05 08ea07 1001');
  assert.equal(await card.performDailyMonthCardGift(true), true);
  assert.deepEqual(calls.slice(1), [['ClaimMonthCardReward', '0803'], ['ClaimMonthCardReward', '0804']]);
});

test('图鉴刷新不筛稀有度，新解锁与可领分开，预览奖励不计入本次', async () => {
  const { getIllustratedListV2, claimAllRewardsV2 } = require('../src/services/illustrated');
  routes.set('GetIllustratedListV2', '0a08 0807 2009 2802 3801 4000 4801');
  routes.set('ClaimAllRewardsV2', '0a05 08ea07 1001 120102 1802 2205 08ea07 1064');
  const list = await getIllustratedListV2(true, 2);
  assert.equal(list.items[0].is_new, true);
  assert.equal(list.items[0].progress, 9);
  assert.equal(list.items[0].layer, 2);
  assert.equal(list.has_claimable_reward, false);
  const result = await claimAllRewardsV2(2);
  assert.deepEqual(result.claimed_level_ids, [2]);
  assert.deepEqual(result.items.map(item => Number(item.count)), [1]);
  assert.equal(Number(result.next_level_rewards[0].count), 100);
  assert.deepEqual(calls, [['GetIllustratedListV2', '08001002'], ['ClaimAllRewardsV2', '0802']]);
});

test('土地解锁、施肥物品和增益按独立字段解析，邀请场景使用字符串', () => {
  const reply = types.FertilizeReply.decode(hex('0a08 3a06 0801 1003 1832 1a05 08f307 1002 2a04 0801 1002'));
  assert.equal(Number(reply.land[0].unlock_condition.level_need), 3);
  assert.equal(Number(reply.land[0].unlock_condition.gold_need), 50);
  assert.equal(Number(reply.fertilizer.id), 1011);
  assert.equal(Number(reply.buff_effects[0].attr_value), 2);
  assert.equal(types.ReportArkClickRequest.encode({ scene_id: '1256', share_cfg_id: 2 }).finish().toString('hex'), '1a04313235362002');
});

test('神秘商人保留全部商品、按数量计价，多选一时自动购买不代选', async () => {
  const store = require('../src/models/store');
  store.getAutomation = () => ({ mystery_shop_auto_buy: true, mystery_shop_allow_gold: true });
  const shop = require('../src/services/mystery-shop');
  routes.set('GetActiveNPC', '0801 120b 0801 1007 2003 28e907 3005 120b 0802 1009 2001 28ec07 3014');
  const result = await shop.checkAndAutoBuyMysteryShop();
  assert.equal(result.reason, 'multiple_offers');
  assert.deepEqual(result.offer.offers.map(o => [o.npcId, o.currencyName, o.price]), [[1, '金币', 15], [2, '钻石', 20]]);
  assert.deepEqual(calls, [['GetActiveNPC', '']]);
  routes.set('Buy', '0a04 0807 1003 0a04 0809 1002 1204 0801 4001');
  const purchase = await shop.buyMysteryShopGoods(1);
  assert.equal(purchase.purchased, true);
  assert.deepEqual(purchase.rewards, [{ itemId: 7, count: 3 }, { itemId: 9, count: 2 }]);
});
