const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-mengka-'));
process.env.FARM_DATA_DIR = dataDir;

const store = require('../src/models/store');
const mengka = require('../src/services/mengka-qq-login');
const { registerAdminMengkaRoutes } = require('../src/controllers/admin-mengka-routes');
const { createAutoCodeRefreshService } = require('../src/runtime/auto-code-refresh');

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

function mockFetchSequence(handlers) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ url, method: init.method, headers: init.headers, body });
    const handler = handlers.shift();
    if (!handler) throw new Error(`Unexpected fetch call: ${url}`);
    const res = typeof handler === 'function' ? handler({ url, init, body }) : handler;
    const status = res.status ?? 200;
    const payload = res.json !== undefined ? JSON.stringify(res.json) : String(res.text || '');
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => payload,
    };
  };
  return { fetchImpl, calls };
}

function createFakeApp() {
  const routes = new Map();
  return {
    get(routePath, ...handlers) {
      routes.set(`GET ${routePath}`, handlers);
    },
    post(routePath, ...handlers) {
      routes.set(`POST ${routePath}`, handlers);
    },
    async invoke(method, routePath, { body = {}, currentUser = null } = {}) {
      const handlers = routes.get(`${method} ${routePath}`);
      if (!handlers) throw new Error(`Route not found: ${method} ${routePath}`);
      let statusCode = 200;
      let responseBody = null;
      let finished = false;
      const req = { body, currentUser, headers: {} };
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          finished = true;
          return this;
        },
      };
      for (const fn of handlers) {
        if (finished) break;
        let nextCalled = false;
        const result = fn(req, res, () => {
          nextCalled = true;
        });
        if (result && typeof result.then === 'function') {
          await result;
        }
        if (finished || !nextCalled) break;
      }
      return { statusCode, body: responseBody };
    },
  };
}

test('normalizeMengkaApiBase 规范化地址并剔除误填的 /api 后缀', () => {
  assert.equal(mengka.normalizeMengkaApiBase('http://127.0.0.1:7878/'), 'http://127.0.0.1:7878');
  assert.equal(mengka.normalizeMengkaApiBase('http://127.0.0.1:7878/api/'), 'http://127.0.0.1:7878');
  assert.equal(mengka.normalizeMengkaApiBase('https://mk.example.com/sub/api'), 'https://mk.example.com/sub');
  assert.throws(() => mengka.normalizeMengkaApiBase('ftp://127.0.0.1:7878'));
  assert.throws(() => mengka.normalizeMengkaApiBase('http://user:pass@127.0.0.1:7878'));
});

