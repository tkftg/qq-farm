const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const { loadProto, types } = require('../src/utils/proto');
const { registerAdminRareShopRoutes } = require('../src/controllers/admin-rare-shop-routes');

function loadRareShopWithMocks({ sendMsgAsync, automation, gold = 500000, diamond = 200 }) {
    const targetPath = require.resolve('../src/services/rare-shop');
    const networkPath = require.resolve('../src/utils/network');
    const storePath = require.resolve('../src/models/store');
    const realWarehousePath = require.resolve('../src/services/warehouse');

    delete require.cache[targetPath];
    const origLoad = Module._load;

    const fakeNetwork = {
        sendMsgAsync,
        getUserState: () => ({ gid: 10001, accountId: '1', gold, diamond }),
    };
    const fakeStore = {
        getAutomation: () => ({ ...automation }),
    };
    const fakeWarehouse = {
        getBag: async () => ({ items: [{ id: 1004, count: diamond }] }),
        getBagItems: bag => bag?.items || [],
    };

    Module._load = function patchedLoad(request, parent, isMain) {
        const resolved = Module._resolveFilename(request, parent, isMain);
        if (resolved === networkPath) return fakeNetwork;
        if (resolved === storePath) return fakeStore;
        if (resolved === realWarehousePath) return fakeWarehouse;
        return origLoad.call(this, request, parent, isMain);
    };

    try {
        return require(targetPath);
    } finally {
        Module._load = origLoad;
    }
}

function encodeRefreshShopInfoReply({ version = 10, slots = [], channels = [], nextRefreshTime = 1800000000 } = {}) {
    return types.RefreshShopInfoReply.encode(
        types.RefreshShopInfoReply.create({
            version,
            slots,
            channels,
            refresh_state: {
                period_new: true,
                remind_unsold: true,
                remind_ad: false,
                next_refresh_time: nextRefreshTime,
                remind_before: false,
            },
            show_intro: false,
            ad_id: 0,
        })
    ).finish();
}

function encodeRefreshShopBuyReply(slotCard) {
    return types.RefreshShopBuyReply.encode(
        types.RefreshShopBuyReply.create({
            card: slotCard,
            get_items: [{ id: slotCard.item_id, count: 1 }],
            cost_items: [{ id: slotCard.cost_item_id, count: slotCard.unit_price }],
            refresh_state: {
                period_new: false,
                remind_unsold: false,
                remind_ad: false,
                next_refresh_time: 1800000000,
            },
        })
    ).finish();
}

function buildApp() {
    const routes = { get: {}, post: {} };
    return {
        app: {
            get: (p, h) => { routes.get[p] = h; },
            post: (p, h) => { routes.post[p] = h; },
        },
        routes,
    };
}

function buildRes() {
    const out = { statusCode: 200, body: undefined };
    const res = {
        status(code) { out.statusCode = code; return res; },
        json(payload) { out.body = payload; return res; },
    };
    return { res, out };
}

test('RefreshShopInfo / Buy / Refresh Proto 编解码往返一致', async () => {
    await loadProto();

    const infoReq = types.RefreshShopInfoRequest.encode(
        types.RefreshShopInfoRequest.create({ shop_id: 8 })
    ).finish();
    assert.equal(Number(types.RefreshShopInfoRequest.decode(infoReq).shop_id), 8);

    const buyReq = types.RefreshShopBuyRequest.encode(
        types.RefreshShopBuyRequest.create({ shop_id: 8, version: 12, slot: 2, item_count: 3 })
    ).finish();
    const buyDec = types.RefreshShopBuyRequest.decode(buyReq);
    assert.equal(Number(buyDec.shop_id), 8);
    assert.equal(buyDec.version, 12);
    assert.equal(buyDec.slot, 2);
    assert.equal(Number(buyDec.item_count), 3);

    const refreshReq = types.RefreshShopRefreshRequest.encode(
        types.RefreshShopRefreshRequest.create({ shop_id: 8, version: 12 })
    ).finish();
    const refreshDec = types.RefreshShopRefreshRequest.decode(refreshReq);
    assert.equal(Number(refreshDec.shop_id), 8);
    assert.equal(refreshDec.version, 12);
});

