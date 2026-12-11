const test = require('node:test');
const assert = require('node:assert/strict');

const { registerAdminPetTravelRoutes } = require('../src/controllers/admin-pet-travel-routes');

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

function register(overrides = {}) {
    const { app, routes } = buildApp();
    const calls = [];
    const provider = {
        getPetTravel: async (id, force) => { calls.push(['getPetTravel', id, force]); return { tripId: 1 }; },
        getPetTravelMap: async (id) => { calls.push(['getPetTravelMap', id]); return { cities: [] }; },
        getPetTravelDiaries: async (id, b, l) => { calls.push(['getPetTravelDiaries', id, b, l]); return { diaries: [] }; },
        doPetTravelOp: async (id) => { calls.push(['doPetTravelOp', id]); return { hadWork: true }; },
        petTravelDepart: async (id, body) => { calls.push(['petTravelDepart', id, body]); return { view: {} }; },
        petTravelClaimInitial: async (id) => { calls.push(['petTravelClaimInitial', id]); return { view: {} }; },
        petTravelClaimSettle: async (id) => { calls.push(['petTravelClaimSettle', id]); return { view: {} }; },
        petTravelClaimLetter: async (id, uid) => { calls.push(['petTravelClaimLetter', id, uid]); return { view: {} }; },
        petTravelBuyGoods: async (id, body) => {
            calls.push(['petTravelBuyGoods', id, body]);
            if (body.goodsId === 30004 && body.confirmDiamond !== true) {
                const err = new Error('需要二次确认');
                err.business = true;
                err.code = 'DIAMOND_CONFIRM_REQUIRED';
                throw err;
            }
            return { getItems: [] };
        },
        ...(overrides.provider || {}),
    };
    registerAdminPetTravelRoutes({
        app,
        provider,
        getAccountIdFromRequest: overrides.getAccountIdFromRequest || (() => '1'),
        canAccessAccount: overrides.canAccessAccount || (() => true),
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });
    return { routes, calls };
}

test('注册全部宠物旅行读写路由并正确鉴权转发', async () => {
    const { routes, calls } = register();
    assert.ok(routes.get['/api/pet-travel']);
    assert.ok(routes.get['/api/pet-travel/map']);
    assert.ok(routes.get['/api/pet-travel/diaries']);
    assert.ok(routes.post['/api/pet-travel/operate']);
    assert.ok(routes.post['/api/pet-travel/depart']);
    assert.ok(routes.post['/api/pet-travel/claim-initial']);
    assert.ok(routes.post['/api/pet-travel/claim-settle']);
    assert.ok(routes.post['/api/pet-travel/claim-letter']);
    assert.ok(routes.post['/api/pet-travel/buy']);

    const { res, out } = buildRes();
    await routes.get['/api/pet-travel']({ query: { force: '1' } }, res);
    assert.equal(out.statusCode, 200);
    assert.equal(out.body.ok, true);
    assert.deepEqual(calls[0], ['getPetTravel', '1', true]);
});

test('POST /api/pet-travel/buy 钻石未确认返回 400 + DIAMOND_CONFIRM_REQUIRED', async () => {
    const { routes, calls } = register();
    const r1 = buildRes();
    await routes.post['/api/pet-travel/buy']({ body: { goodsId: 30004, num: 1, confirmDiamond: false } }, r1.res);
    assert.equal(r1.out.statusCode, 400);
    assert.equal(r1.out.body.ok, false);
    assert.equal(r1.out.body.code, 'DIAMOND_CONFIRM_REQUIRED');

    const r2 = buildRes();
    await routes.post['/api/pet-travel/buy']({ body: { goodsId: 30004, num: 1, confirmDiamond: true } }, r2.res);
    assert.equal(r2.out.statusCode, 200);
    assert.equal(r2.out.body.ok, true);
    assert.equal(calls.length, 2);
});

test('缺 accountId 返回 400，无权访问返回 403', async () => {
    const missing = register({ getAccountIdFromRequest: () => null });
    const r1 = buildRes();
    await missing.routes.get['/api/pet-travel']({ query: {} }, r1.res);
    assert.equal(r1.out.statusCode, 400);

    const denied = register({ canAccessAccount: () => false });
    const r2 = buildRes();
    await denied.routes.get['/api/pet-travel']({ query: {} }, r2.res);
    assert.equal(r2.out.statusCode, 403);
});
