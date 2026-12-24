/**
 * 雪乡围炉主题装扮祈愿（2026122201 族）读加写与面板手动操作路由
 */
const {
  getAuthorizedAccountId,
  requireConnectedAccount,
  sendActivityUnavailable,
} = require('./admin-activity-route-helpers');
const { createActivityReadCache, ACTIVITY_UPSTREAM_CACHE_MS } = require('./activity-read-cache');
const { MANUAL_ACTIONS } = require('../services/snow-village-activity');

function registerAdminSnowVillageActivityRoutes({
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

  app.get('/api/activity/snow-village', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    try {
      if (!requireConnectedAccount(res, provider, accountId, '获取雪乡围炉活动失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.json({ ok: false, error: '获取雪乡围炉活动失败: 账号未运行' });
        return;
      }
      const result = await activityReader.read(
        `/api/activity/snow-village:${accountId}`,
        () => provider.getSnowVillageActivity(accountId),
      );
      res.json({
        ok: true,
        activity: result.value,
        upstreamCached: result.upstreamCached,
        upstreamCacheMs: ACTIVITY_UPSTREAM_CACHE_MS,
      });
    } catch (err) {
      if (sendActivityUnavailable(res, err)) return;
      sendProviderError(res, err);
    }
  });

  app.post('/api/activity/snow-village/operate', async (req, res) => {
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
      if (!requireConnectedAccount(res, provider, accountId, '雪乡围炉操作失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.status(409).json({ ok: false, error: '账号未运行，无法执行雪乡围炉操作' });
        return;
      }
      const result = await provider.operateSnowVillage(accountId, action, input);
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
        error: (err && err.message) || '雪乡围炉操作失败',
        ...(businessCode ? { code: businessCode } : {}),
      });
    }
  });
}

module.exports = { registerAdminSnowVillageActivityRoutes };
