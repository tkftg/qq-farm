const assert = require('node:assert/strict');
const test = require('node:test');

const {
  parseMallItemIds,
  parseMallItems,
  parseMallLimitInfo,
  parseMallPriceInfo,
  parseMallPriceValue,
} = require('../src/services/mall');

test('parses mall price from the item count instead of the currency id', () => {
  assert.equal(parseMallPriceValue(Buffer.from('08ec071019', 'hex')), 25);
  assert.deepEqual(parseMallPriceInfo(Buffer.from('08ec071019', 'hex')), {
    currencyId: 1004,
    price: 25,
  });
  assert.deepEqual(parseMallPriceInfo(Buffer.from('08ea071019', 'hex')), {
    currencyId: 1002,
    price: 25,
  });
});

test('parses daily and activity purchase limits from current mall protocol', () => {
  assert.deepEqual(parseMallLimitInfo(Buffer.from('08011802', 'hex')), {
    limitType: 1,
    limitCount: 2,
    boughtNum: 0,
  });
  assert.deepEqual(parseMallLimitInfo(Buffer.from('080410031803', 'hex')), {
    limitType: 4,
    limitCount: 3,
    boughtNum: 3,
  });
});

test('parses mall item ids and counts including default count=1 fallback', () => {
  // 20017 (b1 9c 01) × 12 (0c)
  assert.deepEqual(parseMallItems(Buffer.from('08b19c01100c', 'hex')), [
    { itemId: 20017, count: 12 },
  ]);
  // 6012 (fc 2e) 默认数量 1
  assert.deepEqual(parseMallItems(Buffer.from('08fc2e', 'hex')), [
    { itemId: 6012, count: 1 },
  ]);
  assert.deepEqual(parseMallItemIds(Buffer.from('08b19c01100c', 'hex')), [20017]);
});
