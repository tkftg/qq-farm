/**
 * 以薯换福（MapleMarket，2026111707 族）读加写与面板手动操作路由
 */
const {
  getAuthorizedAccountId,
  requireConnectedAccount,
  sendActivityUnavailable,
} = require('./admin-activity-route-helpers');
const { createActivityReadCache, ACTIVITY_UPSTREAM_CACHE_MS } = require('./activity-read-cache');
const { QUERY_KINDS, MANUAL_ACTIONS } = require('../services/maple-market-activity');

function normalizeQueryKey(kind, params) {
  const safeParams = params && typeof params === 'object' ? params : {};
  return `${kind}:${JSON.stringify(safeParams, Object.keys(safeParams).sort())}`;
}

function registerAdminMapleMarketActivityRoutes({
  app,
  provider,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
  activityReader = createActivityReadCache({ ttlMs: ACTIVITY_UPSTREAM_CACHE_MS }),
}) {
  const routeContext = {
    getAccountIdFromRequest,
    canAccessAccount,
  };

  app.get('/api/activity/maple-market', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    try {
      if (!requireConnectedAccount(res, provider, accountId, '获取以薯换福失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.json({ ok: false, error: '获取以薯换福失败: 账号未运行' });
        return;
      }
      const result = await activityReader.read(
        `/api/activity/maple-market:${accountId}`,
        () => provider.getMapleMarketActivity(accountId),
      );
      res.json({
        ok: true,
        activity: result.value,
        upstreamCached: result.upstreamCached,
        upstreamCacheMs: ACTIVITY_UPSTREAM_CACHE_MS,
      });
    } catch (err) {
      if (err?.business === true && err.code === 'SEASON_WISH_MAPLE_MARKET_ENDED') {
        res.json({ ok: false, unavailable: true, expired: true, error: err.message || '以薯换福已过最终截止时间' });
        return;
      }
      if (sendActivityUnavailable(res, err)) return;
      sendProviderError(res, err);
    }
  });

  app.post('/api/activity/maple-market/query', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    const body = req.body || {};
    const kind = String(body.kind || '').trim();
    if (!Object.prototype.hasOwnProperty.call(QUERY_KINDS, kind)) {
      res.status(400).json({ ok: false, error: `未开放的查询类型: ${kind || '(空)'}` });
      return;
    }
    try {
      if (!requireConnectedAccount(res, provider, accountId, '以薯换福查询失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.status(409).json({ ok: false, error: '账号未运行，无法执行以薯换福查询' });
        return;
      }
      const params = body.params && typeof body.params === 'object' ? body.params : {};
      const result = await activityReader.read(
        `/api/activity/maple-market/query:${normalizeQueryKey(kind, params)}:${accountId}`,
        () => provider.queryMapleMarketActivity(accountId, kind, params),
      );
      res.json({ ok: true, ...(result.value || {}), upstreamCached: result.upstreamCached });
    } catch (err) {
      const businessCode = err && err.business === true && typeof err.code === 'string'
        ? err.code
        : '';
      if (businessCode) {
        res.status(400).json({ ok: false, error: (err && err.message) || '以薯换福查询失败', code: businessCode });
        return;
      }
      sendProviderError(res, err);
    }
  });

  app.post('/api/activity/maple-market/operate', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    const body = req.body || {};
    const action = String(body.action || '').trim();
    if (!MANUAL_ACTIONS.has(action)) {
      res.status(400).json({ ok: false, error: `未开放的操作: ${action || '(空)'}` });
      return;
    }
    const input = body.input && typeof body.input === 'object' ? body.input : {};
    try {
      if (!requireConnectedAccount(res, provider, accountId, '以薯换福操作失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.status(409).json({ ok: false, error: '账号未运行，无法执行以薯换福操作' });
        return;
      }
      const result = await provider.operateMapleMarket(accountId, action, input);
      if (!result || result.outcome === 'unknown' || result.ok === true) {
        activityReader.clear(accountId);
      }
      res.json({ ok: !!(result && result.ok === true), ...(result || {}) });
    } catch (err) {
      const businessCode = err && err.business === true && typeof err.code === 'string'
        ? err.code
        : '';
      if (!businessCode) {
        activityReader.clear(accountId);
      }
      res.status(businessCode ? 400 : 502).json({
        ok: false,
        error: (err && err.message) || '以薯换福操作失败',
        ...(businessCode ? { code: businessCode } : {}),
      });
    }
  });
}

module.exports = { registerAdminMapleMarketActivityRoutes };