test('checkAndAutoBuyRareShop 默认自动购买金币种子、跳过钻石且绝不自动钻石刷新', async () => {
    await loadProto();
    const calls = [];

    const goldCard = {
        slot: 0,
        item_id: 20001,
        item_count: 2,
        cost_item_id: 1001,
        unit_price: 1000,
        need: true,
        max_item_count: 2,
        discount: '8折',
    };
    const diamondCard = {
        slot: 1,
        item_id: 20099,
        item_count: 1,
        cost_item_id: 1004,
        unit_price: 50,
        need: false,
        max_item_count: 1,
        discount: '',
    };

    const automation = {
        rare_shop_auto_buy: true,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
    };

    const service = loadRareShopWithMocks({
        automation,
        sendMsgAsync: async (_svc, method, buf) => {
            calls.push(method);
            if (method === 'RefreshShopInfo') {
                return { body: encodeRefreshShopInfoReply({ version: 10, slots: [goldCard, diamondCard] }) };
            }
            if (method === 'RefreshShopBuy') {
                const req = types.RefreshShopBuyRequest.decode(buf);
                assert.equal(req.slot, 0);
                assert.equal(Number(req.item_count), 2);
                return { body: encodeRefreshShopBuyReply({ ...goldCard, item_count: 0 }) };
            }
            throw new Error(`Unexpected RPC: ${method}`);
        },
    });

    const res1 = await service.checkAndAutoBuyRareShop({ force: true, source: 'test' });
    assert.equal(res1.bought.length, 1);
    assert.equal(res1.bought[0].slot, 0);
    assert.equal(res1.bought[0].currencyId, 1001);
    assert.ok(res1.skippedSlots.some(s => s.slot === 1 && s.reason === 'diamond_disabled'));
    assert.equal(calls.includes('RefreshShopRefresh'), false);

    // 开启钻石允许开关后，自动购买可放行钻石槽位，但仍绝不自动触发 RefreshShopRefresh
    const service2 = loadRareShopWithMocks({
        automation: {
            rare_shop_auto_buy: true,
            rare_shop_allow_gold: true,
            rare_shop_allow_diamond: true,
        },
        sendMsgAsync: async (_svc, method, buf) => {
            calls.push(method);
            if (method === 'RefreshShopInfo') {
                return { body: encodeRefreshShopInfoReply({ version: 11, slots: [diamondCard] }) };
            }
            if (method === 'RefreshShopBuy') {
                const req = types.RefreshShopBuyRequest.decode(buf);
                assert.equal(req.slot, 1);
                return { body: encodeRefreshShopBuyReply({ ...diamondCard, item_count: 0 }) };
            }
            throw new Error(`Unexpected RPC: ${method}`);
        },
    });

    const res2 = await service2.checkAndAutoBuyRareShop({ force: true, source: 'test' });
    assert.equal(res2.bought.length, 1);
    assert.equal(res2.bought[0].currencyId, 1004);
    assert.equal(calls.includes('RefreshShopRefresh'), false);
});

