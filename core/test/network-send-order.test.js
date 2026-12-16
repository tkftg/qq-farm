const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-net-order-'));
process.env.FARM_DATA_DIR = dataDir;
const privateConfigPath = path.join(dataDir, 'private-config.json');
fs.writeFileSync(privateConfigPath, '{}\n', { mode: 0o600 });
process.env.FARM_PRIVATE_CONFIG_FILE = privateConfigPath;

const { loadProto, types } = require('../src/utils/proto');

function decodeSentFrame(buf) {
    const msg = types.GateMessage.decode(Buffer.from(buf));
    return {
        serviceName: msg.meta ? msg.meta.service_name : '',
        methodName: msg.meta ? msg.meta.method_name : '',
        clientSeq: msg.meta ? Number(msg.meta.client_seq) : 0,
        bodyLength: msg.body ? msg.body.length : 0,
    };
}

function createNetworkHarness(t, encryptImpl) {
    const wsPath = require.resolve('ws');
    const cryptoPath = require.resolve('../src/utils/crypto-wasm');
    const netPath = require.resolve('../src/utils/network');
    const schedPath = require.resolve('../src/services/scheduler');

    const oldWs = require.cache[wsPath];
    const oldCrypto = require.cache[cryptoPath];
    const oldNet = require.cache[netPath];

    const sockets = [];
    class FakeWebSocket extends EventEmitter {
        constructor(url) {
            super();
            this.url = url;
            this.readyState = FakeWebSocket.OPEN;
            this.sentFrames = [];
            sockets.push(this);
        }

        send(buf) {
            this.sentFrames.push(decodeSentFrame(buf));
        }

        close() {
            this.readyState = FakeWebSocket.CLOSED;
        }

        terminate() {
            this.readyState = FakeWebSocket.CLOSED;
        }
    }
    FakeWebSocket.OPEN = 1;
    FakeWebSocket.CLOSED = 3;

    let currentEncrypt = encryptImpl;
    const fakeCrypto = {
        setRuntime: () => {},
        initWasm: async () => {},
        generateToken: async () => 'tok',
        encryptBuffer: async buf => currentEncrypt(buf),
        decryptBuffer: async buf => buf,
        encryptData: async () => 'tok',
    };

    require.cache[wsPath] = { id: wsPath, filename: wsPath, loaded: true, exports: FakeWebSocket };
    require.cache[cryptoPath] = { id: cryptoPath, filename: cryptoPath, loaded: true, exports: fakeCrypto };
    delete require.cache[netPath];

    const network = require('../src/utils/network');
    const { createScheduler } = require(schedPath);

    t.after(() => {
        try { network.stopNetwork('test_cleanup'); } catch { /* ignore */ }
        try { createScheduler('network').clearAll(); } catch { /* ignore */ }
        if (oldWs) require.cache[wsPath] = oldWs;
        else delete require.cache[wsPath];
        if (oldCrypto) require.cache[cryptoPath] = oldCrypto;
        else delete require.cache[cryptoPath];
        if (oldNet) require.cache[netPath] = oldNet;
        else delete require.cache[netPath];
    });

    return {
        network,
        sockets,
        setEncryptImpl(fn) {
            currentEncrypt = fn;
        },
    };
}

test.before(async () => {
    await loadProto();
});

test.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test('余额推送独立于物品通知，1004 的变动不会重复计入官方余额', t => {
    const { network, sockets } = createNetworkHarness(t, async buf => buf);
    network.connect('mock', () => {});
    const emit = (message_type, body) => sockets[0].emit('message', types.GateMessage.encode({
        meta: { message_type: 3 },
        body: types.EventMessage.encode({ message_type, body }).finish(),
    }).finish());
    emit('gamepb.paypb.RechargeInfoNotify', Buffer.from('0a0308e802', 'hex'));
    emit('gamepb.itempb.ItemNotify', types.ItemNotify.encode({
        items: [{ item: { id: 1004, count: 15 }, delta: 15 }],
    }).finish());
    assert.equal(network.getUserState().diamond, 360);
    assert.equal(network.getUserState().bagDiamond, 15);
});

test('并发混合非空加密请求与空请求时 client_seq 严格按递增顺序发送', async t => {
    const harness = createNetworkHarness(t, async (buf) => {
        await new Promise(resolve => setTimeout(resolve, 25));
        return Buffer.from(buf);
    });
    const { network, sockets } = harness;
    network.connect('code-seq-1', () => {});
    const sock = sockets[0];
    assert.ok(sock);

    const nonEmptyBody = Buffer.from([0x08, 0x01]);
    const emptyBody = Buffer.alloc(0);

    const results = await Promise.all([
        network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetCardBook', nonEmptyBody, () => {}),
        network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetCardInbox', emptyBody, () => {}),
        network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetDailyQuota', emptyBody, () => {}),
    ]);

    assert.deepEqual(results, [true, true, true]);
    assert.deepEqual(
        sock.sentFrames.map(f => f.methodName),
        ['GetCardBook', 'GetCardInbox', 'GetDailyQuota'],
    );
    assert.deepEqual(
        sock.sentFrames.map(f => f.clientSeq),
        [1, 2, 3],
    );
});

test('前一请求加密抛错时不会毒化发送链，后续请求仍正常发出', async t => {
    let callIndex = 0;
    const harness = createNetworkHarness(t, async (buf) => {
        callIndex += 1;
        if (callIndex === 1) throw new Error('mock encrypt boom');
        return Buffer.from(buf);
    });
    const { network, sockets } = harness;
    network.connect('code-seq-2', () => {});
    const sock = sockets[0];

    const p1 = network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetCardBook', Buffer.from([0x08, 0x01]), () => {});
    const p2 = network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetCardInbox', Buffer.alloc(0), () => {});

    const [r1, r2] = await Promise.allSettled([p1, p2]);
    assert.equal(r1.status, 'rejected');
    assert.match(r1.reason.message, /mock encrypt boom/);
    assert.equal(r2.status, 'fulfilled');
    assert.equal(r2.value, true);
    assert.deepEqual(sock.sentFrames.map(f => f.methodName), ['GetCardInbox']);
    assert.deepEqual(sock.sentFrames.map(f => f.clientSeq), [2]);
});

test('加密排队期间断开或重连后，已失效连接的排队请求绝不写入旧连接或新连接', async t => {
    let releaseEncrypt;
    let encryptStartedResolve;
    const encryptStarted = new Promise(resolve => { encryptStartedResolve = resolve; });
    const harness = createNetworkHarness(t, async (buf) => {
        encryptStartedResolve();
        await new Promise(resolve => { releaseEncrypt = resolve; });
        return Buffer.from(buf);
    });
    const { network, sockets } = harness;
    network.connect('code-seq-3', () => {});
    const oldSock = sockets[0];

    const p1 = network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetCardBook', Buffer.from([0x08, 0x01]), () => {});
    const p2 = network.sendMsg('gamepb.cardbookpb.CardBookService', 'GetCardInbox', Buffer.alloc(0), () => {});

    await encryptStarted;
    network.stopNetwork('disconnect_during_encrypt');
    // 模拟断线后马上建立新连接，验证旧连接的排队包不会串写到新连接
    network.connect('code-seq-3b', () => {});
    const newSock = sockets[1];
    assert.ok(newSock && newSock !== oldSock);

    releaseEncrypt();
    const [ok1, ok2] = await Promise.all([p1, p2]);
    assert.equal(ok1, false);
    assert.equal(ok2, false);
    assert.equal(oldSock.sentFrames.length, 0);
    assert.equal(newSock.sentFrames.length, 0);
});
