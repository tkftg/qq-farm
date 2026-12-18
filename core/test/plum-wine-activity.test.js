const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadConfigs, getItemById, getItemImageById, getPlantBySeedId } = require('../src/config/gameConfig');
const { loadProto, types } = require('../src/utils/proto');
const activity = require('../src/services/activity');
const {
  PLUM_WINE_ROOT_ACTIVITY_ID,
  PLUM_WINE_SIGNIN_ACTIVITY_ID,
  PLUM_WINE_BREW_ACTIVITY_ID,
  PLUM_WINE_SEED_ITEM_ID,
  PLUM_WINE_FRUIT_ITEM_ID,
  PLUM_WINE_SHARE_ID,
  decodePlumWineGroup,
  getPlumWineActivity,
  operatePlumWine,
  performDailyPlumWineClaimSeed,
  resetPlumWineDailyStateForTest,
} = require('../src/services/plum-wine-activity');
const { getDefaultAccountConfig } = require('../src/models/store');
const { selectUnknownOnlineActivities } = require('../src/controllers/admin-activity-update-routes');

function encodeListReply(endTimeOffsetSec = 86400) {
  const nowSec = Math.floor(Date.now() / 1000);
  return types.ActivityListReply.encode(types.ActivityListReply.create({
    groups: [
      {
        activity: {
          id: PLUM_WINE_ROOT_ACTIVITY_ID,
          parent_id: 0,
          type: 1,
          title: '琼酿换万金',
          start_time: nowSec - 3600,
          end_time: nowSec + endTimeOffsetSec,
          visible: true,
          enabled: true,
          status: 0,
        },
      },
    ],
  })).finish();
}

function encodeGroupReply({ signin = {}, brew = {} } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const tipsPayload = JSON.stringify({
    uid: 'QingMeiActivity',
    tips: { title: '活动说明', txt: ['<b>1. 每日领取黑布林种子</b>', '2. 酿制紫琼酿换取金豆'] },
  });
  return types.PlumWineGetGroupReply.encode(types.PlumWineGetGroupReply.create({
    group: {
      head: {
        activity_id: PLUM_WINE_ROOT_ACTIVITY_ID,
        parent_id: 0,
        type: 1,
        title: '琼酿换万金',
        begin_time: nowSec - 3600,
        end_time: nowSec + 86400,
        visible: true,
        enabled: true,
      },
      children: [
        {
          head: {
            activity_id: PLUM_WINE_SIGNIN_ACTIVITY_ID,
            parent_id: PLUM_WINE_ROOT_ACTIVITY_ID,
            type: 4,
            title: '琼酿换万金',
            begin_time: nowSec - 3600,
            end_time: nowSec + 43200,
            visible: true,
            enabled: true,
          },
          daily_signin: {
            claimed_today: false,
            rewards: [
              {
                id: 77,
                desc: '每日领种子',
                item: [{ id: PLUM_WINE_SEED_ITEM_ID, count: 24 }],
              },
            ],
            ...signin,
          },
        },
        {
          head: {
            activity_id: PLUM_WINE_BREW_ACTIVITY_ID,
            parent_id: PLUM_WINE_ROOT_ACTIVITY_ID,
            type: 12,
            title: '琼酿换万金',
            payload: tipsPayload,
            begin_time: nowSec - 3600,
            end_time: nowSec + 86400,
            visible: true,
            enabled: true,
          },
          double_rewards: {
            total_value: 0,
            step: 0,
            step_count: 3,
            step_multipliers: [],
            step_amounts: [],
            can_claim: false,
            base_multiplier: 100,
            allowed_item_ids: [PLUM_WINE_FRUIT_ITEM_ID],
            share_reward_multiplier: 200,
            reward_item_id: 1005,
            ...brew,
          },
        },
      ],
    },
  })).finish();
}

test.before(async () => {
  loadConfigs();
  await loadProto();
});

