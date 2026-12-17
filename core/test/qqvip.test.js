const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const {
  getAvailableVipTypes,
  getClaimableRewardIds,
  getVipRewardLabels,
} = require('../src/services/qqvip');

let proto;

test.before(async () => {
  const root = new protobuf.Root();
  await root.load([
    path.join(__dirname, '../src/proto/corepb.proto'),
    path.join(__dirname, '../src/proto/qqvippb.proto'),
  ], { keepCase: true });
  proto = {
    status: root.lookupType('gamepb.qqvippb.GetQQVipRewardsStatusReply'),
    claimRequest: root.lookupType('gamepb.qqvippb.ClaimQQVipRewardsRequest'),
    claimReply: root.lookupType('gamepb.qqvippb.ClaimQQVipRewardsReply'),
    vipInfoUpdated: root.lookupType('gamepb.qqvippb.VipInfoUpdatedNTF'),
  };
});

test('VIP status decodes full SVIP flags and reward config ids 1~6 from field 5', () => {
  const encoded = proto.status.encode(proto.status.create({
    is_vip: true,
    can_claim_daily: true,
    has_claimed_daily: false,
    can_claim_special: true,
    reward_configs: [
      { id: 1, reward_type: 1, is_enable: true },
      { id: 2, reward_type: 1, is_enable: true },
      { id: 3, reward_type: 2, is_enable: true },
      { id: 4, reward_type: 3, is_enable: true },
      { id: 5, reward_type: 1, is_enable: true },
      { id: 6, reward_type: 1, is_enable: true },
    ],
  })).finish();
  const status = proto.status.decode(encoded);

  assert.equal(status.is_vip, true);
  assert.equal(status.can_claim_daily, true);
  assert.equal(status.can_claim_special, true);
  assert.deepEqual(getClaimableRewardIds(status), [1, 2, 5, 6, 3, 4]);
  assert.deepEqual(getAvailableVipTypes(status), [1, 2, 5, 6, 3, 4]);
});

test('VIP status filters out disabled configs, respects daily/special gates, and handles non-VIP', () => {
  assert.deepEqual(getClaimableRewardIds({
    is_vip: false,
    can_claim_daily: true,
    can_claim_special: true,
    reward_configs: [{ id: 1, reward_type: 1, is_enable: true }],
  }), []);

  assert.deepEqual(getClaimableRewardIds({
    is_vip: true,
    can_claim_daily: true,
    can_claim_special: false,
    reward_configs: [
      { id: 1, reward_type: 1, is_enable: true },
      { id: 3, reward_type: 2, is_enable: true },
      { id: 5, reward_type: 1, is_enable: false },
      { id: 6, reward_type: 1, is_enable: true },
    ],
  }), [1, 6]);

  assert.deepEqual(getClaimableRewardIds({
    is_vip: true,
    can_claim_daily: false,
    has_claimed_daily: true,
    can_claim_special: false,
    reward_configs: [
      { id: 1, reward_type: 1, is_enable: true },
      { id: 5, reward_type: 1, is_enable: true },
    ],
  }), []);
});

test('Legacy reward_configs payload keeps backward compatibility', () => {
  const status = proto.status.decode(Buffer.from('2a0228012a022802', 'hex'));
  assert.deepEqual(getAvailableVipTypes(status), [1, 2]);
});

test('VIP reward ids map to readable log labels', () => {
  assert.deepEqual(getVipRewardLabels([1, 2, 5, 6]), [
    'SVIP每日礼包',
    'SVIP赛季礼包',
    'SVIP头像框碎片',
    'SVIP铭牌碎片',
  ]);
  assert.deepEqual(getVipRewardLabels([99]), ['SVIP礼包#99']);
});

test('SVIP claim encodes packed reward_ids on field 1', () => {
  const payloadSingle = proto.claimRequest.encode(
    proto.claimRequest.create({ reward_ids: [2] })
  ).finish();
  assert.equal(payloadSingle.toString('hex'), '0a0102');

  const payloadMulti = proto.claimRequest.encode(
    proto.claimRequest.create({ reward_ids: [1, 5, 6] })
  ).finish();
  assert.equal(payloadMulti.toString('hex'), '0a03010506');
});

test('VIP rewards decode skin_ids, frame_ids, items and VipInfoUpdatedNTF', () => {
  const encodedReply = proto.claimReply.encode(proto.claimReply.create({
    skin_ids: [201004],
    frame_ids: [2120],
    items: [{ id: 80011, count: 10 }],
  })).finish();
  const reply = proto.claimReply.decode(encodedReply);
  assert.equal(Number(reply.skin_ids[0]), 201004);
  assert.equal(Number(reply.frame_ids[0]), 2120);
  assert.equal(Number(reply.items[0].id), 80011);
  assert.equal(Number(reply.items[0].count), 10);

  const ntfEncoded = proto.vipInfoUpdated.encode(proto.vipInfoUpdated.create({
    is_vip: true,
    vip_level: 10,
  })).finish();
  const ntf = proto.vipInfoUpdated.decode(ntfEncoded);
  assert.equal(ntf.is_vip, true);
  assert.equal(Number(ntf.vip_level), 10);
});
