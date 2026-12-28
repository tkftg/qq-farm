const fetch = require('node-fetch');

const MENGKA_REQUEST_TIMEOUT_MS = 15_000;
const OFFICIAL_BOT_PROTOCOL_IDS = new Set([9, 10]);
const VALID_QQ_SELF_ID_RE = /^\d{5,12}$/;

function maskMengkaToken(token) {
  const raw = String(token || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return '*'.repeat(raw.length);
  return `${raw.slice(0, 4)}****${raw.slice(-4)}`;
}

function normalizeMengkaApiBase(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 500) throw new Error('Mengka 服务地址无效');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Mengka 服务地址格式无效，请填写如 http://127.0.0.1:7878');
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('Mengka 服务地址仅支持不含账号密码的 http(s) 地址');
  }
  url.hash = '';
  url.search = '';
  // 容错：若用户误把 /api 填进服务地址末尾，自动归一化，避免拼出 /api/api/xxx
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  return url.toString().replace(/\/+$/, '');
}

function parseMengkaProtocolId(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
}

function normalizeMengkaSelfId(value) {
  const raw = String(value ?? '').trim();
  return VALID_QQ_SELF_ID_RE.test(raw) ? raw : '';
}

function isOfficialBotProtocol(protocol) {
  if (!protocol || typeof protocol !== 'object') return false;
  const id = parseMengkaProtocolId(protocol.id);
  const platform = String(protocol.platform || '').trim().toLowerCase();
  return platform === 'officialbot' || (id !== null && OFFICIAL_BOT_PROTOCOL_IDS.has(id));
}

function hasMengkaBinding(account) {
  if (!account || typeof account !== 'object') return false;
  if (String(account.platform || 'qq') !== 'qq') return false;
  const selfId = normalizeMengkaSelfId(account.mengkaSelfId);
  const protocolId = parseMengkaProtocolId(account.mengkaProtocolId);
  return Boolean(selfId) && protocolId !== null && !OFFICIAL_BOT_PROTOCOL_IDS.has(protocolId);
}

function formatProtocolLabel(protocol) {
  if (!protocol || typeof protocol !== 'object') return '未知协议';
  const platform = String(protocol.platform || '').trim();
  const type = String(protocol.type || '').trim();
  const version = String(protocol.version || '').trim();
  if (type.toLowerCase() === 'linux') {
    return ['Linux QQ', version].filter(Boolean).join(' ');
  }
  const parts = [platform, type, version].filter(Boolean);
  if (parts.length > 0) return parts.join(' ');
  const id = parseMengkaProtocolId(protocol.id);
  return id !== null ? `协议 #${id}` : '未知协议';
}

function buildMengkaError(message, details = {}) {
  const err = new Error(message);
  if (details.httpStatus !== undefined) err.httpStatus = details.httpStatus;
  if (details.mengkaCode) err.mengkaCode = String(details.mengkaCode);
  if (details.mengkaStatus) err.mengkaStatus = String(details.mengkaStatus);
  if (details.definitive === true) err.definitive = true;
  return err;
}

function isOfflineMengkaError(error) {
  if (!error) return false;
  const code = String(error.mengkaCode || '').toUpperCase();
  if (code === 'ACCOUNT_OFFLINE') return true;
  const msg = String(error.message || error).toLowerCase();
  return msg.includes('账号未在线')
    || msg.includes('账号离线')
    || msg.includes('not online')
    || msg.includes('account_offline');
}

function isDefinitiveMengkaCredentialError(raw) {
  if (raw && typeof raw === 'object' && raw.definitive === true) return true;
  const code = raw && typeof raw === 'object' ? String(raw.mengkaCode || '').toUpperCase() : '';
  if (
    code === 'TIER_CAPABILITY_FORBIDDEN'
    || code === 'API_REMOVED'
    || code === 'ACCOUNT_NOT_FOUND'
  ) {
    return true;
  }
  const msg = String(raw && typeof raw === 'object' && raw.message ? raw.message : (raw || ''));
  return /请前往\s*Mengka\s*后台重新扫码|没有可用的登录缓存|登录缓存已失效|需在\s*Mengka\s*后台完成|服务令牌无效|未在\s*Mengka\s*中找到该账号|账号不存在|TIER_CAPABILITY_FORBIDDEN/i.test(msg);
}

