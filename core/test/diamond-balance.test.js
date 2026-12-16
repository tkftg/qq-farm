const assert = require('node:assert/strict');
const test = require('node:test');
const { createDiamondBalance } = require('../src/services/diamond-balance');
const { types, loadProto } = require('../src/utils/proto');

test.before(loadProto);

function fixture(sendMsgAsync) {
    const state = { diamond: null };
    const warnings = [];
    const updates = [];
    const wallet = createDiamondBalance({
        state, types, sendMsgAsync,
        onChange: () => updates.push(state.diamond),
        warn: text => warnings.push(text),
    });
    return { wallet, state, warnings, updates };
}

// 独立构造线上的字段编号，避免编码与解码同时写错仍通过。
const reply360 = { body: Buffer.from('0a0508e8021001', 'hex') };
const notifyZero = Buffer.from('0a00120133', 'hex');

test('登录与商城使用官方 reason，读取 balance 而非 gen_balance，刷新合并限频', async () => {
    const calls = [];
    const { wallet, state, updates } = fixture(async (service, method, body) => {
        calls.push([service, method, Buffer.from(body).toString('hex')]);
        return reply360;
    });
    await wallet.login(1);
    assert.equal(state.diamond, 360);
    await Promise.all([wallet.refresh(), wallet.refresh()]);
    await wallet.refresh();
    assert.deepEqual(calls, [
        ['gamepb.paypb.PayService', 'GetRechargeInfo', '0a0131'],
        ['gamepb.paypb.PayService', 'GetRechargeInfo', '0a064d616c6c5549'],
    ]);
    wallet.notify(notifyZero);
    assert.deepEqual(updates, [360, 0]);
});

test('未同步、查询失败和 info 缺失都不产生假零，切换账号清空旧值', async () => {
    const { wallet, state, warnings } = fixture(async () => { throw new Error('timeout'); });
    await wallet.login(1);
    assert.equal(state.diamond, null);
    wallet.notify(reply360.body);
    await wallet.refresh();
    wallet.notify(Buffer.alloc(0));
    assert.equal(state.diamond, 360);
    await wallet.login(1);
    assert.equal(state.diamond, 360);
    await wallet.login(2);
    assert.equal(state.diamond, null);
    assert.equal(warnings.length, 4);
});

test('旧查询和旧账号的返回不能覆盖更新的推送', async () => {
    const replies = [];
    const { wallet, state } = fixture(() => new Promise(resolve => replies.push(resolve)));
    const first = wallet.login(1);
    wallet.notify(notifyZero);
    replies[0](reply360);
    await first;
    assert.equal(state.diamond, 0);
    const old = wallet.refresh();
    const current = wallet.login(2);
    replies[1](reply360);
    await old;
    assert.equal(state.diamond, null);
    replies[2]({ body: Buffer.alloc(0) });
    await current;
    assert.equal(state.diamond, null);
});

test('商城响应使用查询后的余额，零余额也要保留', async () => {
    const { registerAdminMallRoutes } = require('../src/controllers/admin-mall-routes');
    const { getStats } = require('../src/services/stats');
    const state = { diamond: null };
    let handler;
    let response;
    const provider = {
        getStatus: () => getStats({}, state, true, {}),
        getMallGoods: async () => [],
    };
    registerAdminMallRoutes({
        app: { get: (path, fn) => { if (path === '/api/shop/mall') handler = fn; }, post() {} },
        provider, canAccessAccount: () => true, getAccountIdFromRequest: () => '1',
    });
    for (const value of [null, 360, 0]) {
        provider.getMallGoods = async () => { state.diamond = value; return []; };
        await handler({}, { json: result => { response = result; } });
        assert.equal(response.userDiamond, value);
        assert.equal(provider.getStatus().status.diamond, value);
    }
});