test('黑布林静态植物、种子/果实配置、贴图与默认自动领种配置完整有效', () => {
  const plant = getPlantBySeedId(PLUM_WINE_SEED_ITEM_ID);
  assert.ok(plant, '黑布林植物应能按种子 ID 20017 查到');
  assert.equal(plant.id, 1020017);
  assert.equal(plant.name, '黑布林');
  assert.equal(plant.size, 1);
  assert.equal(plant.fruit?.id, PLUM_WINE_FRUIT_ITEM_ID);

  const seedItem = getItemById(PLUM_WINE_SEED_ITEM_ID);
  const fruitItem = getItemById(PLUM_WINE_FRUIT_ITEM_ID);
  assert.equal(seedItem?.name, '黑布林种子');
  assert.equal(fruitItem?.name, '黑布林');
  assert.equal(fruitItem?.cond_sells, '1005:1');

  const seedImg = getItemImageById(PLUM_WINE_SEED_ITEM_ID);
  assert.match(seedImg, /^\/game-config\/seed_images_named\/.+\.png$/);
  const rel = decodeURIComponent(seedImg.replace('/game-config/', ''));
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'src', 'gameConfig', rel)), true);

  const defaults = getDefaultAccountConfig();
  assert.equal(defaults.automation.plum_wine_auto_claim_seed, true);

  const knownIds = Object.entries(activity)
    .filter(([k, v]) => k.endsWith('_ACTIVITY_ID') && Number.isFinite(Number(v)))
    .map(([, v]) => Number(v));
  const unknown = selectUnknownOnlineActivities([
    { id: PLUM_WINE_ROOT_ACTIVITY_ID, title: '琼酿换万金' },
    { id: PLUM_WINE_SIGNIN_ACTIVITY_ID, title: '琼酿换万金' },
    { id: PLUM_WINE_BREW_ACTIVITY_ID, title: '琼酿换万金' },
  ], knownIds);
  assert.deepEqual(unknown, []);
});

test('PlumWineGetGroupReply 正确解码 103 与 108(含 reward_item_id=1005) 并汇总背包原料', async () => {
  const ws = {};
  const decoded = decodePlumWineGroup(encodeGroupReply({
    brew: {
      total_value: 20,
      step: 2,
      step_count: 3,
      step_multipliers: [100, 200],
      step_amounts: [20, 40],
      can_claim: false,
      reward_item_id: 1005,
    },
  }));
  assert.equal(decoded?.dailySignin?.claimed_today, false);
  assert.equal(decoded?.dailySignin?.rewards?.[0]?.id.toString(), '77');
  assert.equal(decoded?.doubleRewards?.reward_item_id.toString(), '1005');

  const snapshot = await getPlumWineActivity({
    isConnected: () => true,
    getWs: () => ws,
    getBag: async () => ({ items: [] }),
    getBagItems: () => [
      { id: PLUM_WINE_SEED_ITEM_ID, uid: 101, count: 16 },
      { id: PLUM_WINE_FRUIT_ITEM_ID, uid: 5001, count: 12 },
      { id: PLUM_WINE_FRUIT_ITEM_ID, uid: 5002, count: 8, is_lock: true },
    ],
    sendMsgAsync: async (_svc, method) => {
      if (method === 'List') return { body: encodeListReply() };
      if (method === 'GetGroup') return { body: encodeGroupReply() };
      throw new Error(`unexpected ${method}`);
    },
  });

  assert.equal(snapshot.dailySignin.claimable, true);
  assert.equal(snapshot.dailySignin.rewardId, 77);
  assert.equal(snapshot.seedInfo.count, 16);
  assert.equal(snapshot.totalMaterialCount, 12);
  assert.equal(snapshot.materials.length, 1);
  assert.equal(snapshot.materials[0].uid, 5001);
  assert.equal(snapshot.brew.rewardItemId, 1005);
  assert.equal(snapshot.brew.rewardItemName, '金豆豆');
});

