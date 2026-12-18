/**
 * 邀友兑好礼（FriendRecallUI / BDLink，2026121600 族）读加写与面板手动操作路由
 */
const {
  getAuthorizedAccountId,
  requireConnectedAccount,
  sendActivityUnavailable,
} = require('./admin-activity-route-helpers');
const { createActivityReadCache, ACTIVITY_UPSTREAM_CACHE_MS } = require('./activity-read-cache');
const { QUERY_KINDS, MANUAL_ACTIONS } = require('../services/invite-gift-activity');

function registerAdminInviteGiftActivityRoutes({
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

  app.get('/api/activity/invite-gift', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    try {
      if (!requireConnectedAccount(res, provider, accountId, '获取邀友兑好礼失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.json({ ok: false, error: '获取邀友兑好礼失败: 账号未运行' });
        return;
      }
      const result = await activityReader.read(
        `/api/activity/invite-gift:${accountId}`,
        () => provider.getInviteGiftActivity(accountId),
      );
      res.json({
        ok: true,
        activity: result.value,
        upstreamCached: result.upstreamCached,
        upstreamCacheMs: ACTIVITY_UPSTREAM_CACHE_MS,
      });
    } catch (err) {
      if (err?.business === true && err.code === 'INVITE_GIFT_ENDED') {
        res.json({ ok: false, unavailable: true, expired: true, error: err.message || '邀友兑好礼已过截止时间' });
        return;
      }
      if (sendActivityUnavailable(res, err)) return;
      sendProviderError(res, err);
    }
  });

  app.get('/api/activity/invite-gift/query', async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    const kind = String(req.query?.kind || '').trim();
    if (!QUERY_KINDS.has(kind)) {
      res.status(400).json({ ok: false, error: `未开放的查询类型: ${kind || '(空)'}` });
      return;
    }
    try {
      if (!requireConnectedAccount(res, provider, accountId, '邀友兑好礼查询失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.status(409).json({ ok: false, error: '账号未运行，无法执行邀友兑好礼查询' });
        return;
      }
      const result = await activityReader.read(
        `/api/activity/invite-gift/query:${kind}:${accountId}`,
        () => provider.queryInviteGift(accountId, kind),
      );
      res.json({ ok: true, ...(result.value || {}), upstreamCached: result.upstreamCached });
    } catch (err) {
      const businessCode = err && err.business === true && typeof err.code === 'string'
        ? err.code
        : '';
      if (businessCode) {
        res.status(400).json({ ok: false, error: (err && err.message) || '邀友兑好礼查询失败', code: businessCode });
        return;
      }
      sendProviderError(res, err);
    }
  });

  app.post('/api/activity/invite-gift/operate', async (req, res) => {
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
      if (!requireConnectedAccount(res, provider, accountId, '邀友兑好礼操作失败: 账号未运行'))
        return;
      const running = await provider.isAccountRunning(accountId);
      if (!running) {
        res.status(409).json({ ok: false, error: '账号未运行，无法执行邀友兑好礼操作' });
        return;
      }
      const result = await provider.operateInviteGift(accountId, action, input);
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
        error: (err && err.message) || '邀友兑好礼操作失败',
        ...(businessCode ? { code: businessCode } : {}),
      });
    }
  });
}

module.exports = { registerAdminInviteGiftActivityRoutes };
