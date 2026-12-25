const test = require('node:test');
const assert = require('node:assert/strict');

const { loadProto, types } = require('../src/utils/proto');

test('dog skill gift protobuf preserves pending count and claimed item', async () => {
  await loadProto();
  const info = types.GetDogInfoReply.decode(types.GetDogInfoReply.encode({
    pending_gift_count: 3
  }).finish());
  assert.equal(Number(info.pending_gift_count), 3);

  const claim = types.ClaimSkillGiftsReply.decode(types.ClaimSkillGiftsReply.encode({
    rewards: [{ id: 101351, count: 3 }],
    claimed_count: 3
  }).finish());
  assert.equal(Number(claim.rewards[0].id), 101351);
  assert.equal(Number(claim.claimed_count), 3);
});

function mockModule(filename, exports) {
  return { id: filename, filename, loaded: true, exports };
}

test('dog gift claim uses the dedicated RPC once for concurrent callers', async () => {
  const servicePath = require.resolve('../src/services/dog-skill-gifts');
  const configPath = require.resolve('../src/config/gameConfig');
  const networkPath = require.resolve('../src/utils/network');
  const protoPath = require.resolve('../src/utils/proto');
  const utilsPath = require.resolve('../src/utils/utils');
  const loggerPath = require.resolve('../src/services/logger');
  const paths = [configPath, networkPath, protoPath, utilsPath, loggerPath];
  const previous = new Map(paths.map(path => [path, require.cache[path]]));
  const calls = [];
  const messageType = reply => ({
    create: value => value,
    encode: () => ({ finish: () => Buffer.alloc(0) }),
    decode: () => reply
  });

  require.cache[configPath] = mockModule(configPath, {
    getItemById: id => Number(id) === 101351 ? { name: '同气连枝礼包' } : null
  });
  require.cache[networkPath] = mockModule(networkPath, {
    sendMsgAsync: async (_service, method) => {
      calls.push(method);
      await new Promise(resolve => setImmediate(resolve));
      return { body: Buffer.alloc(0) };
    }
  });
  require.cache[protoPath] = mockModule(protoPath, {
    types: {
      GetDogInfoRequest: messageType({}),
      GetDogInfoReply: { decode: () => ({ pending_gift_count: 2 }) },
      ClaimSkillGiftsRequest: messageType({}),
      ClaimSkillGiftsReply: { decode: () => ({ rewards: [{ id: 101351, count: 7 }], compensated_items: [{ id: 1002, count: 10 }], pending_gift_count: 1, claimed_count: 2 }) }
    }
  });
  require.cache[utilsPath] = mockModule(utilsPath, { toNum: value => Number(value) || 0 });
  require.cache[loggerPath] = mockModule(loggerPath, {
    createModuleLogger: () => ({ info() {}, warn() {}, error() {}, debug() {} })
  });

  delete require.cache[servicePath];
  try {
    const service = require('../src/services/dog-skill-gifts');
    const [first, second] = await Promise.all([
      service.checkAndClaimDogSkillGifts(),
      service.checkAndClaimDogSkillGifts()
    ]);
    assert.equal(first.claimed, 2);
    assert.equal(first.pending, 1);
    assert.equal(first.items.length, 2);
    assert.deepEqual(second, first);
    assert.deepEqual(calls, ['GetDogInfo', 'ClaimSkillGifts']);
  } finally {
    delete require.cache[servicePath];
    for (const path of paths) {
      if (previous.get(path)) require.cache[path] = previous.get(path);
      else delete require.cache[path];
    }
  }
});

test('面板狗信息读取合并并发并复用 60 秒缓存，领取后失效', async () => {
  const servicePath = require.resolve('../src/services/dog-skill-gifts');
  const configPath = require.resolve('../src/config/gameConfig');
  const networkPath = require.resolve('../src/utils/network');
  const protoPath = require.resolve('../src/utils/proto');
  const utilsPath = require.resolve('../src/utils/utils');
  const loggerPath = require.resolve('../src/services/logger');
  const paths = [configPath, networkPath, protoPath, utilsPath, loggerPath];
  const previous = new Map(paths.map(path => [path, require.cache[path]]));
  const calls = [];
  const replies = [
    { pending_gift_count: 2 },
    { pending_gift_count: 5 },
  ];
  const messageType = reply => ({
    create: value => value,
    encode: () => ({ finish: () => Buffer.alloc(0) }),
    decode: () => reply
  });

  require.cache[configPath] = mockModule(configPath, { getItemById: () => null });
  require.cache[networkPath] = mockModule(networkPath, {
    sendMsgAsync: async (_service, method) => {
      calls.push(method);
      return { body: Buffer.alloc(0) };
    }
  });
  require.cache[protoPath] = mockModule(protoPath, {
    types: {
      GetDogInfoRequest: messageType({}),
      GetDogInfoReply: { decode: () => replies[Math.min(calls.length - 1, replies.length - 1)] },
      ClaimSkillGiftsRequest: messageType({}),
      ClaimSkillGiftsReply: { decode: () => ({ rewards: [], claimed_count: 0 }) }
    }
  });
  require.cache[utilsPath] = mockModule(utilsPath, { toNum: value => Number(value) || 0 });
  require.cache[loggerPath] = mockModule(loggerPath, {
    createModuleLogger: () => ({ info() {}, warn() {}, error() {}, debug() {} })
  });

  delete require.cache[servicePath];
  try {
    const service = require('../src/services/dog-skill-gifts');
    // 并发合并 + 缓存命中
    const [first, concurrent] = await Promise.all([
      service.getDogInfoForPanel(),
      service.getDogInfoForPanel()
    ]);
    assert.equal(service.getPendingGiftCount(first), 2);
    assert.deepEqual(concurrent, first);
    assert.equal(service.getPendingGiftCount(await service.getDogInfoForPanel()), 2);
    assert.deepEqual(calls, ['GetDogInfo']);

    // 领取后失效，下一次面板读取拿到新值
    service.invalidatePanelDogInfoCache();
    assert.equal(service.getPendingGiftCount(await service.getDogInfoForPanel()), 5);
    assert.deepEqual(calls, ['GetDogInfo', 'GetDogInfo']);

    // 领取路径内部仍走无缓存 getDogInfo
    await service.checkAndClaimDogSkillGifts();
    assert.deepEqual(calls, ['GetDogInfo', 'GetDogInfo', 'GetDogInfo', 'ClaimSkillGifts']);
  } finally {
    delete require.cache[servicePath];
    for (const path of paths) {
      if (previous.get(path)) require.cache[path] = previous.get(path);
      else delete require.cache[path];
    }
  }
});

