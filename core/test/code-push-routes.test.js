const assert = require('node:assert/strict');
const test = require('node:test');

const { registerAdminCodePushRoutes } = require('../src/controllers/admin-code-push-routes');

function createHarness({ accounts = [], initialConfig = null } = {}) {
  const routes = new Map();
  let storedCodePushConfig = initialConfig || {
    enabled: false,
    token: '',
    defaultAccountId: '',
    syncClientVersion: true,
  };
  let storedSystemConfig = {
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.17.0.3_20261116',
    platform: 'qq',
    os: 'iOS',
  };
  const runtimeUpdates = [];
  const restarted = [];
  const started = [];
  const accountLogs = [];
  const patchedAccounts = [];
  const runningSet = new Set(accounts.filter(a => a.running).map(a => String(a.id)));

  const fakeApp = {
    get: (p, ...handlers) => routes.set(`GET ${p}`, handlers),
    post: (p, ...handlers) => routes.set(`POST ${p}`, handlers),
  };

  const fakeStore = {
    getCodePushConfig: () => ({ ...storedCodePushConfig }),
    setCodePushConfig: (patch) => {
      let nextToken = storedCodePushConfig.token;
      if (patch.clearToken === true) nextToken = '';
      else if (patch.token !== undefined && patch.token !== null && String(patch.token).trim() !== '') {
        nextToken = String(patch.token).trim();
      }
      storedCodePushConfig = {
        enabled: patch.enabled === undefined ? storedCodePushConfig.enabled : patch.enabled === true,
        token: nextToken,
        defaultAccountId: patch.defaultAccountId === undefined
          ? storedCodePushConfig.defaultAccountId
          : String(patch.defaultAccountId || '').trim(),
        syncClientVersion: patch.syncClientVersion === undefined
          ? storedCodePushConfig.syncClientVersion
          : patch.syncClientVersion !== false,
      };
      return { ...storedCodePushConfig };
    },
    getSystemConfig: () => ({ ...storedSystemConfig }),
    setSystemConfig: (next) => {
      storedSystemConfig = { ...next };
      return { ...storedSystemConfig };
    },
  };

  const fakeProvider = {
    getAccounts: () => ({ accounts: accounts.map(a => ({ ...a })) }),
    isAccountRunning: id => runningSet.has(String(id)),
    restartAccount: id => restarted.push(String(id)),
    startAccount: async (id) => {
      started.push(String(id));
      runningSet.add(String(id));
    },
    addAccountLog: (type, msg, accountId, accountName) => {
      accountLogs.push({ type, msg, accountId, accountName });
    },
  };

  registerAdminCodePushRoutes({
    app: fakeApp,
    provider: fakeProvider,
    store: fakeStore,
    addOrUpdateAccount: (patch) => {
      patchedAccounts.push(patch);
      const hit = accounts.find(a => String(a.id) === String(patch.id));
      if (hit) Object.assign(hit, patch);
      return { accounts };
    },
    findAccountByRef: (list, ref) => list.find(a => String(a.id) === String(ref) || a.name === ref || String(a.uin) === String(ref)) || null,
    resolveAccountReference: (ref) => {
      const hit = accounts.find(a => String(a.id) === String(ref) || a.name === ref);
      return hit ? String(hit.id) : '';
    },
    updateRuntimeConfig: cfg => runtimeUpdates.push(cfg),
    requireAdminRole: (req, res, next) => {
      if (req.headers['x-role'] === 'user') return res.status(403).json({ ok: false, error: 'forbidden' });
      return next();
    },
    logger: { info: () => {}, warn: () => {} },
  });

  async function invoke(key, req = {}) {
    const handlers = routes.get(key);
    assert.ok(handlers, `route ${key} missing`);
    const out = { statusCode: 200, body: null };
    const res = {
      status(code) { out.statusCode = code; return this; },
      json(payload) { out.body = payload; return this; },
    };
    let idx = 0;
    const runNext = async () => {
      if (idx >= handlers.length) return;
      const fn = handlers[idx++];
      if (fn.length >= 3) {
        let calledNext = false;
        await fn(req, res, async () => { calledNext = true; });
        if (calledNext) await runNext();
      } else {
        await fn(req, res);
      }
    };
    await runNext();
    return out;
  }

  return {
    invoke,
    restarted,
    started,
    accountLogs,
    patchedAccounts,
    runtimeUpdates,
    getSystemConfig: () => storedSystemConfig,
  };
}