test('listFarmEligibleAccounts 排除官方机器人并保留 protocol_id=0 且在线优先', async () => {
  const { fetchImpl, calls } = mockFetchSequence([
    {
      json: {
        ok: true,
        data: [
          {
            self_id: 102000001,
            nickname: '官方机器人',
            online: true,
            protocol: { id: 9, platform: 'OfficialBot', type: 'WebSocket', version: 'v2' },
          },
          {
            self_id: 22222222,
            nickname: '离线Android',
            online: false,
            protocol: { id: 0, platform: 'Android', type: 'Phone', version: '9.3.95' },
          },
          {
            self_id: 11111111,
            nickname: '在线Linux',
            online: true,
            level: 30,
            protocol: { id: 2, platform: 'PC', type: 'Linux', version: '3.2.32' },
          },
        ],
      },
    },
  ]);

  const list = await mengka.listFarmEligibleAccounts(
    { apiBase: 'http://127.0.0.1:7878/api', serviceToken: 'mk_test_token_1234' },
    { fetchImpl },
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:7878/api/get_bot_list');
  assert.equal(calls[0].headers.Authorization, 'Bearer mk_test_token_1234');
  assert.equal(list.length, 2);
  assert.equal(list[0].selfId, '11111111');
  assert.equal(list[0].protocolId, 2);
  assert.equal(list[0].protocolLabel, 'Linux QQ 3.2.32');
  assert.equal(list[0].online, true);
  assert.equal(list[1].selfId, '22222222');
  assert.equal(list[1].protocolId, 0);
  assert.equal(list[1].protocolLabel, 'Android Phone 9.3.95');
  assert.equal(list[1].online, false);
});

test('fetchClassicFarmCode 在线直接取码，离线自动通过 cache_login 恢复后再取码', async () => {
  const { fetchImpl, calls } = mockFetchSequence([
    {
      status: 403,
      json: { ok: false, status: 'restricted', code: 'ACCOUNT_OFFLINE', error: '账号未在线' },
    },
    {
      json: { ok: true, data: { has_cache: true } },
    },
    {
      json: { ok: true, data: { code: 0, next: 'done', message: '登录成功' } },
    },
    {
      json: { ok: true, data: { code: 'FARM_CODE_XYZ_999' } },
    },
  ]);

  const result = await mengka.fetchClassicFarmCode(
    { apiBase: 'http://127.0.0.1:7878', serviceToken: 'mk_secret_token', autoCacheLogin: true },
    '123456789',
    2,
    { fetchImpl },
  );

  assert.equal(result.code, 'FARM_CODE_XYZ_999');
  assert.equal(result.selfId, '123456789');
  assert.equal(result.protocolId, 2);
  assert.equal(result.recoveredByCache, true);
  assert.deepEqual(
    calls.map(c => c.url.split('/').pop()),
    ['get_qq_classic_farm_code', 'check_cache', 'cache_login', 'get_qq_classic_farm_code'],
  );
  assert.deepEqual(calls[0].body, { self_id: 123456789, protocol_id: 2 });
});

test('fetchClassicFarmCode 缓存失效需要重新扫码时标记为 definitive 终态错误', async () => {
  const { fetchImpl } = mockFetchSequence([
    {
      status: 403,
      json: { ok: false, status: 'restricted', code: 'ACCOUNT_OFFLINE', error: '账号未在线' },
    },
    {
      json: { ok: true, data: { has_cache: true } },
    },
    {
      json: { ok: true, data: { code: -1, next: 'qr', cache_invalid: true, message: '缓存已失效' } },
    },
  ]);

  await assert.rejects(
    () => mengka.fetchClassicFarmCode(
      { apiBase: 'http://127.0.0.1:7878', serviceToken: 'mk_secret_token', autoCacheLogin: true },
      '123456789',
      2,
      { fetchImpl },
    ),
    (err) => {
      assert.equal(err.definitive, true);
      assert.match(err.message, /请前往 Mengka 后台重新扫码登录/);
      assert.equal(mengka.isDefinitiveMengkaCredentialError(err), true);
      return true;
    },
  );
});

test('store 持久化 Mengka 配置与账号 protocol_id=0 绑定字段', () => {
  const savedCfg = store.setMengkaConfig({
    enabled: true,
    apiBase: 'http://127.0.0.1:7878',
    serviceToken: 'mk_token_abcdef',
    allowNonAdmin: false,
    autoCacheLogin: true,
  });
  assert.equal(savedCfg.enabled, true);
  assert.equal(savedCfg.serviceToken, 'mk_token_abcdef');

  // 留空 serviceToken 保存时不覆盖已有令牌
  const updatedCfg = store.setMengkaConfig({ allowNonAdmin: true, serviceToken: '' });
  assert.equal(updatedCfg.serviceToken, 'mk_token_abcdef');
  assert.equal(updatedCfg.allowNonAdmin, true);

  const acc = store.addOrUpdateAccount({
    name: 'Mengka测试号',
    platform: 'qq',
    loginType: 'mengka',
    code: 'INIT_CODE',
    uin: '12345678',
    qq: '12345678',
    mengkaSelfId: '12345678',
    mengkaProtocolId: 0,
  }).accounts.at(-1);

  assert.equal(acc.mengkaSelfId, '12345678');
  assert.equal(acc.mengkaProtocolId, 0);
  assert.equal(mengka.hasMengkaBinding(acc), true);
});

test('admin-mengka-routes 校验权限、脱敏 Token 并支持取码接口', async () => {
  const app = createFakeApp();
  const requireAdminToken = (req, res, next) => {
    if (!req.currentUser) return res.status(401).json({ ok: false, error: '未登录' });
    next();
  };
  const requireAdminRole = (req, res, next) => {
    if (!req.currentUser || req.currentUser.role !== 'admin') {
      return res.status(403).json({ ok: false, error: '仅管理员可操作' });
    }
    next();
  };

  store.setMengkaConfig({ enabled: false, clearToken: true, allowNonAdmin: false });

  registerAdminMengkaRoutes({
    app,
    store,
    requireAdminToken,
    requireAdminRole,
    mengkaService: {
      ...mengka,
      listFarmEligibleAccounts: async () => [
        { selfId: '987654321', protocolId: 2, nickname: '小号', online: true, protocolLabel: 'Linux QQ 3.2.32', avatar: '' },
      ],
      fetchClassicFarmCode: async (_cfg, selfId, protocolId) => ({
        code: 'FRESH_FARM_CODE',
        selfId,
        protocolId,
        avatar: 'https://q1.qlogo.cn/g?b=qq&nk=987654321&s=640',
        recoveredByCache: false,
      }),
    },
  });

  const admin = { username: 'root', role: 'admin' };
  const normalUser = { username: 'alice', role: 'user' };

  // 未配置 token 直接启用会被拒绝
  const badEnable = await app.invoke('POST', '/api/admin/mengka-config', {
    currentUser: admin,
    body: { enabled: true, apiBase: 'http://127.0.0.1:7878' },
  });
  assert.equal(badEnable.statusCode, 400);

  // 保存有效 token 并启用（仅管理员可见）
  const saveOk = await app.invoke('POST', '/api/admin/mengka-config', {
    currentUser: admin,
    body: {
      enabled: true,
      apiBase: 'http://127.0.0.1:7878/api',
      serviceToken: 'mk_live_secret_9876',
      allowNonAdmin: false,
    },
  });
  assert.equal(saveOk.statusCode, 200);
  assert.equal(saveOk.body.ok, true);
  assert.equal(saveOk.body.data.apiBase, 'http://127.0.0.1:7878');
  assert.equal(saveOk.body.data.tokenConfigured, true);
  assert.equal(saveOk.body.data.serviceToken, undefined);

  // 普通用户无权访问
  const userCfg = await app.invoke('GET', '/api/mengka/config', { currentUser: normalUser });
  assert.equal(userCfg.body.data.enabled, false);
  const userList = await app.invoke('GET', '/api/mengka/accounts', { currentUser: normalUser });
  assert.equal(userList.statusCode, 403);

  // 管理员可正常拉列表并取码
  const adminList = await app.invoke('GET', '/api/mengka/accounts', { currentUser: admin });
  assert.equal(adminList.statusCode, 200);
  assert.equal(adminList.body.data.accounts.length, 1);

  const fetched = await app.invoke('POST', '/api/mengka/fetch-code', {
    currentUser: admin,
    body: { selfId: '987654321', protocolId: 2 },
  });
  assert.equal(fetched.statusCode, 200);
  assert.equal(fetched.body.data.code, 'FRESH_FARM_CODE');
});

test('auto-code-refresh 支持 Mengka QQ 账号刷新 Code、被踢排程与终态阻断', async () => {
  let account = {
    id: 'mk-qq-1',
    name: '农场QQ',
    platform: 'qq',
    loginType: 'mengka',
    code: 'OLD_CODE',
    mengkaSelfId: '555666777',
    mengkaProtocolId: 2,
    updatedAt: 1000,
  };
  let restartedAccount = null;
  const accountLogs = [];
  let mode = 'ok';

  const svc = createAutoCodeRefreshService({
    store: {
      getAutoCodeRefresh: () => ({ enabled: true, intervalMinutes: 30 }),
      getKickoutRelogin: () => ({ delayMinutes: 5, validUntil: '' }),
      getGlobalWxConfig: () => ({ enabled: false }),
      getMengkaConfig: () => ({
        enabled: true,
        apiBase: 'http://127.0.0.1:7878',
        serviceToken: 'mk_valid_token',
        autoCacheLogin: true,
      }),
      isAccountAutoLogin: () => true,
    },
    getAccounts: () => ({ accounts: [account] }),
    addOrUpdateAccount: (patch) => {
      account = { ...account, ...patch, updatedAt: account.updatedAt + 1 };
    },
    resolveWorkerControls: () => ({
      restartWorker: (nextAcc) => {
        restartedAccount = nextAcc;
      },
    }),
    fetchMengkaFarmCode: async () => {
      if (mode === 'definitive') {
        const err = new Error('QQ 555666777 的 Mengka 登录缓存已失效，请前往 Mengka 后台重新扫码登录');
        err.definitive = true;
        throw err;
      }
      return { code: 'NEW_MENGKA_CODE', selfId: '555666777', protocolId: 2, recoveredByCache: false };
    },
    log: () => {},
    addAccountLog: (action, msg) => accountLogs.push({ action, msg }),
  });

  // 被踢后支持排程接管
  assert.equal(svc.scheduleKickoutRelogin('mk-qq-1', 'kickout:test'), true);
  svc.stopAccount('mk-qq-1');

  // 手动/恢复刷新 Code 成功并重启 Worker
  const ok = await svc.refreshAccountCode('mk-qq-1', 'ws_400');
  assert.equal(ok, true);
  assert.equal(account.code, 'NEW_MENGKA_CODE');
  assert.equal(restartedAccount.code, 'NEW_MENGKA_CODE');

  // 遇到终态错误后阻断自动恢复，避免反复请求
  mode = 'definitive';
  const failed = await svc.refreshAccountCode('mk-qq-1', 'ws_400');
  assert.equal(failed, false);
  assert.equal(svc.isCredentialBlocked('mk-qq-1'), true);
  assert.equal(svc.scheduleRelogin('mk-qq-1', 'offline'), false);
  assert.ok(accountLogs.some(item => item.action === 'auto_relogin_blocked'));

  svc.stopAccount('mk-qq-1');
});