function formatMengkaApiError(httpStatus, data, action) {
  const rawError = String(data?.error || data?.message || '').trim();
  const code = String(data?.code || '').trim();
  const status = String(data?.status || '').trim();

  if (httpStatus === 401) {
    return buildMengkaError('Mengka 服务令牌无效或未授权（HTTP 401），请检查 Service Token', {
      httpStatus,
      mengkaCode: code || 'UNAUTHORIZED',
      mengkaStatus: status,
      definitive: true,
    });
  }
  if (code === 'ACCOUNT_OFFLINE') {
    return buildMengkaError('该 QQ 账号在 Mengka 中未在线，请先在 Mengka 后台上线后再试', {
      httpStatus,
      mengkaCode: code,
      mengkaStatus: status,
    });
  }
  if (code === 'TIER_CAPABILITY_FORBIDDEN') {
    return buildMengkaError(rawError || `当前 Mengka 授权档位不支持调用 ${action}`, {
      httpStatus,
      mengkaCode: code,
      mengkaStatus: status,
      definitive: true,
    });
  }
  if (code === 'AUTHORIZATION_UNAVAILABLE') {
    return buildMengkaError('Mengka 框架授权服务暂不可用，请检查 Mengka 授权状态与网络', {
      httpStatus,
      mengkaCode: code,
      mengkaStatus: status,
    });
  }
  if (httpStatus === 404) {
    return buildMengkaError(`Mengka 接口 ${action} 不存在（HTTP 404），请确认 Mengka 版本与服务地址`, {
      httpStatus,
      mengkaCode: code || 'NOT_FOUND',
      mengkaStatus: status,
    });
  }
  if (httpStatus === 410 || status === 'removed') {
    return buildMengkaError(rawError || `Mengka 接口 ${action} 已被移除`, {
      httpStatus,
      mengkaCode: code || 'API_REMOVED',
      mengkaStatus: status || 'removed',
      definitive: true,
    });
  }
  return buildMengkaError(
    rawError || `Mengka 接口 ${action} 调用失败（HTTP ${httpStatus}）`,
    { httpStatus, mengkaCode: code, mengkaStatus: status },
  );
}

async function callMengkaAction(config, action, params = {}, options = {}) {
  const apiBase = normalizeMengkaApiBase(config?.apiBase);
  const serviceToken = String(config?.serviceToken || '').trim();
  if (!serviceToken) {
    throw buildMengkaError('Mengka 服务令牌（Service Token）未配置', { definitive: true });
  }

  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  const timeoutMs = Math.max(2000, Number(options.timeoutMs) || MENGKA_REQUEST_TIMEOUT_MS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(`${apiBase}/api/${encodeURIComponent(action)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params && typeof params === 'object' ? params : {}),
      signal: controller.signal,
    });

    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw buildMengkaError(`Mengka 返回了无效 JSON 响应（HTTP ${response.status}）`, {
        httpStatus: response.status,
      });
    }

    if (!response.ok || data?.ok === false) {
      throw formatMengkaApiError(response.status, data, action);
    }

    return data?.data;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw buildMengkaError(`连接 Mengka 超时（${Math.round(timeoutMs / 1000)}s），请确认服务地址可达`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeBotAccount(bot) {
  if (!bot || typeof bot !== 'object') return null;
  if (isOfficialBotProtocol(bot.protocol)) return null;

  const selfId = normalizeMengkaSelfId(bot.self_id);
  const protocolId = parseMengkaProtocolId(bot.protocol?.id);
  if (!selfId || protocolId === null || OFFICIAL_BOT_PROTOCOL_IDS.has(protocolId)) {
    return null;
  }

  const nickname = String(bot.nickname || '').trim() || `QQ ${selfId}`;
  return {
    selfId,
    protocolId,
    protocolPlatform: String(bot.protocol?.platform || '').trim(),
    protocolType: String(bot.protocol?.type || '').trim(),
    protocolVersion: String(bot.protocol?.version || '').trim(),
    protocolLabel: formatProtocolLabel(bot.protocol),
    nickname,
    online: bot.online === true,
    status: Number(bot.status) || 0,
    level: Number(bot.level) || 0,
    avatar: `https://q1.qlogo.cn/g?b=qq&nk=${selfId}&s=640`,
    extraInfo: String(bot.extra_info || '').trim(),
  };
}

async function listFarmEligibleAccounts(config, options = {}) {
  const bots = await callMengkaAction(config, 'get_bot_list', {}, options);
  const rawList = Array.isArray(bots) ? bots : [];
  const accounts = rawList
    .map(normalizeBotAccount)
    .filter(Boolean)
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.selfId !== b.selfId) return a.selfId.localeCompare(b.selfId);
      return a.protocolId - b.protocolId;
    });
  return accounts;
}

async function testMengkaConnection(config, options = {}) {
  const [protocols, bots] = await Promise.all([
    callMengkaAction(config, 'get_protocol_list', {}, options),
    callMengkaAction(config, 'get_bot_list', {}, options),
  ]);
  const protocolList = Array.isArray(protocols) ? protocols : [];
  const rawBots = Array.isArray(bots) ? bots : [];
  const qqAccounts = rawBots.map(normalizeBotAccount).filter(Boolean);
  const onlineQqBotsCount = qqAccounts.filter(item => item.online).length;
  return {
    protocolsCount: protocolList.length,
    totalBots: rawBots.length,
    qqBotsCount: qqAccounts.length,
    onlineQqBotsCount,
  };
}