test('claimSeed 动态传递 reward_id 且 brewAndSell 按 14->15->16(含金豆 awards) 并跳过已开酿的 14', async () => {
  const sentOps = [];
  const fakeSend = async (svc, method, reqBytes) => {
    if (svc === 'gamepb.activitypb.ActivityService' && method === 'List') {
      return { body: encodeListReply() };
    }
    if (svc === 'gamepb.activitypb.ActivityService' && method === 'GetGroup') {
      return { body: encodeGroupReply() };
    }
    if (svc === 'gamepb.sharepb.ShareService' && method === 'CheckCanShare') {
      return { body: types.CheckCanShareReply.encode({ can_share: true }).finish() };
    }
    if (svc === 'gamepb.sharepb.ShareService' && method === 'ReportShare') {
      return { body: types.ReportShareReply.encode({ success: true }).finish() };
    }
    if (svc === 'gamepb.activitypb.ActivityService' && method === 'Operate') {
      const req = types.PlumWineOperateRequest.decode(reqBytes);
      const id = Number(req.id);
      const cmd = Number(req.cmd);
      sentOps.push({ id, cmd, req });
      if (cmd === 4) {
        return {
          body: types.PlumWineOperateReply.encode({
            id,
            cmd,
            daily_signin_claim: { awards: [{ id: PLUM_WINE_SEED_ITEM_ID, count: 24 }] },
          }).finish(),
        };
      }
      if (cmd === 14) {
        return {
          body: types.PlumWineOperateReply.encode({
            id,
            cmd,
            double_rewards_start: { total_value: 20 },
          }).finish(),
        };
      }
      if (cmd === 15) {
        const stepNum = sentOps.filter(x => x.cmd === 15).length;
        return {
          body: types.PlumWineOperateReply.encode({
            id,
            cmd,
            double_rewards_step: {
              step: stepNum,
              step_multiplier: stepNum === 1 ? 200 : 100,
              step_amount: 40,
              finished: stepNum >= 3,
            },
          }).finish(),
        };
      }
      if (cmd === 16) {
        return {
          body: types.PlumWineOperateReply.encode({
            id,
            cmd,
            double_rewards_claim: {
              claim_type: Number(req.double_rewards_claim?.claim_type) || 1,
              reward_gold: 0,
              awards: [{ id: 1005, count: 80 }],
            },
          }).finish(),
        };
      }
    }
    throw new Error(`unexpected ${svc}.${method}`);
  };

  const ws = {};
  const deps = {
    isConnected: () => true,
    getWs: () => ws,
    stepDelayMs: 0,
    getBag: async () => ({ items: [] }),
    getBagItems: () => [{ id: PLUM_WINE_FRUIT_ITEM_ID, uid: 9001, count: 20 }],
    sendMsgAsync: fakeSend,
  };

  const seedRes = await operatePlumWine('claimSeed', {}, deps);
  assert.equal(seedRes.ok, true);
  assert.equal(Number(sentOps[0].req.daily_signin_claim.reward_id), 77);
  assert.equal(seedRes.rewards[0].count, 24);

  const brewRes = await operatePlumWine('brewAndSell', { share: true }, deps);
  assert.equal(brewRes.ok, true);
  assert.equal(brewRes.rewards[0].itemId, 1005);
  assert.equal(brewRes.rewards[0].count, 80);
  assert.deepEqual(sentOps.slice(1).map(x => x.cmd), [14, 15, 15, 15, 16]);

  // 进行中的酿造（step=2, step_count=3, total_value=20）不应再发 cmd=14
  const resumeOps = [];
  const resumeRes = await operatePlumWine('brewAndSell', { share: false }, {
    ...deps,
    sendMsgAsync: async (svc, method, reqBytes) => {
      if (method === 'GetGroup') {
        return {
          body: encodeGroupReply({
            brew: { total_value: 20, step: 2, step_count: 3, can_claim: false, reward_item_id: 1005 },
          }),
        };
      }
      if (method === 'Operate') {
        const req = types.PlumWineOperateRequest.decode(reqBytes);
        resumeOps.push(Number(req.cmd));
      }
      return fakeSend(svc, method, reqBytes);
    },
  });
  assert.equal(resumeRes.ok, true);
  assert.deepEqual(resumeOps, [15, 16]);
});

