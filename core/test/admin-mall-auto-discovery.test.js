const assert = require('node:assert/strict');
const test = require('node:test');

const {
  compareMallGoods,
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