test('管理员配置脱敏读取、密钥轮换与未启用拒绝', async () => {
  const h = createHarness({
    accounts: [{ id: '1', name: '主号', platform: 'qq', running: true }],
  });

  // 默认未启用时调用 /api/public/code-push 返回 403
  const disabledRes = await h.invoke('POST /api/public/code-push', {
    headers: { 'x-push-token': 'any-token' },
    ip: '10.0.0.1',
    body: { code: 'TEST_CODE_1' },
  });
  assert.equal(disabledRes.statusCode, 403);

  // 轮换生成 48 位密钥并返回明文，同时 GET 接口仅返回掩码
  const rotateRes = await h.invoke('POST /api/admin/code-push-config', {
    headers: {},
    body: { enabled: true, defaultAccountId: '1', rotateToken: true },
  });
  assert.equal(rotateRes.statusCode, 200);
  assert.equal(rotateRes.body.ok, true);
  assert.match(rotateRes.body.generatedToken, /^[0-9a-f]{48}$/);
  assert.equal(rotateRes.body.data.tokenConfigured, true);
  assert.equal(rotateRes.body.data.token, undefined);

  const getRes = await h.invoke('GET /api/admin/code-push-config', { headers: {} });
  assert.equal(getRes.statusCode, 200);
  assert.equal(getRes.body.data.enabled, true);
  assert.equal(getRes.body.data.tokenConfigured, true);
  assert.ok(getRes.body.data.tokenMasked.includes('****'));
  assert.equal(getRes.body.data.token, undefined);
});

test('推 Code 接口鉴权失败返回 401，连续失败超限返回 429', async () => {
  const h = createHarness({
    accounts: [{ id: '1', name: '主号', platform: 'qq', running: true }],
    initialConfig: {
      enabled: true,
      token: 'secret_push_token_123456',
      defaultAccountId: '1',
      syncClientVersion: true,
    },
  });

  for (let i = 0; i < 20; i += 1) {
    const r = await h.invoke('POST /api/public/code-push', {
      headers: { 'x-push-token': 'wrong-token' },
      ip: '192.168.1.99',
      body: { code: 'ABC123' },
    });
    assert.equal(r.statusCode, 401);
  }

  const limited = await h.invoke('POST /api/public/code-push', {
    headers: { 'x-push-token': 'secret_push_token_123456' },
    ip: '192.168.1.99',
    body: { code: 'ABC123' },
  });
  assert.equal(limited.statusCode, 429);
});

test('推送官方 gatewayUrl 重启在线账号、同步版本并 15 秒内去重；离线账号推送裸 code 自动拉起', async () => {
  const h = createHarness({
    accounts: [
      { id: '1', name: 'QQ在线号', platform: 'qq', running: true },
      { id: '2', name: '微信离线号', platform: 'wx', running: false },
    ],
    initialConfig: {
      enabled: true,
      token: 'secret_push_token_123456',
      defaultAccountId: '',
      syncClientVersion: true,
    },
  });

  // 未指定目标账号且存在两个账号时返回 400 防止误改
  const ambiguous = await h.invoke('POST /api/public/code-push', {
    headers: { authorization: 'Bearer secret_push_token_123456' },
    ip: '10.0.0.2',
    body: { code: 'CODE_MULTI_TEST' },
  });
  assert.equal(ambiguous.statusCode, 400);

  // 推送带 ver 的完整 QQ 网关 URL：更新账号1 + 重启 + 同步版本
  const push1 = await h.invoke('POST /api/public/code-push', {
    headers: { 'x-push-token': 'secret_push_token_123456' },
    ip: '10.0.0.2',
    body: {
      accountId: '1',
      gatewayUrl: 'wss://gate-obt.nqf.qq.com/prod/ws?platform=qq&ver=1.18.0.1_20261201&code=FRESH_QQ_CODE_001',
      source: 'lsposed-com.tencent.mobileqq',
    },
  });
  assert.equal(push1.statusCode, 200);
  assert.equal(push1.body.ok, true);
  assert.equal(push1.body.action, 'restarted');
  assert.equal(push1.body.deduplicated, false);
  assert.equal(push1.body.clientVersionUpdated, true);
  assert.equal(h.getSystemConfig().clientVersion, '1.18.0.1_20261201');
  assert.equal(h.runtimeUpdates.length, 1);
  assert.deepEqual(h.restarted, ['1']);
  assert.equal(h.patchedAccounts[0].code, 'FRESH_QQ_CODE_001');

  // 15 秒内重复推送同一 code：命中去重不重复重启
  const dedup = await h.invoke('POST /api/public/code-push', {
    headers: { 'x-push-token': 'secret_push_token_123456' },
    ip: '10.0.0.2',
    body: {
      accountId: '1',
      gatewayUrl: 'wss://gate-obt.nqf.qq.com/prod/ws?platform=qq&ver=1.18.0.1_20261201&code=FRESH_QQ_CODE_001',
    },
  });
  assert.equal(dedup.statusCode, 200);
  assert.equal(dedup.body.deduplicated, true);
  assert.deepEqual(h.restarted, ['1']);

  // 离线账号推送裸 code（利用 platform='wx' 恰好唯一定位到账号2）：自动 startAccount
  const push2 = await h.invoke('POST /api/public/code-push', {
    headers: { 'x-push-token': 'secret_push_token_123456' },
    ip: '10.0.0.2',
    body: {
      code: 'FRESH_WX_CODE_999',
      platform: 'wx',
      source: 'frida',
    },
  });
  assert.equal(push2.statusCode, 200);
  assert.equal(push2.body.accountId, '2');
  assert.equal(push2.body.action, 'started');
  assert.deepEqual(h.started, ['2']);
  assert.equal(h.accountLogs.length, 2);
});