test('performDailyPlumWineClaimSeed 默认开启、已领跳过、显式关闭跳过', async () => {
  let claimCalls = 0;
  const mockSend = (claimedToday = false) => async (_svc, method, reqBytes) => {
    if (method === 'List') return { body: encodeListReply() };
    if (method === 'GetGroup') return { body: encodeGroupReply({ signin: { claimed_today: claimedToday } }) };
    if (method === 'Operate') {
      const req = types.PlumWineOperateRequest.decode(reqBytes);
      if (Number(req.cmd) === 4) {
        claimCalls += 1;
        return {
          body: types.PlumWineOperateReply.encode({
            id: Number(req.id),
            cmd: 4,
            daily_signin_claim: { awards: [{ id: PLUM_WINE_SEED_ITEM_ID, count: 24 }] },
          }).finish(),
        };
      }
    }
    throw new Error(`unexpected ${method}`);
  };

  const ws = {};
  resetPlumWineDailyStateForTest();
  // 未配置字段时（兼容旧账号）默认视为开启
  const ranDefault = await performDailyPlumWineClaimSeed(true, {
    isConnected: () => true,
    getWs: () => ws,
    getAutomation: () => ({}),
    sendMsgAsync: mockSend(false),
  });
  assert.equal(ranDefault, true);
  assert.equal(claimCalls, 1);

  resetPlumWineDailyStateForTest();
  // 显式关闭时不执行
  const ranOff = await performDailyPlumWineClaimSeed(true, {
    isConnected: () => true,
    getWs: () => ws,
    getAutomation: () => ({ plum_wine_auto_claim_seed: false }),
    sendMsgAsync: mockSend(false),
  });
  assert.equal(ranOff, false);
  assert.equal(claimCalls, 1);

  resetPlumWineDailyStateForTest();
  // 今日已领时不发 Operate
  const ranAlready = await performDailyPlumWineClaimSeed(true, {
    isConnected: () => true,
    getWs: () => ws,
    getAutomation: () => ({ plum_wine_auto_claim_seed: true }),
    sendMsgAsync: mockSend(true),
  });
  assert.equal(ranAlready, false);
  assert.equal(claimCalls, 1);
});

