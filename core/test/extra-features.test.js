/**
 * 7 大扩展官方功能单元测试：
 * ① 成就奖励（AchieveService）
 * ② 二十四节气 V2（SolarTermsV2Service）
 * ③ 天气状态与天气采集瓶（WeatherService + ActivityService.Operate cmd=9/10）
 * ④ 兑换码（GiftCodeService）
 * ⑤ 订单系统（OrderService）
 * ⑥ 看家犬扩展（喂好友狗 / 守护日志）& 密友自动审批安全边界
 * ⑦ 留言板（msgboardpb.MsgBoardService）
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadProto, types } = require('../src/utils/proto');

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

function clearModule(relPath) {
    delete require.cache[require.resolve(path.join(SRC, relPath))];
}

test('proto loads all 7 new official schemas and message types', async () => {
    await loadProto();
    for (const name of [
        'AchieveGetScopeViewRequest',
        'AchieveGetScopeViewReply',
        'AchieveClaimGoalRewardRequest',
        'AchieveClaimScopeLevelRequest',
        'SolarTermsGetSolarTermsV2Request',
        'SolarTermsGetSolarTermsV2Reply',
        'SolarTermsClaimSolarTermsV2Request',
        'SolarTermsAnswerSolarTermsRequest',
        'SolarTermsClaimSolarSeasonRequest',
        'WeatherGetWeatherStatusRequest',
        'WeatherGetWeatherStatusReply',
        'WeatherWeatherLotteryOperateRequest',
        'WeatherWeatherLotteryOperateReply',
        'GiftCodeRedeemGiftCodeRequest',
        'OrderGetOrderPanelRequest',
        'OrderGetOrderPanelReply',
        'OrderSubmitOrderRequest',
        'OrderRefreshOrderRequest',
        'MsgBoardGetMessageListRequest',
        'MsgBoardPostMessageRequest',
        'MsgBoardLikeEntryRequest',
        'MsgBoardPinEntryRequest',
        'GetFriendFeedInfoRequest',
        'FeedFriendDogRequest',
        'GetProtectLogsRequest',
    ]) {
        assert.ok(types[name], `missing proto type ${name}`);
    }
});

test('achieve service claims goals and scope levels in order', async () => {
    await loadProto();
    const protobuf = require('protobufjs/minimal');
    const calls = [];
    let goalsClaimed = false;
    let levelClaimed = false;

    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        getUserState: () => ({ gid: 1001 }),
        sendMsgAsync: async (svc, method, payload) => {
            calls.push(`${svc}.${method}`);
            if (svc === 'gamepb.seasonpb.SeasonService' && method === 'GetSeasonInfo') {
                const inner = protobuf.Writer.create()
                    .uint32(8).int64(2026120100)
                    .uint32(18).string('冬季赛季')
                    .finish();
                const body = protobuf.Writer.create()
                    .uint32(10).bytes(inner)
                    .finish();
                return { body };
            }
            if (svc === 'gamepb.achievepb.AchieveService' && method === 'GetScopeView') {
                const req = types.AchieveGetScopeViewRequest.decode(payload);
                assert.equal(Number(req.scope_kind), 1);
                assert.equal(Number(req.scope_id), 2026120100);
                const body = types.AchieveGetScopeViewReply.encode(types.AchieveGetScopeViewReply.create({
                    scope: {
                        scope_kind: 1,
                        scope_id: 2026120100,
                        current_level: goalsClaimed ? 2 : 1,
                        current_exp: goalsClaimed ? 200 : 80,
                        next_level_need: 300,
                        claimed_level: levelClaimed ? 2 : 0,
                        goals: [{
                            goal_id: 11,
                            progress: 10,
                            total_progress: 10,
                            claimed: goalsClaimed,
                            scope_exp: 120,
                            desc: '收获 10 次作物',
                        }],
                        levels: [{
                            level: 1,
                            need_exp: 100,
                            claimed: levelClaimed,
                            rewards: [{ id: 1001, count: 500 }],
                        }],
                    },
                })).finish();
                return { body };
            }
            if (method === 'ClaimGoalReward') {
                goalsClaimed = true;
                const body = types.AchieveClaimGoalRewardReply.encode(types.AchieveClaimGoalRewardReply.create({
                    scope_exp_gained: 120,
                    scope_level_before: 1,
                    scope_level_after: 2,
                })).finish();
                return { body };
            }
            if (method === 'ClaimScopeLevel') {
                levelClaimed = true;
                const body = types.AchieveClaimScopeLevelReply.encode(types.AchieveClaimScopeLevelReply.create({
                    awards: [{ id: 1001, count: 500 }],
                })).finish();
                return { body };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const restoreStore = mockModule('models/store', {
        isAutomationOn: (k) => k === 'achieve_auto_claim',
    });

    try {
        clearModule('services/achieve');
        const achieve = require('../src/services/achieve');
        const res = await achieve.checkAndClaimAchieveRewards();
        assert.equal(res.ok, true);
        assert.equal(res.claimedGoals, 1);
        assert.equal(res.claimedLevels, 1);
        assert.equal(res.expGained, 120);
        assert.ok(calls.includes('gamepb.achievepb.AchieveService.ClaimGoalReward'));
        assert.ok(calls.includes('gamepb.achievepb.AchieveService.ClaimScopeLevel'));
    } finally {
        restoreNet();
        restoreStore();
        clearModule('services/achieve');
    }
});

test('solar terms v2 claims direct gifts, season gifts, and answers quiz', async () => {
    await loadProto();
    const calls = [];

    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        sendMsgAsync: async (svc, method, payload) => {
            calls.push(`${svc}.${method}`);
            assert.equal(svc, 'gamepb.solartermspb.SolarTermsV2Service');
            if (method === 'GetSolarTermsV2') {
                const body = types.SolarTermsGetSolarTermsV2Reply.encode(types.SolarTermsGetSolarTermsV2Reply.create({
                    server_time: 1798000000,
                    default_event_id: 406,
                    events: [{
                        id: 406,
                        window_status: 2,
                        rewards: [{ id: 1001, count: 888 }],
                        question_rewards: [{ id: 1002, count: 20 }],
                        direct_claimed: false,
                        quiz_claimed: false,
                    }],
                    seasons: [{
                        id: 4,
                        lit_count: 6,
                        total_count: 6,
                        reward_claimable: true,
                        reward_claimed: false,
                        rewards: [{ id: 1004, count: 10 }],
                        current: true,
                    }],
                })).finish();
                return { body };
            }
            if (method === 'ClaimSolarTermsV2') {
                const body = types.SolarTermsClaimSolarTermsV2Reply.encode(types.SolarTermsClaimSolarTermsV2Reply.create({
                    rewards: [{ id: 1001, count: 888 }],
                })).finish();
                return { body };
            }
            if (method === 'ClaimSolarSeason') {
                const body = types.SolarTermsClaimSolarSeasonReply.encode(types.SolarTermsClaimSolarSeasonReply.create({
                    rewards: [{ id: 1004, count: 10 }],
                })).finish();
                return { body };
            }
            if (method === 'AnswerSolarTerms') {
                const req = types.SolarTermsAnswerSolarTermsRequest.decode(payload);
                assert.equal(Number(req.id), 406);
                assert.equal(Number(req.option_index), 0);
                const body = types.SolarTermsAnswerSolarTermsReply.encode(types.SolarTermsAnswerSolarTermsReply.create({
                    correct: true,
                    rewards: [{ id: 1002, count: 20 }],
                })).finish();
                return { body };
            }
            throw new Error(`unexpected ${method}`);
        },
    });
    const restoreStore = mockModule('models/store', {
        isAutomationOn: () => true,
    });

    try {
        clearModule('services/solar-terms-v2');
        const solar = require('../src/services/solar-terms-v2');
        const ov = await solar.getSolarTermsV2Overview({ force: true });
        assert.equal(ov.events[0].name, '冬至');
        assert.match(ov.events[0].question, /冬至/);
        assert.equal(ov.events[0].options.length, 4);
        assert.equal(ov.events[0].options[0].label, 'A.汤圆');
        assert.equal(ov.events[0].recommendedAnswerIndex, 0);

        const allRes = await solar.claimAllSolarTermsV2Rewards({ silent: true });
        assert.equal(allRes.claimedEvents, 1);
        assert.equal(allRes.answeredQuizzes, 1);
        assert.equal(allRes.claimedSeasons, 1);
        await assert.rejects(solar.answerSolarTermsV2(999999, 0), /未收录/);
        await assert.rejects(solar.answerSolarTermsV2(406, 4), /答案选项/);
        const quizRes = await solar.answerSolarTermsV2(406, 0);
        assert.equal(quizRes.correct, true);
        assert.equal(quizRes.rewards.length, 1);
    } finally {
        restoreNet();
        restoreStore();
        clearModule('services/solar-terms-v2');
    }
});

test('weather service reads status and draws weather bottle via ActivityService.Operate cmd=9', async () => {
    await loadProto();
    const calls = [];
    let canCollect = true;
    let active = true;

    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        getUserState: () => ({ gid: 88888 }),
        sendMsgAsync: async (svc, method, payload) => {
            calls.push(`${svc}.${method}`);
            if (svc === 'gamepb.weatherpb.WeatherService' && method === 'GetWeatherStatus') {
                const body = types.WeatherGetWeatherStatusReply.encode(types.WeatherGetWeatherStatusReply.create({
                    status: { weather_type: 1, is_active: true, can_collect: canCollect, begin_time: 100, end_time: 9999999999 },
                })).finish();
                return { body };
            }
            if (svc === 'gamepb.activitypb.ActivityService' && method === 'List') {
                const body = types.ActivityListReply.encode(types.ActivityListReply.create({
                    groups: [{ children: [
                        { activity: { id: 2026070303, title: '天气采集瓶', end_time: 123 } },
                        { activity: { id: 2026122401, title: '天气采集瓶', enabled: active } },
                    ] }],
                })).finish();
                return { body };
            }
            if (svc === 'gamepb.activitypb.ActivityService' && method === 'Operate') {
                const req = types.WeatherWeatherLotteryOperateRequest.decode(payload);
                assert.equal(Number(req.id), 2026122401);
                assert.equal(Number(req.cmd), 9);
                assert.equal(Number(req.lottery_draw.free_count), 1);
                assert.equal(Number(req.lottery_draw.host_gid), 88888);
                const body = types.WeatherWeatherLotteryOperateReply.encode(types.WeatherWeatherLotteryOperateReply.create({
                    id: 2026122401,
                    cmd: 9,
                    lottery_draw: {
                        total_rewards: [{ id: 5002, count: 3 }],
                        error_code: 0,
                    },
                })).finish();
                return { body };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const restoreStore = mockModule('models/store', { isAutomationOn: () => true });
    const restoreWh = mockModule('services/warehouse', {
        getBagForPanel: async () => ({}),
        getBagItems: () => [{ id: 5001, count: 5 }],
        invalidatePanelBagCache: () => {},
    });

    try {
        clearModule('services/weather');
        const weather = require('../src/services/weather');
        const res = await weather.checkAndAutoCollectWeather();
        assert.equal(res.ok, true);
        assert.equal(res.rewards[0].id, 5002);
        assert.equal(res.rewards[0].count, 3);
        canCollect = false;
        await assert.rejects(weather.drawWeatherBottle(), /不可免费采集/);
        await assert.rejects(weather.drawWeatherBottle({ activityId: 2026070303 }), /活动已变化/);
        active = false;
        await assert.rejects(weather.drawWeatherBottle({ freeCount: 0, paidCount: 1 }), /没有开放/);
        assert.equal(calls.filter(x => x.endsWith('.Operate')).length, 1);
    } finally {
        restoreNet();
        restoreStore();
        restoreWh();
        clearModule('services/weather');
    }
});

test('giftcode, order, dog friend feed, and msgboard services use exact official services and payloads', async () => {
    await loadProto();
    const seen = [];

    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        getUserState: () => ({ gid: 9001 }),
        sendMsgAsync: async (svc, method, payload) => {
            seen.push(`${svc}.${method}`);
            if (svc === 'gamepb.giftcode.GiftCodeService' && method === 'RedeemGiftCode') {
                const req = types.GiftCodeRedeemGiftCodeRequest.decode(payload);
                assert.equal(req.code, 'QQFARM2026');
                return { body: Buffer.alloc(0) };
            }
            if (svc === 'gamepb.orderpb.OrderService' && method === 'GetOrderPanel') {
                const body = types.OrderGetOrderPanelReply.encode(types.OrderGetOrderPanelReply.create({
                    panel: {
                        board_level: 3,
                        submit_quota: 5,
                        submit_limit: 10,
                        refresh_quota: 3,
                        refresh_limit: 5,
                        slots: [{
                            slot_index: 1,
                            instance_id: 'ord-1',
                            order_quality: 3,
                            submit_state: 1,
                            req_items: [{ id: 40001, count: 5 }],
                            reward_items: [{ id: 1001, count: 1200 }],
                        }],
                    },
                })).finish();
                return { body };
            }
            if (svc === 'gamepb.orderpb.OrderService' && method === 'SubmitOrder') {
                const req = types.OrderSubmitOrderRequest.decode(payload);
                assert.equal(req.slot_index, 1);
                assert.equal(req.instance_id, 'ord-1');
                const body = types.OrderSubmitOrderReply.encode(types.OrderSubmitOrderReply.create({
                    rewards: [{ id: 1001, count: 1200 }],
                    submit_quota: 4,
                })).finish();
                return { body };
            }
            if (svc === 'gamepb.dogpb.DogService' && method === 'FeedFriendDog') {
                const req = types.FeedFriendDogRequest.decode(payload);
                assert.equal(Number(req.host_gid), 77777);
                assert.equal(req.fill, true);
                assert.ok(req.request_id.length > 0);
                const body = types.FeedFriendDogReply.encode(types.FeedFriendDogReply.create({
                    feed_days: 2,
                    food_last_sec: 172800,
                    granted_items: [{ id: 1001, count: 300 }],
                })).finish();
                return { body };
            }
            if (svc === 'msgboardpb.MsgBoardService' && method === 'PostMessage') {
                const req = types.MsgBoardPostMessageRequest.decode(payload);
                assert.equal(Number(req.owner_gid), 9001);
                assert.equal(Number(req.author_gid), 9001);
                assert.equal(req.content, '欢迎来偷菜');
                assert.equal(req.visibility, 1);
                const body = types.MsgBoardPostMessageResponse.encode(types.MsgBoardPostMessageResponse.create({
                    message: { id: 'm1', gid: 9001, author_gid: 9001, content: '欢迎来偷菜', visibility: 1 },
                })).finish();
                return { body };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const restoreStore = mockModule('models/store', { isAutomationOn: () => true });
    const restoreWh = mockModule('services/warehouse', { invalidatePanelBagCache: () => {} });

    try {
        clearModule('services/giftcode');
        clearModule('services/order');
        clearModule('services/dog-skill-gifts');
        clearModule('services/msgboard');

        const giftcode = require('../src/services/giftcode');
        const order = require('../src/services/order');
        const dog = require('../src/services/dog-skill-gifts');
        const msgboard = require('../src/services/msgboard');

        const gRes = await giftcode.redeemGiftCode('  QQFARM2026 ');
        assert.equal(gRes.ok, true);
        assert.equal(giftcode.getGiftCodeHistory().length, 1);

        const oPanel = await order.getOrderPanel({ force: true });
        assert.equal(oPanel.submittableCount, 1);
        const oSub = await order.submitOrder(1, 'ord-1');
        assert.equal(oSub.ok, true);
        assert.equal(oSub.submitQuota, 4);

        const dFeed = await dog.feedFriendDog(77777, { fill: true });
        assert.equal(dFeed.ok, true);
        assert.equal(dFeed.feedDays, 2);

        const mPost = await msgboard.postMessage({ content: '欢迎来偷菜', visibility: 1 });
        assert.equal(mPost.ok, true);
        assert.equal(mPost.message.id, 'm1');

        assert.ok(seen.includes('msgboardpb.MsgBoardService.PostMessage'));
    } finally {
        restoreNet();
        restoreStore();
        restoreWh();
        clearModule('services/giftcode');
        clearModule('services/order');
        clearModule('services/dog-skill-gifts');
        clearModule('services/msgboard');
    }
});