test('自家看家犬自动续狗粮：余粮低于 1 小时补 1 份最短存粮，充足或无狗时跳过', async () => {
  const servicePath = require.resolve('../src/services/dog-skill-gifts');
  const configPath = require.resolve('../src/config/gameConfig');
  const networkPath = require.resolve('../src/utils/network');
  const protoPath = require.resolve('../src/utils/proto');
  const utilsPath = require.resolve('../src/utils/utils');
  const loggerPath = require.resolve('../src/services/logger');
  const storePath = require.resolve('../src/models/store');
  const warehousePath = require.resolve('../src/services/warehouse');
  const paths = [configPath, networkPath, protoPath, utilsPath, loggerPath, storePath, warehousePath];
  const previous = new Map(paths.map(p => [p, require.cache[p]]));
  const calls = [];
  let dogState = {
    current_deployed_dog_id: 90031,
    food_last_sec: 1800,
    max_food_last_sec: 86400,
    foods: [
      { id: 5002, duration: 14400, count: 3 },
      { id: 5001, duration: 3600, count: 2 },
    ],
  };
  const messageType = reply => ({
    create: value => value,
    encode: value => ({ finish: () => Buffer.from(JSON.stringify(value)) }),
    decode: () => reply,
  });

  require.cache[configPath] = mockModule(configPath, {
    getItemById: id => ({ name: Number(id) === 5001 ? '普通狗粮' : '高级狗粮' }),
    getItemImageById: () => '',
  });
  require.cache[storePath] = mockModule(storePath, {
    isAutomationOn: k => k === 'dog_auto_feed',
  });
  require.cache[warehousePath] = mockModule(warehousePath, {
    invalidatePanelBagCache: () => {},
  });
  require.cache[networkPath] = mockModule(networkPath, {
    sendMsgAsync: async (_svc, method, payload) => {
      calls.push({ method, payload: payload?.length ? JSON.parse(payload.toString()) : null });
      return { body: Buffer.alloc(0) };
    },
  });
  require.cache[protoPath] = mockModule(protoPath, {
    types: {
      GetDogInfoRequest: messageType({}),
      GetDogInfoReply: { decode: () => dogState },
      DogAddFoodRequest: messageType({}),
      DogAddFoodReply: { decode: () => ({ food_last_sec: 5400 }) },
    },
  });
  require.cache[utilsPath] = mockModule(utilsPath, { toNum: v => Number(v) || 0, toLong: v => Number(v) || 0 });
  require.cache[loggerPath] = mockModule(loggerPath, {
    createModuleLogger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
  });

  delete require.cache[servicePath];
  try {
    const service = require('../src/services/dog-skill-gifts');
    service.resetAutoFeedStateForTest();
    const r1 = await service.checkAndAutoFeedOwnDog({ force: true });
    assert.equal(r1.fed, true);
    assert.equal(r1.foodId, 5001);
    assert.equal(r1.foodLastSec, 5400);
    assert.deepEqual(calls.map(c => c.method), ['GetDogInfo', 'AddFood']);
    assert.equal(calls[1].payload.food_id, 5001);
    assert.equal(calls[1].payload.count, 1);

    // 余粮充足时不补
    calls.length = 0;
    dogState = { ...dogState, food_last_sec: 7200 };
    const r2 = await service.checkAndAutoFeedOwnDog({ force: true });
    assert.equal(r2.fed, false);
    assert.equal(r2.reason, 'sufficient');
    assert.deepEqual(calls.map(c => c.method), ['GetDogInfo']);

    // 无看家犬时不补
    dogState = { ...dogState, current_deployed_dog_id: 0, food_last_sec: 0 };
    const r3 = await service.checkAndAutoFeedOwnDog({ force: true });
    assert.equal(r3.fed, false);
    assert.equal(r3.reason, 'no_deployed_dog');
  } finally {
    delete require.cache[servicePath];
    for (const p of paths) {
      if (previous.get(p)) require.cache[p] = previous.get(p);
      else delete require.cache[p];
    }
  }
});
