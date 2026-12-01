const crypto = require('node:crypto');

const CLIENT_VERSION_RE = /^\d+(?:\.\d+){2,4}_\d{8}$/;
const VALID_PLATFORMS = new Set(['qq', 'wx']);
const DEDUP_WINDOW_MS = 15_000;
const AUTH_FAIL_WINDOW_MS = 60_000;
const AUTH_FAIL_MAX = 20;

function maskToken(token) {
  const raw = String(token || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return '*'.repeat(raw.length);
  return `${raw.slice(0, 4)}****${raw.slice(-4)}`;
}

function maskCodePreview(code) {
  const raw = String(code || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return `${raw.slice(0, 2)}***`;
  return `${raw.slice(0, 4)}...${raw.slice(-4)}`;
}

function timingSafeTokenMatch(expected, actual) {
  const expStr = String(expected || '').trim();
  const actStr = String(actual || '').trim();
  if (!expStr || !actStr) return false;
  const h1 = crypto.createHash('sha256').update(expStr, 'utf8').digest();
  const h2 = crypto.createHash('sha256').update(actStr, 'utf8').digest();
  return crypto.timingSafeEqual(h1, h2);
}

function extractPushTokenFromRequest(req) {
  const headerToken = String(req?.headers?.['x-push-token'] || '').trim();
  if (headerToken) return headerToken;
  const authHeader = String(req?.headers?.authorization || '').trim();
  if (authHeader.slice(0, 7).toLowerCase() === 'bearer ') {
    return authHeader.slice(7).trim();
  }
  return '';
}

function getClientIp(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || String(req?.ip || req?.socket?.remoteAddress || 'unknown').trim() || 'unknown';
}

function parseCodePushPayload(body) {
  const rawGateway = String(body?.gatewayUrl || body?.wsUrl || '').trim();
  const rawCode = String(body?.code || '').trim();
  const rawPlatform = String(body?.platform || '').trim().toLowerCase();
  const rawVersion = String(body?.clientVersion || body?.ver || '').trim();

  let code = '';
  let clientVersion = '';
  let platform = VALID_PLATFORMS.has(rawPlatform) ? rawPlatform : '';

  if (rawGateway) {
    let url;
    try {
      url = new URL(rawGateway);
    } catch {
      return { error: 'gatewayUrl 格式无效' };
    }
    if (
      (url.protocol !== 'wss:' && url.protocol !== 'ws:')
      || url.hostname !== 'gate-obt.nqf.qq.com'
      || url.pathname !== '/prod/ws'
    ) {
      return { error: '仅支持官方网关地址 wss://gate-obt.nqf.qq.com/prod/ws' };
    }
    code = String(url.searchParams.get('code') || '').trim();
    const queryVer = String(url.searchParams.get('ver') || '').trim();
    if (queryVer && CLIENT_VERSION_RE.test(queryVer)) {
      clientVersion = queryVer;
    }
    const queryPlatform = String(url.searchParams.get('platform') || '').trim().toLowerCase();
    if (!platform && VALID_PLATFORMS.has(queryPlatform)) {
      platform = queryPlatform;
    }
  }

  if (!code && rawCode) {
    code = rawCode;
  }

  if (!code || code.length < 4 || code.length > 512 || /\s/.test(code)) {
    return { error: '缺少有效的 code 或 gatewayUrl 中不含有效 code' };
  }

  if (!clientVersion && rawVersion) {
    if (!CLIENT_VERSION_RE.test(rawVersion)) {
      return { error: 'clientVersion 格式无效' };
    }
    clientVersion = rawVersion;
  }

  return {
    code,
    clientVersion,
    platform,
    source: String(body?.source || 'android-push').trim().slice(0, 40) || 'android-push',
  };
}

function resolveTargetAccount({ body, config, provider, findAccountByRef, resolveAccountReference, platform }) {
  const allAccounts = provider && typeof provider.getAccounts === 'function'
    ? (provider.getAccounts()?.accounts || [])
    : [];
  const explicitRef = String(
    body?.accountId || body?.id || body?.uin || body?.name || config.defaultAccountId || '',
  ).trim();

  if (explicitRef) {
    let resolvedId = '';
    if (typeof resolveAccountReference === 'function') {
      resolvedId = String(resolveAccountReference(explicitRef) || '').trim();
    }
    let matched = resolvedId
      ? allAccounts.find(item => String(item.id) === resolvedId)
      : null;
    if (!matched && typeof findAccountByRef === 'function') {
      matched = findAccountByRef(allAccounts, explicitRef);
    }
    if (!matched) {
      matched = allAccounts.find(
        item => String(item.id) === explicitRef
          || String(item.uin || '') === explicitRef
          || String(item.name || '') === explicitRef,
      ) || null;
    }
    if (!matched || !matched.id) {
      return { errorStatus: 404, error: `未找到目标账号: ${explicitRef}` };
    }
    return { account: matched };
  }

  if (platform) {
    const byPlatform = allAccounts.filter(item => String(item.platform || '').toLowerCase() === platform);
    if (byPlatform.length === 1) return { account: byPlatform[0] };
  }
  if (allAccounts.length === 1) {
    return { account: allAccounts[0] };
  }
  if (allAccounts.length === 0) {
    return { errorStatus: 404, error: '当前服务器尚无任何账号，请先在面板中添加账号' };
  }
  return { errorStatus: 400, error: '存在多个账号，请传入 accountId 或在后台设置默认目标账号' };
}

function registerAdminCodePushRoutes({
  app,
  provider,
  store,
  addOrUpdateAccount,
  findAccountByRef,
  resolveAccountReference,
  updateRuntimeConfig,
  requireAdminRole,
  logger,
}) {
  const dedupCache = new Map();
  const authFailuresByIp = new Map();
  let lastPush = null;

  function pruneAuthFailures(now) {
    for (const [ip, rec] of authFailuresByIp.entries()) {
      if (now - rec.windowStart > AUTH_FAIL_WINDOW_MS) {
        authFailuresByIp.delete(ip);
      }
    }
  }

  function isRateLimited(ip, now) {
    pruneAuthFailures(now);
    const rec = authFailuresByIp.get(ip);
    return !!(rec && now - rec.windowStart <= AUTH_FAIL_WINDOW_MS && rec.count >= AUTH_FAIL_MAX);
  }

  function recordAuthFailure(ip, now) {
    pruneAuthFailures(now);
    const rec = authFailuresByIp.get(ip);
    if (!rec || now - rec.windowStart > AUTH_FAIL_WINDOW_MS) {
      authFailuresByIp.set(ip, { count: 1, windowStart: now });
      return;
    }
    rec.count += 1;
  }

  function formatPublicConfig(cfg) {
    return {
      enabled: cfg.enabled === true,
      tokenConfigured: !!cfg.token,
      tokenMasked: maskToken(cfg.token),
      defaultAccountId: String(cfg.defaultAccountId || ''),
      syncClientVersion: cfg.syncClientVersion !== false,
      pushPath: '/api/public/code-push',
      lastPush,
    };
  }

  app.get('/api/admin/code-push-config', requireAdminRole, (req, res) => {
    try {
      const cfg = store.getCodePushConfig();
      res.json({ ok: true, data: formatPublicConfig(cfg) });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/admin/code-push-config', requireAdminRole, (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      let generatedToken = '';
      const patch = {
        enabled: body.enabled,
        defaultAccountId: body.defaultAccountId,
        syncClientVersion: body.syncClientVersion,
        clearToken: body.clearToken === true,
      };

      if (body.rotateToken === true) {
        generatedToken = crypto.randomBytes(24).toString('hex');
        patch.token = generatedToken;
        patch.clearToken = false;
      } else if (body.token !== undefined && body.token !== null && String(body.token).trim() !== '') {
        const candidate = String(body.token).trim();
        if (candidate.length < 16 || candidate.length > 128) {
          return res.status(400).json({ ok: false, error: '推送密钥长度需在 16 到 128 个字符之间' });
        }
        patch.token = candidate;
      }

      const saved = store.setCodePushConfig(patch);
      if (saved && saved.enabled && !saved.token) {
        return res.status(400).json({ ok: false, error: '启用推 Code 接口前请先生成或填写推送密钥' });
      }
      res.json({
        ok: true,
        data: formatPublicConfig(saved),
        ...(generatedToken ? { generatedToken } : {}),
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/public/code-push', (req, res) => {
    const now = Date.now();
    const clientIp = getClientIp(req);
    if (isRateLimited(clientIp, now)) {
      return res.status(429).json({ ok: false, error: '鉴权失败次数过多，请稍后再试' });
    }

    const config = store.getCodePushConfig();
    if (!config || config.enabled !== true || !config.token) {
      return res.status(403).json({ ok: false, error: '未开启专用推 Code 接口或未配置推送密钥' });
    }

    const providedToken = extractPushTokenFromRequest(req);
    if (!timingSafeTokenMatch(config.token, providedToken)) {
      recordAuthFailure(clientIp, now);
      if (logger && typeof logger.warn === 'function') {
        logger.warn('code push auth failed', { ip: clientIp });
      }
      return res.status(401).json({ ok: false, error: '推送密钥无效' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const parsed = parseCodePushPayload(body);
    if (parsed.error) {
      return res.status(400).json({ ok: false, error: parsed.error });
    }

    const target = resolveTargetAccount({
      body,
      config,
      provider,
      findAccountByRef,
      resolveAccountReference,
      platform: parsed.platform,
    });
    if (target.error) {
      return res.status(target.errorStatus || 400).json({ ok: false, error: target.error });
    }

    const account = target.account;
    const accountId = String(account.id);
    const accountName = String(account.name || accountId);

    for (const [key, ts] of dedupCache.entries()) {
      if (now - ts > DEDUP_WINDOW_MS) dedupCache.delete(key);
    }
    const dedupKey = `${accountId}:${parsed.code}`;
    const prevAt = dedupCache.get(dedupKey) || 0;
    if (prevAt > 0 && now - prevAt < DEDUP_WINDOW_MS) {
      return res.json({
        ok: true,
        deduplicated: true,
        accountId,
        accountName,
        action: 'deduplicated',
        clientVersionUpdated: false,
      });
    }
    dedupCache.set(dedupKey, now);

    const accountPatch = {
      id: accountId,
      code: parsed.code,
    };
    if (parsed.platform) {
      accountPatch.platform = parsed.platform;
    }
    addOrUpdateAccount(accountPatch);

    let clientVersionUpdated = false;
    if (config.syncClientVersion !== false && parsed.clientVersion && typeof store.getSystemConfig === 'function') {
      const currentSys = store.getSystemConfig() || {};
      if (String(currentSys.clientVersion || '') !== parsed.clientVersion) {
        const savedSys = store.setSystemConfig({
          ...currentSys,
          clientVersion: parsed.clientVersion,
        });
        if (savedSys && typeof updateRuntimeConfig === 'function') {
          updateRuntimeConfig(savedSys);
        }
        clientVersionUpdated = !!savedSys;
      }
    }

    const wasRunning = typeof provider?.isAccountRunning === 'function'
      ? provider.isAccountRunning(accountId)
      : false;
    let action = 'updated';
    if (wasRunning && typeof provider?.restartAccount === 'function') {
      provider.restartAccount(accountId);
      action = 'restarted';
    } else if (!wasRunning && typeof provider?.startAccount === 'function') {
      Promise.resolve(provider.startAccount(accountId)).catch((err) => {
        if (provider && typeof provider.addAccountLog === 'function') {
          provider.addAccountLog(
            'start_failed',
            `手机推 Code 后启动账号 ${accountName} 失败: ${err?.message || err}`,
            accountId,
            accountName,
          );
        }
      });
      action = 'started';
    }

    if (provider && typeof provider.addAccountLog === 'function') {
      provider.addAccountLog(
        'code_push',
        `收到手机推 Code（来源: ${parsed.source}，动作: ${action}）`,
        accountId,
        accountName,
      );
    }

    lastPush = {
      pushedAt: now,
      accountId,
      accountName,
      source: parsed.source,
      action,
      codePreview: maskCodePreview(parsed.code),
      clientVersionUpdated,
    };

    if (logger && typeof logger.info === 'function') {
      logger.info('code push accepted', {
        accountId,
        source: parsed.source,
        action,
        clientVersionUpdated,
      });
    }

    return res.json({
      ok: true,
      deduplicated: false,
      accountId,
      accountName,
      action,
      clientVersion: parsed.clientVersion || '',
      clientVersionUpdated,
    });
  });
}

module.exports = {
  registerAdminCodePushRoutes,
  parseCodePushPayload,
  maskToken,
};
