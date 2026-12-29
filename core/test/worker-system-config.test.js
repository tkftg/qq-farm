const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  compareClientVersion,
  getDefaultSystemConfig,
  resolveLatestClientVersion,
} = require('../src/config/config');
const { createScheduler } = require('../src/services/scheduler');
const { createWorkerManager } = require('../src/runtime/worker-manager');

test('default clientVersion stays updated to 1.19.0.8_20261228 or newer', () => {
  const sys = getDefaultSystemConfig();
  assert.equal(sys.clientVersion, '1.19.0.8_20261228');
});

test('resolveLatestClientVersion upgrades legacy versions and preserves newer or equal versions', () => {
  assert.equal(resolveLatestClientVersion('1.18.1.20_20261210'), '1.19.0.8_20261228');
  assert.equal(resolveLatestClientVersion('1.18.2.24_20261218'), '1.19.0.8_20261228');
  assert.equal(resolveLatestClientVersion('1.18.3.29_20261223'), '1.19.0.8_20261228');
  assert.equal(resolveLatestClientVersion('1.19.0.8_20261228'), '1.19.0.8_20261228');
  assert.equal(resolveLatestClientVersion('1.19.1.1_20261230'), '1.19.1.1_20261230');
  assert.equal(resolveLatestClientVersion(''), '1.19.0.8_20261228');
  assert.equal(resolveLatestClientVersion('invalid-ver'), '1.19.0.8_20261228');
  assert.equal(compareClientVersion('1.19.0.8_20261228', '1.18.1.20_20261210'), 1);
  assert.equal(compareClientVersion('1.19.0.9_20261228', '1.19.0.8_20261228'), 1);
});

test('worker-manager forwards store.getSystemConfig clientVersion, serverUrl, and os on start', () => {
  const sentMessages = [];
  const manager = createWorkerManager({
    fork: () => ({
      send: (msg) => sentMessages.push(msg),
      on: () => {},
      kill: () => {},
    }),
    WorkerThread: class FakeWorkerThread {},
    runtimeMode: 'fork',
    processRef: { env: {} },
    mainEntryPath: 'index.js',
    workerScriptPath: 'worker.js',
    workers: {},
    globalLogs: [],
    store: {
      getSystemConfig: () => ({
        serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
        clientVersion: '1.18.2.24_20261218',
        platform: 'qq',
        os: 'iOS',
      }),
    },
    log: () => {},
    addAccountLog: () => {},
    normalizeStatusForPanel: (s) => s,
    buildConfigSnapshotForAccount: () => ({}),
    getOfflineAutoDeleteMs: () => 0,
    triggerOfflineReminder: () => {},
    addOrUpdateAccount: () => {},
    getAccounts: () => ({ accounts: [{ id: '1', name: 'acc1', code: 'abc', platform: 'qq' }] }),
    deleteAccount: () => {},
  });

  try {
    const started = manager.startWorker({ id: '1', name: 'acc1', code: 'abc', platform: 'qq' });
    assert.equal(started, true);
    const startMsg = sentMessages.find((m) => m && m.type === 'start');
    assert.ok(startMsg);
    assert.equal(startMsg.config.clientVersion, '1.18.2.24_20261218');
    assert.equal(startMsg.config.serverUrl, 'wss://gate-obt.nqf.qq.com/prod/ws');
    assert.equal(startMsg.config.os, 'iOS');
  } finally {
    createScheduler('worker_manager').clearAll();
  }
});

test('worker startBot applies clientVersion from config or persisted systemConfig via updateRuntimeConfig', () => {
  const workerSource = fs.readFileSync(path.join(__dirname, '../src/core/worker.js'), 'utf8');
  assert.match(workerSource, /const\s+\{\s*CONFIG,\s*updateRuntimeConfig\s*\}\s*=\s*require\('\.\.\/config\/config'\)/);
  assert.match(workerSource, /updateRuntimeConfig\(\{\s*serverUrl:\s*config\.serverUrl\s*\|\|\s*persistedSys\.serverUrl,\s*clientVersion:\s*config\.clientVersion\s*\|\|\s*persistedSys\.clientVersion/);
});
