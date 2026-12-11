const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const test = require('node:test');
const tls = require('node:tls');

const { createRootCa, getSecureContextForHost, issueLeafCert } = require('../src/capture/ca');
const { createMitmProxyManager, rewritePlainHttpHead } = require('../src/capture/mitm-proxy');

test('rewritePlainHttpHead 正确重构请求行并去除代理头', () => {
  const rawHead = [
    'GET http://captive.apple.com/hotspot-detect.html HTTP/1.1',
    'Host: captive.apple.com',
    'User-Agent: CaptiveNetworkSupport/1.0 wispr',
    'Proxy-Connection: keep-alive',
    'Connection: keep-alive',
  ].join('\r\n');

  const rewritten = rewritePlainHttpHead(rawHead, '/hotspot-detect.html');
  assert.equal(
    rewritten,
    [
      'GET /hotspot-detect.html HTTP/1.1',
      'Host: captive.apple.com',
      'User-Agent: CaptiveNetworkSupport/1.0 wispr',
      'Connection: close',
      '',
      '',
    ].join('\r\n'),
  );
});

test('createMitmProxyManager 明文 HTTP 代理可正常转发连通性探测请求', async (t) => {
  const server = http.createServer((req, res) => {
    if (req.url === '/generate_204') {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const upstreamPort = server.address().port;

  const proxy = createMitmProxyManager({
    config: {
      proxyBind: ['127.0.0.1'],
      proxyPortFrom: 0,
      proxyPortTo: 0,
      captureHosts: ['*.qq.com'],
      autoStopSec: 60,
    },
    ca: { getSecureContextForHost: () => null },
    friendExtractor: null,
    sessionStore: {
      addCode: () => {},
      addFriendGids: () => {},
      setProxyError: () => {},
    },
    log: () => {},
  });

  const session = { id: 'test-plain-http' };
  const { port: proxyPort } = await proxy.startForSession(session, {});

  t.after(async () => {
    await proxy.stopForSession(session);
    await new Promise(resolve => server.close(resolve));
  });

  const responseText = await new Promise((resolve, reject) => {
    const client = net.connect({ host: '127.0.0.1', port: proxyPort }, () => {
      client.write([
        `GET http://127.0.0.1:${upstreamPort}/generate_204 HTTP/1.1`,
        `Host: 127.0.0.1:${upstreamPort}`,
        'Proxy-Connection: keep-alive',
        '',
        '',
      ].join('\r\n'));
    });
    let data = '';
    client.on('data', chunk => { data += chunk.toString('utf8'); });
    client.on('end', () => resolve(data));
    client.on('error', reject);
  });

  assert.match(responseText, /^HTTP\/1\.1 204 No Content\r\n/);
});

test('createMitmProxyManager 端到端 TLS/WebSocket MITM 可正常转发并提取 code/openId', async (t) => {
  const rootCa = createRootCa();
  const upstreamLeaf = issueLeafCert(rootCa.cert, rootCa.key, 'gate-obt.nqf.qq.com');
  const upstreamServer = tls.createServer(
    { key: upstreamLeaf.keyPem, cert: upstreamLeaf.certPem },
    (socket) => {
      socket.on('error', () => {});
      socket.once('data', () => {
        socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      });
    },
  );

  await new Promise(resolve => upstreamServer.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstreamServer.address().port;

  const capturedCodes = [];
  const logs = [];
  const proxy = createMitmProxyManager({
    config: {
      proxyBind: ['127.0.0.1'],
      proxyPortFrom: 0,
      proxyPortTo: 0,
      captureHosts: ['*.nqf.qq.com', '127.0.0.1'],
      autoStopSec: 60,
    },
    ca: { getSecureContextForHost: host => getSecureContextForHost(rootCa, host) },
    friendExtractor: null,
    sessionStore: {
      addCode: (_session, info) => capturedCodes.push(info),
      addFriendGids: () => {},
      setProxyError: () => {},
    },
    log: (level, message) => logs.push({ level, message }),
  });

  const session = { id: 'test-mitm-ws' };
  const { port: proxyPort } = await proxy.startForSession(session, {});

  t.after(async () => {
    await proxy.stopForSession(session);
    await new Promise(resolve => upstreamServer.close(resolve));
  });

  const wsResponse = await new Promise((resolve, reject) => {
    const raw = net.connect({ host: '127.0.0.1', port: proxyPort }, () => {
      raw.write(`CONNECT 127.0.0.1:${upstreamPort} HTTP/1.1\r\nHost: 127.0.0.1:${upstreamPort}\r\n\r\n`);
    });
    raw.on('error', reject);
    raw.once('data', () => {
      const clientTls = tls.connect({
        socket: raw,
        ca: rootCa.certPem,
        checkServerIdentity: () => undefined,
      });
      clientTls.on('error', reject);
      clientTls.once('secureConnect', () => {
        clientTls.write([
          'GET /prod/ws?platform=qq&code=TESTCODE1234567890&openID=OPEN1 HTTP/1.1',
          'Host: gate-obt.nqf.qq.com',
          'Upgrade: websocket',
          'Connection: Upgrade',
          '',
          '',
        ].join('\r\n'));
      });
      clientTls.once('data', (chunk) => {
        const text = chunk.toString('latin1');
        clientTls.destroy();
        raw.destroy();
        resolve(text);
      });
    });
  });

  assert.match(wsResponse, /^HTTP\/1\.1 101 Switching Protocols\r\n/);
  assert.deepEqual(capturedCodes, [{ code: 'TESTCODE1234567890', openId: 'OPEN1' }]);
  assert.equal(logs.some(entry => entry.level === 'warn'), false);
});

test('createMitmProxyManager 客户端不信任 CA 导致 TLS 握手失败时输出 warn 诊断日志并清理连接', async (t) => {
  const rootCa = createRootCa();
  const upstreamLeaf = issueLeafCert(rootCa.cert, rootCa.key, 'gate-obt.nqf.qq.com');
  const upstreamServer = tls.createServer(
    { key: upstreamLeaf.keyPem, cert: upstreamLeaf.certPem },
    (socket) => {
      socket.on('error', () => {});
    },
  );

  await new Promise(resolve => upstreamServer.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstreamServer.address().port;

  const logs = [];
  const proxy = createMitmProxyManager({
    config: {
      proxyBind: ['127.0.0.1'],
      proxyPortFrom: 0,
      proxyPortTo: 0,
      captureHosts: ['*.nqf.qq.com', '127.0.0.1'],
      autoStopSec: 60,
    },
    ca: { getSecureContextForHost: host => getSecureContextForHost(rootCa, host) },
    friendExtractor: null,
    sessionStore: {
      addCode: () => {},
      addFriendGids: () => {},
      setProxyError: () => {},
    },
    log: (level, message) => logs.push({ level, message }),
  });

  const session = { id: 'test-mitm-tls-fail' };
  const { port: proxyPort } = await proxy.startForSession(session, {});

  t.after(async () => {
    await proxy.stopForSession(session);
    await new Promise(resolve => upstreamServer.close(resolve));
  });

  const clientError = await new Promise((resolve) => {
    const raw = net.connect({ host: '127.0.0.1', port: proxyPort }, () => {
      raw.write(`CONNECT 127.0.0.1:${upstreamPort} HTTP/1.1\r\nHost: 127.0.0.1:${upstreamPort}\r\n\r\n`);
    });
    raw.on('error', resolve);
    raw.once('data', () => {
      const clientTls = tls.connect({
        socket: raw,
        rejectUnauthorized: true,
      });
      clientTls.on('error', (error) => {
        clientTls.destroy();
        raw.destroy();
        resolve(error);
      });
    });
  });

  assert.ok(clientError);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(logs.some(entry => entry.level === 'warn' && entry.message.includes('TLS')));
});
