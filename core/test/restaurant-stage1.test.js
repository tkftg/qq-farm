/**
 * 餐厅第一阶段回归测试：
 * - restaurantpb.proto 加载与核心消息编解码
 * - restaurant-api RPC 封装（global_scene_id=3 / slot 8·9 / share_id=204 / scene_id=3）
 * - restaurant-analyzer 状态分析与只读面板视图
 * - restaurant-orchestrator 零成本高频日常自动化、未开通退避与商城安全过滤
 * - admin-restaurant-routes 路由鉴权、参数校验与分发
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

const captured = [];
let sendHandler = null;
const mockAuto = {
    restaurant: true,
    restaurant_orders: true,
    restaurant_clean: true,
    restaurant_wage: true,
    restaurant_daily_benefit: true,
    restaurant_share: true,
    restaurant_task: true,
};

function installMocks() {
    const networkId = require.resolve(path.join(SRC, 'utils', 'network'));
    require.cache[networkId] = {
        id: networkId,
        filename: networkId,
        loaded: true,
        exports: {
            getUserState: () => ({ gid: 1284168173, accountId: 'acc-rst-1' }),
            isConnected: () => true,
            sendMsgAsync: async (service, method, payload) => {
                const buf = Buffer.from(payload);
                captured.push({ service, method, payload: buf });
                if (sendHandler) return sendHandler(service, method, buf);
                return { body: Buffer.alloc(0) };
            },
        },
    };
    const storeId = require.resolve(path.join(SRC, 'models', 'store'));
    require.cache[storeId] = {
        id: storeId,
        filename: storeId,
        loaded: true,
        exports: {
            getAutomation: () => mockAuto,
            isAutomationOn: k => !!mockAuto[k],
        },
    };
    const eventsId = require.resolve(path.join(SRC, 'services', 'daily-events'));
    require.cache[eventsId] = {
        id: eventsId,
        filename: eventsId,
        loaded: true,
        exports: { recordEvent: () => {} },
    };
}

installMocks();

const { loadProto, types } = require(path.join(SRC, 'utils', 'proto'));
const api = require(path.join(SRC, 'services', 'restaurant-api'));
const analyzer = require(path.join(SRC, 'services', 'restaurant-analyzer'));
const orchestrator = require(path.join(SRC, 'services', 'restaurant-orchestrator'));
const { registerAdminRestaurantRoutes } = require(path.join(SRC, 'controllers', 'admin-restaurant-routes'));

test.before(async () => {
    await loadProto();
});

test.beforeEach(() => {
    captured.length = 0;
    sendHandler = null;
    orchestrator.resetRestaurantStateForTests();
    for (const k of Object.keys(mockAuto)) mockAuto[k] = true;
});

function buildSampleRestaurant(nowMs) {
    return {
        status: api.RESTAURANT_STATUS.CREATED,
        profile: { name: '老赵饭馆', level: 6, exp: 320, created_at: 1798000000, character_id: 2 },
        dish_slots: {
            main_slot: [
                { slot_id: 1, unlocked: true, slot_type: 1, dish_id: 3001, remaining: 40, capacity: 100 },
                { slot_id: 2, unlocked: true, slot_type: 1, dish_id: 3002, remaining: 0, capacity: 100 },
            ],
            side_slot: [
                { slot_id: 101, unlocked: true, slot_type: 2, dish_id: 4001, remaining: 10, capacity: 80 },
            ],
        },
        open_orders: [
            { order_id: 901, place_id: 1, main_dish_id: 3001, checkout_at_ms: nowMs - 5000 },
            { order_id: 902, place_id: 2, main_dish_id: 3001, checkout_at_ms: nowMs + 60_000 },
        ],
        score: { total_score: 1280, decor_level: 4, next_decor_level_score: 1500 },
        business_forecast: { coin_per_hour: 4800, exp_per_hour: 1200, orders_per_hour: 32 },
        staffs: [
            { staff_id: 11, employment_id: 501, job: 1, profile: { gid: 20001, name: '大厨张三' } },
        ],
        social: {
            trashes: [{ trash_id: 701, placer_gid: 20002 }],
            social_items: [{ instance_id: 801, item_id: 6001, placer_gid: 20003 }],
            can_clean_trash: true,
        },
    };
}

test('餐厅协议与分析器：正确解码餐厅全量快照并识别可结算订单、垃圾与低库存槽位', () => {
    const nowMs = Date.now();
    const encoded = types.RestaurantGetRestaurantReply.encode(
        types.RestaurantGetRestaurantReply.create({ restaurant: buildSampleRestaurant(nowMs) })
    ).finish();
    const decoded = types.RestaurantGetRestaurantReply.decode(encoded);
    const analysis = analyzer.analyzeRestaurant(decoded.restaurant, {}, nowMs);

    assert.equal(analysis.created, true);
    assert.equal(analysis.profile.name, '老赵饭馆');
    assert.equal(analysis.profile.level, 6);
    assert.deepEqual(analysis.readyOrderIds, [901]);
    assert.equal(analysis.orders.openCount, 2);
    assert.deepEqual(analysis.trashIds, [701]);
    assert.deepEqual(analysis.socialItemIds, [801]);
    assert.equal(analysis.dishSlots.soldOutCount, 1);
    assert.equal(analysis.dishSlots.lowStockCount, 2);
    assert.equal(analysis.hasWork, true);

    const view = analyzer.buildPanelView(analysis, orchestrator.getRestaurantDailyState());
    assert.equal(view.available, true);
    assert.equal(view.created, true);
    assert.equal(view.orders.readyCount, 1);
    assert.equal(view.social.trashCount, 1);
});

test('餐厅第一阶段编排：一次巡查完成订单结算、清理、领薪、免费礼包（过滤广告/未分享）、每日分享与任务领取', async () => {
    const nowMs = Date.now();
    const freeGoodsBytes = types.MallGoods.encode(types.MallGoods.create({
        goods_id: 8001,
        name: '餐厅每日免费礼包',
        is_free: true,
        limit: types.PurchaseLimit.encode(types.PurchaseLimit.create({
            limit_type: 1,
            bought_count: 0,
            limit_count: 1,
        })).finish(),
    })).finish();
    const adGoodsBytes = types.MallGoods.encode(types.MallGoods.create({
        goods_id: 8002,
        name: '广告免费礼包',
        is_free: true,
        ad_id: 99,
        ad_only: true,
    })).finish();

    const purchasedIds = [];
    sendHandler = (service, method, payload) => {
        if (method === 'GetRestaurant') {
            return {
                body: types.RestaurantGetRestaurantReply.encode(
                    types.RestaurantGetRestaurantReply.create({ restaurant: buildSampleRestaurant(nowMs) })
                ).finish(),
            };
        }
        if (method === 'ProcessOrders') {
            const req = types.RestaurantProcessOrdersRequest.decode(payload);
            assert.deepEqual(req.checkout_order_ids.map(Number), [901]);
            return {
                body: types.RestaurantProcessOrdersReply.encode(
                    types.RestaurantProcessOrdersReply.create({
                        receipts: [{ order_id: 901, place_id: 1, main_dish_id: 3001, coin: 150, exp: 40 }],
                    })
                ).finish(),
            };
        }
        if (method === 'CleanTrash') {
            return {
                body: types.RestaurantCleanTrashReply.encode(
                    types.RestaurantCleanTrashReply.create({ cleaned_count: 1 })
                ).finish(),
            };
        }
        if (method === 'CleanSocialItems') {
            return {
                body: types.RestaurantCleanSocialItemsReply.encode(
                    types.RestaurantCleanSocialItemsReply.create({ cleaned_count: 1 })
                ).finish(),
            };
        }
        if (method === 'GetEmployOverview') {
            return {
                body: types.RestaurantGetEmployOverviewResponse.encode(
                    types.RestaurantGetEmployOverviewResponse.create({
                        employee_state: {
                            history: [{ employment_id: 601, status: api.EMPLOYMENT_STATE.UNCLAIMED, settled_wage: 500 }],
                        },
                    })
                ).finish(),
            };
        }
        if (method === 'ClaimWage') {
            return {
                body: types.RestaurantClaimWageResponse.encode(
                    types.RestaurantClaimWageResponse.create({
                        employment_ids: [601],
                        wage: { id: 1034, count: 500 },
                    })
                ).finish(),
            };
        }
        if (method === 'GetEmploymentRecords') {
            return {
                body: types.RestaurantGetEmploymentRecordsResponse.encode(
                    types.RestaurantGetEmploymentRecordsResponse.create({
                        records: [{
                            employment_id: 701,
                            claimed_at: 0,
                            claimable_rewards: [{ id: 1034, count: 200 }],
                        }],
                    })
                ).finish(),
            };
        }
        if (method === 'ClaimEmploymentReward') {
            return {
                body: types.RestaurantClaimEmploymentRewardResponse.encode(
                    types.RestaurantClaimEmploymentRewardResponse.create({
                        employment_ids: [701],
                        rewards: [{ id: 1034, count: 200 }],
                    })
                ).finish(),
            };
        }
        if (method === 'GetMallListBySlotType') {
            const req = types.GetMallListBySlotTypeRequest.decode(payload);
            assert.equal(req.global_scene_id, 3);
            const list = req.slot_type === 8 ? [adGoodsBytes, freeGoodsBytes] : [];
            return {
                body: types.GetMallListBySlotTypeResponse.encode(
                    types.GetMallListBySlotTypeResponse.create({ goods_list: list })
                ).finish(),
            };
        }
        if (method === 'Purchase') {
            const req = types.PurchaseRequest.decode(payload);
            purchasedIds.push(Number(req.goods_id));
            return {
                body: types.PurchaseResponse.encode(
                    types.PurchaseResponse.create({ goods_id: req.goods_id, success: true })
                ).finish(),
            };
        }
        if (method === 'CheckCanShare') {
            return {
                body: types.CheckCanShareReply.encode(types.CheckCanShareReply.create({ can_share: true })).finish(),
            };
        }
        if (method === 'ReportShare') {
            const req = types.RanchReportShareRequest.decode(payload);
            assert.equal(Number(req.share_id), 204);
            return { body: Buffer.alloc(0) };
        }
        if (method === 'ClaimShareReward') {
            return { body: Buffer.alloc(0) };
        }
        if (method === 'TaskInfo') {
            const req = types.TaskInfoRequest.decode(payload);
            assert.equal(Number(req.scene_id), 3);
            return {
                body: types.TaskInfoReply.encode(types.TaskInfoReply.create({
                    task_info: {
                        daily_tasks: [{ id: 9001, is_unlocked: true, is_claimed: false, progress: 1, total_progress: 1 }],
                    },
                })).finish(),
            };
        }
        if (method === 'ClaimTaskReward') {
            return { body: Buffer.alloc(0) };
        }
        return { body: Buffer.alloc(0) };
    };

    const res = await orchestrator.runRestaurantOperation('all');
    assert.equal(res.hadWork, true);
    assert.deepEqual(res.actions, [
        'checkout_orders',
        'clean',
        'claim_wage',
        'daily_benefit',
        'daily_share',
        'claim_tasks',
    ]);
    assert.deepEqual(purchasedIds, [8001], '只应领取真正免费礼包 8001，广告礼包 8002 必须跳过');
    assert.equal(orchestrator.getRestaurantDailyState().benefit.done, true);
    assert.equal(orchestrator.getRestaurantDailyState().share.done, true);
});

test('餐厅未开通（1054003）：自动进入 60 分钟退避，不每轮重复刷接口', async () => {
    let getCalls = 0;
    sendHandler = (_service, method) => {
        if (method === 'GetRestaurant') {
            getCalls += 1;
            const err = new Error('gamepb.restaurantpb.RestaurantService.GetRestaurant 错误: code=1054003 RestaurantNotCreated');
            err.isServerBusinessError = true;
            err.code = 1054003;
            throw err;
        }
        return { body: Buffer.alloc(0) };
    };

    const first = await orchestrator.runRestaurantOperation('all');
    assert.equal(first.unavailable, true);
    const second = await orchestrator.runRestaurantOperation('all');
    assert.equal(second.skipped, 'backoff');
    assert.equal(getCalls, 1, '进入退避后不应再发 GetRestaurant');
});

test('餐厅管理路由：鉴权、非法 op 拦截与正常转发', async () => {
    const routes = new Map();
    const fakeApp = {
        get: (p, h) => routes.set(`GET ${p}`, h),
        post: (p, h) => routes.set(`POST ${p}`, h),
    };
    const calls = [];
    registerAdminRestaurantRoutes({
        app: fakeApp,
        provider: {
            getRestaurant: async (id) => ({ available: true, created: true, accountId: id }),
            doRestaurantOp: async (id, op) => {
                calls.push([id, op]);
                return { hadWork: true, actions: ['checkout_orders'] };
            },
        },
        getAccountIdFromRequest: (req) => req.accountId || '',
        canAccessAccount: (_req, id) => id !== 'forbidden',
        sendProviderError: (res, err) => { res.status(500).json({ ok: false, error: err.message }); },
    });

    const runRoute = async (key, req) => {
        const out = { statusCode: 200, body: null };
        const res = {
            status(code) { out.statusCode = code; return this; },
            json(payload) { out.body = payload; return this; },
        };
        await routes.get(key)(req, res);
        return out;
    };

    const missing = await runRoute('GET /api/restaurant', {});
    assert.equal(missing.statusCode, 400);

    const denied = await runRoute('GET /api/restaurant', { accountId: 'forbidden' });
    assert.equal(denied.statusCode, 403);

    const okGet = await runRoute('GET /api/restaurant', { accountId: 'acc-1' });
    assert.equal(okGet.statusCode, 200);
    assert.equal(okGet.body.ok, true);

    const badOp = await runRoute('POST /api/restaurant/operate', { accountId: 'acc-1', body: { op: 'invalid_op' } });
    assert.equal(badOp.statusCode, 400);

    const okOp = await runRoute('POST /api/restaurant/operate', { accountId: 'acc-1', body: { op: 'orders' } });
    assert.equal(okOp.statusCode, 200);
    assert.deepEqual(calls, [['acc-1', 'orders']]);
});