/**
 * 免费版允许通过 cache_login 使用本地缓存恢复离线账号上线，
 * 但绝不触发需要 Plus/Pro 的扫码分支，也绝不清理缓存。
 */
async function ensureBotOnlineByCache(config, selfId, protocolId, options = {}) {
  const normalizedSelfId = normalizeMengkaSelfId(selfId);
  const parsedProtocolId = parseMengkaProtocolId(protocolId);
  if (!normalizedSelfId || parsedProtocolId === null) {
    return { recovered: false, definitive: true, reason: 'QQ 号或协议 ID 无效' };
  }

  const params = { self_id: Number(normalizedSelfId), protocol_id: parsedProtocolId };
  const cacheStatus = await callMengkaAction(config, 'check_cache', params, options);
  if (!cacheStatus || cacheStatus.has_cache !== true) {
    return {
      recovered: false,
      definitive: true,
      reason: `QQ ${normalizedSelfId} 在 Mengka 中已离线且没有可用的登录缓存，请前往 Mengka 后台重新扫码登录`,
    };
  }

  const loginResult = await callMengkaAction(config, 'cache_login', params, options);
  const next = String(loginResult?.next || '').trim().toLowerCase();
  if (next === 'done') {
    return { recovered: true, definitive: false, data: loginResult };
  }
  if (loginResult?.cache_invalid === true || next === 'qr') {
    return {
      recovered: false,
      definitive: true,
      reason: `QQ ${normalizedSelfId} 的 Mengka 登录缓存已失效，请前往 Mengka 后台重新扫码登录`,
    };
  }
  if (next === 'slider' || next === 'security' || next === 'identity') {
    return {
      recovered: false,
      definitive: true,
      reason: `QQ ${normalizedSelfId} 恢复上线触发安全验证（${next}），请前往 Mengka 后台完成验证后再试`,
    };
  }
  return {
    recovered: false,
    definitive: false,
    reason: String(loginResult?.message || `QQ ${normalizedSelfId} 缓存恢复上线未完成（next=${next || 'unknown'}）`),
  };
}

async function fetchClassicFarmCode(config, selfId, protocolId, options = {}) {
  const normalizedSelfId = normalizeMengkaSelfId(selfId);
  const parsedProtocolId = parseMengkaProtocolId(protocolId);
  if (!normalizedSelfId) {
    throw buildMengkaError('无效的 QQ 号（需为 5-12 位数字）', { definitive: true });
  }
  if (parsedProtocolId === null || OFFICIAL_BOT_PROTOCOL_IDS.has(parsedProtocolId)) {
    throw buildMengkaError('无效的 Mengka QQ 协议 ID（官方机器人不支持农场取码）', { definitive: true });
  }

  const params = { self_id: Number(normalizedSelfId), protocol_id: parsedProtocolId };
  const allowCacheRecovery = options.autoCacheLogin !== undefined
    ? options.autoCacheLogin !== false
    : config?.autoCacheLogin !== false;

  let recoveredByCache = false;
  let data = null;

  try {
    data = await callMengkaAction(config, 'get_qq_classic_farm_code', params, options);
  } catch (error) {
    if (!allowCacheRecovery || !isOfflineMengkaError(error)) {
      throw error;
    }
    const recovery = await ensureBotOnlineByCache(config, normalizedSelfId, parsedProtocolId, options);
    if (!recovery.recovered) {
      throw buildMengkaError(recovery.reason || error.message, {
        mengkaCode: error.mengkaCode || 'ACCOUNT_OFFLINE',
        definitive: recovery.definitive === true,
      });
    }
    recoveredByCache = true;
    data = await callMengkaAction(config, 'get_qq_classic_farm_code', params, options);
  }

  const code = String(data?.code || '').trim();
  if (!code) {
    throw buildMengkaError('Mengka 返回了空的 QQ 农场登录码，请确认该 QQ 已在 Mengka 中正常在线');
  }

  return {
    code,
    selfId: normalizedSelfId,
    protocolId: parsedProtocolId,
    avatar: `https://q1.qlogo.cn/g?b=qq&nk=${normalizedSelfId}&s=640`,
    recoveredByCache,
  };
}

module.exports = {
  OFFICIAL_BOT_PROTOCOL_IDS,
  maskMengkaToken,
  normalizeMengkaApiBase,
  parseMengkaProtocolId,
  normalizeMengkaSelfId,
  isOfficialBotProtocol,
  hasMengkaBinding,
  formatProtocolLabel,
  isOfflineMengkaError,
  isDefinitiveMengkaCredentialError,
  callMengkaAction,
  listFarmEligibleAccounts,
  testMengkaConnection,
  ensureBotOnlineByCache,
  fetchClassicFarmCode,
};