test('手动购买钻石商品与钻石刷新未二次确认时抛出 DIAMOND_CONFIRM_REQUIRED', async () => {
    await loadProto();
    const diamondCard = {
        slot: 2,
        item_id: 20099,
        item_count: 1,
        cost_item_id: 1004,
        unit_price: 80,
        need: false,
        max_item_count: 1,
        discount: '',
    };

    const service = loadRareShopWithMocks({
        automation: {},
        sendMsgAsync: async (_svc, method) => {
            if (method === 'RefreshShopInfo') {
                return { body: encodeRefreshShopInfoReply({ version: 15, slots: [diamondCard] }) };
            }
            if (method === 'RefreshShopBuy') {
                return { body: encodeRefreshShopBuyReply({ ...diamondCard, item_count: 0 }) };
            }
            if (method === 'RefreshShopRefresh') {
                return { body: encodeRefreshShopInfoReply({ version: 16, slots: [] }) };
            }
            throw new Error(`Unexpected RPC: ${method}`);
        },
    });

    await assert.rejects(
        () => service.buyRareShopGoods({ slot: 2, count: 1, confirmDiamond: false }),
        err => err.code === 'DIAMOND_CONFIRM_REQUIRED',
    );
    await assert.rejects(
        () => service.refreshRareShopByDiamond({ version: 15, confirmDiamond: false }),
        err => err.code === 'DIAMOND_CONFIRM_REQUIRED',
    );

    const okBuy = await service.buyRareShopGoods({ slot: 2, count: 1, confirmDiamond: true });
    assert.equal(okBuy.getItems.length, 1);

    const okRefresh = await service.refreshRareShopByDiamond({ version: 15, confirmDiamond: true });
    assert.equal(okRefresh.version, 16);
});

test('稀有商店 HTTP 路由鉴权、错误码透传与转发', async () => {
    const { app, routes } = buildApp();
    const calls = [];
    registerAdminRareShopRoutes({
        app,
        provider: {
            getStatus: () => ({ connection: { connected: true } }),
            getRareShop: async (id, force) => { calls.push(['get', id, force]); return { shopId: 8, slots: [] }; },
            buyRareShopGoods: async (id, body) => {
                calls.push(['buy', id, body]);
                if (!body.confirmDiamond) {
                    const err = new Error('需要钻石确认');
                    err.code = 'DIAMOND_CONFIRM_REQUIRED';
                    throw err;
                }
                return { ok: true };
            },
            refreshRareShop: async (id, body) => { calls.push(['refresh', id, body]); return { version: 2 }; },
            runRareShopAutoBuy: async (id) => { calls.push(['runAuto', id]); return { bought: [] }; },
        },
        getAccountIdFromRequest: () => '1',
        canAccessAccount: () => true,
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });

    const rGet = buildRes();
    await routes.get['/api/shop/rare']({ query: { force: '1' } }, rGet.res);
    assert.equal(rGet.out.statusCode, 200);
    assert.deepEqual(calls[0], ['get', '1', true]);

    const rBuyFail = buildRes();
    await routes.post['/api/shop/rare/buy']({ body: { slot: 1, count: 1, confirmDiamond: false } }, rBuyFail.res);
    assert.equal(rBuyFail.out.statusCode, 400);
    assert.equal(rBuyFail.out.body.code, 'DIAMOND_CONFIRM_REQUIRED');

    const rAuto = buildRes();
    await routes.post['/api/shop/rare/run-auto']({ body: {} }, rAuto.res);
    assert.equal(rAuto.out.statusCode, 200);
    assert.deepEqual(calls[2], ['runAuto', '1']);
});

