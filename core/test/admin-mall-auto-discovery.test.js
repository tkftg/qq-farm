const assert = require('node:assert/strict');
const test = require('node:test');

const {
  compareMallGoods,
  getDiscountItems,
  isActivityMallGoods,
  isSeedPackMallGoods,
  shouldExposeMallGoods,
} = require('../src/controllers/admin-mall-routes');
const { MALL_SLOT_TYPES } = require('../src/services/mall');

test('automatically exposes activity goods while keeping unrelated regular goods hidden', () => {
  assert.equal(shouldExposeMallGoods({ goods_id: 1042, is_activity: true }), true);
  assert.equal(shouldExposeMallGoods({ goods_id: 1043, end_time: 1893456000 }), true);
  assert.equal(shouldExposeMallGoods({ goods_id: 1015 }), false);
  assert.equal(shouldExposeMallGoods({ goods_id: 1002 }), true);
});

test('exposes limited shop (slot 5) and intimacy goods such as 发疯大葱 (10006 / item 6012)', () => {
  assert.equal(shouldExposeMallGoods({
    goods_id: 10006,
    slot_type: MALL_SLOT_TYPES.LIMITED_SHOP,
    enabled: true,
    item_ids: [Buffer.from('08fc2e1001', 'hex')], // id=6012, count=1
  }), true);
  assert.equal(shouldExposeMallGoods({
    goods_id: 10999,
    item_ids: [Buffer.from('08fc2e1001', 'hex')], // 任意包含发疯大葱(6012)的商品
  }), true);
  assert.equal(shouldExposeMallGoods({
    goods_id: 10001,
    slot_type: MALL_SLOT_TYPES.LIMITED_SHOP,
    enabled: true,
  }), true);
  assert.equal(shouldExposeMallGoods({
    goods_id: 10099,
    slot_type: MALL_SLOT_TYPES.LIMITED_SHOP,
    enabled: false,
  }), false);
});

test('keeps server order for discovered activities and fixed order for featured goods', () => {
  const goods = [
    { goodsId: 1006, isActivity: false, sourceOrder: 9 },
    { goodsId: 1043, isActivity: true, sourceOrder: 2 },
    { goodsId: 1002, isActivity: false, sourceOrder: 8 },
    { goodsId: 1042, isActivity: true, sourceOrder: 1 },
  ].sort(compareMallGoods);
  assert.deepEqual(goods.map(item => item.goodsId), [1042, 1043, 1002, 1006]);
});

test('exposes 黑布林活动种子礼包 (10007/10008), resolves counts, and excludes 2036 placeholder from activity flag', () => {
  const plumSeedBytes = Buffer.from('08b19c01100c', 'hex'); // 20017 ×12
  const packet10007 = {
    goods_id: 10007,
    slot_type: MALL_SLOT_TYPES.LIMITED_SHOP,
    enabled: true,
    end_time: 1798127999,
    item_ids: [plumSeedBytes],
  };
  const packet10008 = {
    goods_id: 10008,
    slot_type: MALL_SLOT_TYPES.LIMITED_SHOP,
    enabled: true,
    end_time: 1798127999,
    item_ids: [plumSeedBytes],
  };
  const hiddenSlotSeedPack = {
    goods_id: 10998,
    slot_type: MALL_SLOT_TYPES.GIFT_SHOP,
    enabled: true,
    item_ids: [plumSeedBytes],
  };

  assert.equal(shouldExposeMallGoods(packet10007), true);
  assert.equal(shouldExposeMallGoods(packet10008), true);
  assert.equal(shouldExposeMallGoods(hiddenSlotSeedPack), true);
  assert.equal(isSeedPackMallGoods(packet10007), true);
  assert.equal(isActivityMallGoods({ goods_id: 10001, end_time: 2114351999 }), false);

  const items = getDiscountItems(packet10008);
  assert.equal(items.length, 1);
  assert.equal(items[0].itemId, 20017);
  assert.equal(items[0].count, 12);
  assert.equal(items[0].name, '黑布林种子');
  assert.equal(items[0].isSeed, true);
  assert.match(items[0].image, /20017.*Crop_17_Seed\.png$/);

  const sorted = [
    { goodsId: 10001, isActivity: false, isSeedPack: false, isLimitedShop: true, sourceOrder: 0 },
    { goodsId: 10007, isActivity: true, isSeedPack: true, isLimitedShop: true, sourceOrder: 2 },
    { goodsId: 10008, isActivity: true, isSeedPack: true, isLimitedShop: true, sourceOrder: 3 },
  ].sort(compareMallGoods);
  assert.deepEqual(sorted.map(item => item.goodsId), [10007, 10008, 10001]);
});
