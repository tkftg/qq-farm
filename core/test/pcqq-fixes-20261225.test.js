const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

function mockModule(relPath, exports) {
  const id = require.resolve(path.join(SRC, relPath));
  const prev = require.cache[id];
  require.cache[id] = { id, filename: id, loaded: true, exports };
  return () => {
    if (prev) require.cache[id] = prev;
    else delete require.cache[id];
  };
}

test('默认客户端版本已同步至 PC QQ 1.18.3.29_20261223', () => {
  const { getDefaultSystemConfig } = require(path.join(SRC, 'config', 'config'));
  assert.equal(getDefaultSystemConfig().clientVersion, '1.18.3.29_20261223');
});

test('雪乡活动 ID 2026122204/2026122205 均纳入活动巡检已知 ID 列表', () => {
  const snow = require(path.join(SRC, 'services', 'snow-village-activity'));
  const activity = require(path.join(SRC, 'services', 'activity'));
  assert.equal(snow.SNOW_VILLAGE_SHARE_ACTIVITY_ID, 2026122204);
  assert.equal(snow.SNOW_VILLAGE_DROP_ACTIVITY_ID, 2026122205);
  assert.equal(activity.SNOW_VILLAGE_DROP_ACTIVITY_ID, 2026122205);
  assert.ok(activity.SNOW_VILLAGE_KNOWN_ACTIVITY_IDS.includes(2026122204));
  assert.ok(activity.SNOW_VILLAGE_KNOWN_ACTIVITY_IDS.includes(2026122205));
});

test('邮箱批量领取遇单封道具上限（1003003）降级逐封领取跳过受限邮件', async () => {
  const emailPath = require.resolve(path.join(SRC, 'services', 'email'));
  const claimedSingle = [];
  const restoreNet = mockModule('utils/network', {
    getUserState: () => ({ globalSceneId: 1 }),
    sendMsgAsync: async (_svc, method, raw) => {
      const { types } = require(path.join(SRC, 'utils', 'proto'));
      if (method === 'GetEmailList') {
        const req = types.GetEmailListRequest.decode(raw);
        if (Number(req.box_type) === 1) {
          return {
            body: types.GetEmailListReply.encode({
              emails: [
                { id: 'm1', has_reward: true, is_read: false },
                { id: 'm2', has_reward: true, is_read: false },
              ],
            }).finish(),
          };
        }
        return { body: types.GetEmailListReply.encode({ emails: [] }).finish() };
      }
      if (method === 'BatchClaimEmail') {
        throw new Error('gamepb.emailpb.EmailService.BatchClaimEmail 错误: code=1003003 化肥礼包拥有数量已达到上限');
      }
      if (method === 'ClaimEmail') {
        const req = types.ClaimEmailRequest.decode(raw);
        claimedSingle.push(req.email_id);
        if (req.email_id === 'm1') {
          throw new Error('gamepb.emailpb.EmailService.ClaimEmail 错误: code=1003003 化肥礼包拥有数量已达到上限');
        }
        return {
          body: types.ClaimEmailReply.encode({
            items: [{ id: 1001, count: 500 }],
          }).finish(),
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  });
  const restoreLog = mockModule('utils/utils', {
    log: () => {},
    toNum: v => Number(v) || 0,
  });

  try {
    const { loadProto } = require(path.join(SRC, 'utils', 'proto'));
    await loadProto();
    delete require.cache[emailPath];
    const email = require(emailPath);
    email.resetEmailStateForTest();
    const res = await email.checkAndClaimEmails(true);
    assert.deepEqual(claimedSingle, ['m1', 'm2']);
    assert.equal(res.claimed, 1);
    assert.equal(res.skippedByLimit, 1);
  } finally {
    delete require.cache[emailPath];
    restoreNet();
    restoreLog();
  }
});

test('图鉴自动领奖同时领取普通作物(type=1)与变异图鉴(type=2)', async () => {
  const taskPath = require.resolve(path.join(SRC, 'services', 'task'));
  const calledTypes = [];
  const restoreIllus = mockModule('services/illustrated', {
    claimAllRewardsV2: async (type) => {
      calledTypes.push(type);
      return type === 2
        ? { items: [{ id: 1001, count: 1000 }], claimed_level_ids: [3] }
        : { items: [], claimed_level_ids: [] };
    },
  });
  const restoreStats = mockModule('services/stats', { recordOperation: () => {} });
  const restoreUtils = mockModule('utils/utils', {
    log: () => {},
    logWarn: () => {},
    toNum: v => Number(v) || 0,
    toTimeSec: v => Number(v) || 0,
    getServerTimeSec: () => 0,
    sleep: async () => {},
  });
  try {
    delete require.cache[taskPath];
    const task = require(taskPath);
    const ok = await task.checkAndClaimIllustratedRewards();
    assert.equal(ok, true);
    assert.deepEqual(calledTypes, [1, 2]);
  } finally {
    delete require.cache[taskPath];
    restoreIllus();
    restoreStats();
    restoreUtils();
  }
});
