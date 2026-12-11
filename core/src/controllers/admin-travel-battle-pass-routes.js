/**
 * 川蜀纪行（游历战令 / GrowthFund，2026122500 族）读加写与面板手动操作路由
 */
const {
  getAuthorizedAccountId,
  requireConnectedAccount,
  sendActivityUnavailable,
} = require('./admin-activity-route-helpers');
const { createActivityReadCache, ACTIVITY_UPSTREAM_CACHE_MS } = require('./activity-read-cache');
const { MANUAL_ACTIONS } = require('../services/travel-battle-pass-activity');

function registerAdminTravelBattlePassRoutes({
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

  app.get('/api/activity/travel-battle-pass', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    try {
      if (!requireConnectedAccount(res, provider, accountId, '获取川蜀纪行失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.json({ ok: false, error: '获取川蜀纪行失败: 账号未运行' });
        return;
      }
      const result = await activityReader.read(
        `/api/activity/travel-battle-pass:${accountId}`,
        () => provider.getTravelBattlePassActivity(accountId),
      );
      res.json({
        ok: true,
        activity: result.value,
        upstreamCached: result.upstreamCached,
        upstreamCacheMs: ACTIVITY_UPSTREAM_CACHE_MS,
      });
    } catch (err) {
      if (err?.business === true && err.code === 'TRAVEL_BATTLE_PASS_ENDED') {
        res.json({ ok: false, unavailable: true, expired: true, error: err.message || '川蜀纪行已过截止时间' });
        return;
      }
      if (sendActivityUnavailable(res, err)) return;
      sendProviderError(res, err);
    }
  });

  app.post('/api/activity/travel-battle-pass/operate', async (req, res) => {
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
      if (!requireConnectedAccount(res, provider, accountId, '川蜀纪行操作失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.status(409).json({ ok: false, error: '账号未运行，无法执行川蜀纪行操作' });
        return;
      }
      const result = await provider.operateTravelBattlePass(accountId, action, input);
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
        error: (err && err.message) || '川蜀纪行操作失败',
        ...(businessCode ? { code: businessCode } : {}),
      });
    }
  });
}

module.exports = { registerAdminTravelBattlePassRoutes };