test('IaaRequestAd 编解码往返一致且支持免广告刷新与普通账号中止提示（绝不伪造 ReportAd）', async () => {
    await loadProto();

    const reqBytes = types.IaaRequestAdRequest.encode(
        types.IaaRequestAdRequest.create({ ad_id: 9001, ssv: false })
    ).finish();
    const reqDec = types.IaaRequestAdRequest.decode(reqBytes);
    assert.equal(Number(reqDec.ad_id), 9001);
    assert.equal(reqDec.ssv, false);

    // 1. 免看特权生效（status=2）直接刷新货架
    const rewardedCalls = [];
    const rewardedSvc = loadRareShopWithMocks({
        automation: {},
        sendMsgAsync: async (svc, method) => {
            rewardedCalls.push(`${svc}.${method}`);
            if (method === 'RefreshShopInfo') {
                return {
                    body: types.RefreshShopInfoReply.encode(types.RefreshShopInfoReply.create({
                        version: rewardedCalls.length === 1 ? 10 : 11,
                        slots: [],
                        channels: [{ channel: 1, used: rewardedCalls.length === 1 ? 0 : 1, limit: 2 }],
                        ad_id: 9001,
                    })).finish(),
                };
            }
            if (method === 'RequestAd') {
                return {
                    body: types.IaaRequestAdReply.encode(types.IaaRequestAdReply.create({
                        ad_token: 'tok-1',
                        status: 2,
                    })).finish(),
                };
            }
            throw new Error(`Unexpected RPC: ${svc}.${method}`);
        },
    });
    const okAd = await rewardedSvc.tryRefreshRareShopByAd();
    assert.equal(okAd.refreshed, true);
    assert.equal(okAd.adWatchRequired, false);
    assert.equal(okAd.shop.version, 11);
    assert.equal(rewardedCalls.some(c => c.includes('ReportAd')), false);

    // 2. 普通账号（status=1 PENDING）必须中止并提示，严禁调 ReportAd
    const pendingCalls = [];
    const pendingSvc = loadRareShopWithMocks({
        automation: {},
        sendMsgAsync: async (svc, method) => {
            pendingCalls.push(`${svc}.${method}`);
            if (method === 'RefreshShopInfo') {
                return {
                    body: types.RefreshShopInfoReply.encode(types.RefreshShopInfoReply.create({
                        version: 20,
                        slots: [],
                        channels: [{ channel: 1, used: 0, limit: 1 }],
                        ad_id: 9002,
                    })).finish(),
                };
            }
            if (method === 'RequestAd') {
                return {
                    body: types.IaaRequestAdReply.encode(types.IaaRequestAdReply.create({
                        ad_token: 'tok-pending',
                        status: 1,
                    })).finish(),
                };
            }
            throw new Error(`Unexpected RPC: ${svc}.${method}`);
        },
    });
    const waitAd = await pendingSvc.tryRefreshRareShopByAd();
    assert.equal(waitAd.refreshed, false);
    assert.equal(waitAd.adWatchRequired, true);
    assert.equal(pendingCalls.some(c => c.includes('ReportAd')), false);

    // 3. 广告次数为 0 时直接拦截
    const exhaustedSvc = loadRareShopWithMocks({
        automation: {},
        sendMsgAsync: async (_svc, method) => {
            if (method === 'RefreshShopInfo') {
                return {
                    body: types.RefreshShopInfoReply.encode(types.RefreshShopInfoReply.create({
                        version: 21,
                        channels: [{ channel: 1, used: 1, limit: 1 }],
                        ad_id: 9002,
                    })).finish(),
                };
            }
            throw new Error(`Unexpected RPC: ${method}`);
        },
    });
    await assert.rejects(
        () => exhaustedSvc.tryRefreshRareShopByAd(),
        err => err.code === 'RARE_AD_LIMIT_REACHED',
    );
});

test('稀有商店广告刷新 HTTP 路由转发', async () => {
    const { app, routes } = buildApp();
    let calledId = '';
    registerAdminRareShopRoutes({
        app,
        provider: {
            getStatus: () => ({ connection: { connected: true } }),
            getRareShop: async () => ({}),
            buyRareShopGoods: async () => ({}),
            refreshRareShop: async () => ({}),
            refreshRareShopByAd: async (id) => { calledId = id; return { refreshed: false, adWatchRequired: true }; },
            runRareShopAutoBuy: async () => ({}),
        },
        getAccountIdFromRequest: () => '99',
        canAccessAccount: () => true,
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });
    const { res, out } = buildRes();
    await routes.post['/api/shop/rare/refresh-ad']({ body: {} }, res);
    assert.equal(out.statusCode, 200);
    assert.equal(calledId, '99');
    assert.equal(out.body.data.adWatchRequired, true);
});