test('新版 ReportShare(share_id=32 + map wireType=2 回包) 与动态 4 步精酿暴击正常结算', async () => {
  const ws = {};
  // 验证 normalizeDoubleRewards 的 remainingSteps 与 shareEstimateAmount
  const snap = await getPlumWineActivity({
    isConnected: () => true,
    getWs: () => ws,
    getBag: async () => ({ items: [] }),
    getBagItems: () => [{ id: PLUM_WINE_FRUIT_ITEM_ID, uid: 7001, count: 10 }],
    sendMsgAsync: async (_svc, method) => {
      if (method === 'List') return { body: encodeListReply() };
      if (method === 'GetGroup') {
        return {
          body: encodeGroupReply({
            brew: {
              total_value: 20,
              step: 2,
              step_count: 4,
              step_multipliers: [100, 150],
              step_amounts: [20, 30],
              can_claim: false,
              share_reward_multiplier: 200,
              reward_item_id: 1005,
            },
          }),
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  });
  assert.equal(snap.brew.remainingSteps, 2);
  assert.equal(snap.brew.shareEstimateAmount, 60);

  // 场景 A：4 步精酿 + 新版 map wireType=2 ReportShareReply + brewAndSell
  let reportedShareId = 0;
  let stepCounter = 0;
  const ops4 = [];
  const res4 = await operatePlumWine('brewAndSell', { share: true }, {
    isConnected: () => true,
    getWs: () => ws,
    stepDelayMs: 0,
    getBag: async () => ({ items: [] }),
    getBagItems: () => [{ id: PLUM_WINE_FRUIT_ITEM_ID, uid: 7002, count: 15 }],
    sendMsgAsync: async (svc, method, reqBytes) => {
      if (svc === 'gamepb.activitypb.ActivityService' && method === 'List') {
        return { body: encodeListReply() };
      }
      if (svc === 'gamepb.activitypb.ActivityService' && method === 'GetGroup') {
        return { body: encodeGroupReply({ brew: { step_count: 4, step: 0, total_value: 0 } }) };
      }
      if (svc === 'gamepb.sharepb.ShareService' && method === 'CheckCanShare') {
        return { body: types.CheckCanShareReply.encode({ can_share: true }).finish() };
      }
      if (svc === 'gamepb.sharepb.ShareService' && method === 'ReportShare') {
        const req = types.PlumWineReportShareRequest.decode(reqBytes);
        reportedShareId = Number(req.share_id);
        // 真实新版 map<int64, ShareInfo> 回包（wireType=2），旧版 bool ReportShareReply 会在此触发解码异常
        return { body: Buffer.from('0a06082012020801', 'hex') };
      }
      if (svc === 'gamepb.activitypb.ActivityService' && method === 'Operate') {
        const req = types.PlumWineOperateRequest.decode(reqBytes);
        const id = Number(req.id);
        const cmd = Number(req.cmd);
        ops4.push({ cmd, claimType: Number(req.double_rewards_claim?.claim_type) || 0 });
        if (cmd === 14) {
          return {
            body: types.PlumWineOperateReply.encode({
              id,
              cmd,
              double_rewards_start: { total_value: 20 },
              activity: {
                head: { activity_id: PLUM_WINE_BREW_ACTIVITY_ID },
                double_rewards: { total_value: 20, step: 0, step_count: 4, share_reward_multiplier: 200 },
              },
            }).finish(),
          };
        }
        if (cmd === 15) {
          stepCounter += 1;
          return {
            body: types.PlumWineOperateReply.encode({
              id,
              cmd,
              double_rewards_step: {
                step: stepCounter,
                step_multiplier: stepCounter % 2 === 1 ? 150 : 100,
                step_amount: stepCounter * 15 + 15,
                finished: stepCounter >= 4,
              },
            }).finish(),
          };
        }
        if (cmd === 16) {
          return {
            body: types.PlumWineOperateReply.encode({
              id,
              cmd,
              double_rewards_claim: {
                claim_type: Number(req.double_rewards_claim?.claim_type) || 1,
                reward_gold: 0,
                awards: [{ id: 1005, count: 150 }],
              },
            }).finish(),
          };
        }
      }
      throw new Error(`unexpected ${svc}.${method}`);
    },
  });
  assert.equal(res4.ok, true);
  assert.equal(reportedShareId, PLUM_WINE_SHARE_ID);
  assert.equal(reportedShareId, 32);
  assert.equal(res4.shared, true);
  assert.equal(res4.claimType, 2);
  assert.equal(res4.boostedCount, 2);
  assert.deepEqual(ops4.map(x => x.cmd), [14, 15, 15, 15, 15, 16]);
  assert.equal(ops4[ops4.length - 1].claimType, 2);

  // 场景 B：已满步状态下 claimReward({ share: true }) 使用新版 ReportShare + claim_type=2
  let claimReportShareId = 0;
  let sentClaimType = 0;
  const claimRes = await operatePlumWine('claimReward', { share: true }, {
    isConnected: () => true,
    getWs: () => ws,
    sendMsgAsync: async (svc, method, reqBytes) => {
      if (svc === 'gamepb.activitypb.ActivityService' && method === 'List') {
        return { body: encodeListReply() };
      }
      if (svc === 'gamepb.activitypb.ActivityService' && method === 'GetGroup') {
        return {
          body: encodeGroupReply({
            brew: {
              total_value: 20,
              step: 4,
              step_count: 4,
              step_multipliers: [150, 100, 150, 100],
              step_amounts: [30, 30, 45, 45],
              can_claim: true,
              share_reward_multiplier: 200,
              reward_item_id: 1005,
            },
          }),
        };
      }
      if (svc === 'gamepb.sharepb.ShareService' && method === 'CheckCanShare') {
        return { body: types.CheckCanShareReply.encode({ can_share: true }).finish() };
      }
      if (svc === 'gamepb.sharepb.ShareService' && method === 'ReportShare') {
        claimReportShareId = Number(types.PlumWineReportShareRequest.decode(reqBytes).share_id);
        return { body: Buffer.from('0a06082012020801', 'hex') };
      }
      if (svc === 'gamepb.activitypb.ActivityService' && method === 'Operate') {
        const req = types.PlumWineOperateRequest.decode(reqBytes);
        sentClaimType = Number(req.double_rewards_claim?.claim_type) || 0;
        return {
          body: types.PlumWineOperateReply.encode({
            id: Number(req.id),
            cmd: Number(req.cmd),
            double_rewards_claim: {
              claim_type: sentClaimType,
              reward_gold: 0,
              awards: [{ id: 1005, count: 90 }],
            },
          }).finish(),
        };
      }
      throw new Error(`unexpected ${svc}.${method}`);
    },
  });
  assert.equal(claimRes.ok, true);
  assert.equal(claimReportShareId, 32);
  assert.equal(sentClaimType, 2);
  assert.equal(claimRes.rewards[0].count, 90);
});
