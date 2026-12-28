/**
 * 牧场每日免费礼包（罐头商城每日福利）回归测试
 *
 * 覆盖：
 * 1. 过滤广告免费商品（ad_id / ad_only）、未完成分享商品（share_id > 0 && share_status !== 2）、过期与非 0 元商品
 * 2. 同时扫描常驻(slot=6)与限时(slot=7)，不被 slot=6 里的广告/分享项误中断
 * 3. 单轮内复用已拉取的商城列表，避免 3 连发 GetMallListBySlotType
 * 4. 商城列表查询全部失败时进入重试冷却，不误判为“今日暂无免费商品”而全天跳过
 * 5. 单个候选失败时隔离错误，不阻断同轮其余真正免费商品领取
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

function mockModule(relPath, exportsObj) {
    const resolved = require.resolve(path.join(SRC, relPath));
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsObj };
}

function loadFreshRoutines({ apiMock, actionsMock, auto = { pasture_daily_benefit: true } }) {
    delete require.cache[require.resolve(path.join(SRC, 'services', 'pasture-routines'))];
    mockModule('models/store', {
        isAutomationOn: k => !!auto[k],
        getAutomation: () => auto,
        getPasturePreferredAnimal: () => 0,
    });
    mockModule('services/pasture-api', {
        BUCKET_NORMAL: 7003,
        BUCKET_ORGANIC: 7004,
        selfGid: () => 10001,
        ...apiMock,
    });
    mockModule('services/pasture-actions', {
        EXPECTED_CODES: new Set(['GOODS_UNAVAILABLE', 'PURCHASE_LIMIT_EXCEEDED']),
        loadRaw: async () => ({ detail: {}, ranches: [], bag: {} }),
        availableOf: () => 0n,
        balanceOf: () => ({ total: 0n, locked: 0n }),
        ...actionsMock,
    });
    mockModule('services/pasture-scene', { inRanchScene: async fn => fn() });
    mockModule('services/daily-events', { recordEvent: () => {} });
    mockModule('utils/network', { getUserState: () => ({ accountId: 'acc-benefit' }) });
    const routines = require(path.join(SRC, 'services', 'pasture-routines'));
    routines.resetRoutineForTests();
    return routines;
}

test('runDailyBenefit：过滤广告与未分享免费商品，跨 slot 6/7 领取真正免费商品且不重复查表', async () => {
    const mallCalls = [];
    const purchased = [];
    const paidPriceBytes = Buffer.from([0x08, 0xEF, 0x07, 0x10, 0x64]); // id=1007, count=100

    const routines = loadFreshRoutines({
        apiMock: {
            getCanMallList: async (slotType) => {
                mallCalls.push(slotType);
                if (slotType === 6) {
                    return {
                        goods: [
                            // 广告免费礼包：必须跳过
                            { goods_id: 2091, is_free: true, ad_id: 9001, ad_only: true },
                            // 未分享的分享免费礼包：必须跳过
                            { goods_id: 2092, is_free: true, share: { share_id: 21, share_status: 1, share_only: true } },
                            // 标价非 0 的异常商品：必须跳过
                            { goods_id: 2093, is_free: true, price: paidPriceBytes },
                            // 真正每日免费礼包
                            { goods_id: 2001, is_free: true, limit: { limit_type: 1, bought_count: 0, limit_count: 1 } },
                        ],
                    };
                }
                return {
                    goods: [
                        // slot 7 已完成分享的可领免费礼包
                        {
                            goods_id: 2099,
                            is_free: false,
                            share: { share_id: 26, share_status: 2, share_only: true },
                            limit: { limit_type: 1, bought_count: 0, limit_count: 1 },
                        },
                    ],
                };
            },
        },
        actionsMock: {
            planAction: async (action, input, raw) => {
                assert.equal(action, 'buyCan');
                assert.ok(raw && raw._canMallLists instanceof Map, '应把本轮商城列表缓存透传给 planAction');
                assert.ok(raw._canMallLists.has(input.slotType));
                return { skipped: false, expected: { signature: `sig-${input.goodsId}` } };
            },
            operate: async (action, input) => {
                assert.equal(action, 'buyCan');
                assert.ok(input.raw && input.raw._canMallLists instanceof Map, '应把商城缓存透传给 operate 避免 3 连查表');
                purchased.push({ goodsId: input.goodsId, slotType: input.slotType });
                return { status: 'confirmed' };
            },
        },
    });

    const claimed = await routines.runDailyBenefit({ detail: {}, ranches: [], bag: {} });
    assert.equal(claimed, 2, '应领取 slot=6 的真正免费礼包 2001 与 slot=7 已分享可领的 2099');
    assert.deepEqual(purchased, [
        { goodsId: 2001, slotType: 6 },
        { goodsId: 2099, slotType: 7 },
    ]);
    assert.deepEqual(mallCalls, [6, 7], '每个槽位只查一次 GetMallListBySlotType');
});

test('runDailyBenefit：商城查询全部失败时不标 done=true，冷却后可重新领取', async () => {
    let failFetch = true;
    const purchased = [];
    const routines = loadFreshRoutines({
        apiMock: {
            getCanMallList: async (slotType) => {
                if (failFetch) throw new Error('请求超时: GetMallListBySlotType');
                if (slotType === 6) {
                    return {
                        goods: [{ goods_id: 2001, is_free: true, limit: { limit_type: 1, bought_count: 0, limit_count: 1 } }],
                    };
                }
                return { goods: [] };
            },
        },
        actionsMock: {
            planAction: async (_a, input) => ({ skipped: false, expected: { signature: `sig-${input.goodsId}` } }),
            operate: async (_a, input) => {
                purchased.push(input.goodsId);
                return { status: 'confirmed' };
            },
        },
    });

    const first = await routines.runDailyBenefit({ detail: {}, ranches: [], bag: {} });
    assert.equal(first, 0);

    // 若之前误标了 done=true，即便重试窗口过去也永远不会再领；验证冷却到期后可成功领取
    const realNow = Date.now;
    try {
        failFetch = false;
        Date.now = () => realNow() + 11 * 60_000;
        const second = await routines.runDailyBenefit({ detail: {}, ranches: [], bag: {} });
        assert.equal(second, 1, '查询失败后应进入重试冷却而非当天永久放弃');
        assert.deepEqual(purchased, [2001]);
    } finally {
        Date.now = realNow;
    }
});

test('runDailyBenefit：单个候选领取失败时隔离容错，不中断其余免费商品领取', async () => {
    const purchased = [];
    const routines = loadFreshRoutines({
        apiMock: {
            getCanMallList: async (slotType) => {
                if (slotType === 6) {
                    return {
                        goods: [
                            { goods_id: 2000, is_free: true, limit: { limit_type: 1, bought_count: 0, limit_count: 1 } },
                            { goods_id: 2001, is_free: true, limit: { limit_type: 1, bought_count: 0, limit_count: 1 } },
                        ],
                    };
                }
                return { goods: [] };
            },
        },
        actionsMock: {
            planAction: async (_a, input) => ({ skipped: false, expected: { signature: `sig-${input.goodsId}` } }),
            operate: async (_a, input) => {
                if (input.goodsId === 2000) {
                    const err = new Error('gamepb.mallpb.MallService.Purchase 错误: code=1031002 商品暂不可购买');
                    err.isServerBusinessError = true;
                    err.code = 1031002;
                    throw err;
                }
                purchased.push(input.goodsId);
                return { status: 'confirmed' };
            },
        },
    });

    const claimed = await routines.runDailyBenefit({ detail: {}, ranches: [], bag: {} });
    assert.equal(claimed, 1, 'goodsId=2000 失败后应继续领取 goodsId=2001');
    assert.deepEqual(purchased, [2001]);
});
