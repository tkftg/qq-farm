function getAuthorizedAccountId({
  req,
  res,
  getAccountIdFromRequest,
  canAccessAccount,
}) {
  const accountId = getAccountIdFromRequest(req);
  if (!accountId) {
    res.status(400).json({ ok: false, error: 'Missing x-account-id' });
    return null;
  }
  if (!canAccessAccount(req, accountId)) {
    res.status(403).json({ ok: false, error: '无权访问此账号' });
    return null;
  }
  return accountId;
}

function sendRouteError(res, error, sendProviderError) {
  if (error && (error.code === 'DIAMOND_CONFIRM_REQUIRED' || error.business === true)) {
    return res.status(400).json({
      ok: false,
      code: error.code || 'BUSINESS_ERROR',
      error: error.message,
    });
  }
  return sendProviderError(res, error);
}

function registerAdminRareShopRoutes({
  app,
  provider,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
}) {
  app.get('/api/shop/rare', async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const status = provider.getStatus(accountId);
      if (!status?.connection?.connected) {
        return res.json({ ok: false, error: '获取稀有商店失败: 账号未运行' });
      }
      const force = req.query?.force === '1' || req.query?.force === 'true';
      const data = await provider.getRareShop(accountId, force);
      res.json({ ok: true, data });
    } catch (error) {
      sendRouteError(res, error, sendProviderError);
    }
  });

  app.post('/api/shop/rare/buy', async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    const slot = Number(req.body?.slot);
    const count = Math.max(1, Number(req.body?.count) || 1);
    const version = Number(req.body?.version) || 0;
    const confirmDiamond = req.body?.confirmDiamond === true;

    if (!Number.isInteger(slot) || slot < 0) {
      return res.status(400).json({ ok: false, error: '缺少有效的稀有商店槽位' });
    }

    try {
      const status = provider.getStatus(accountId);
      if (!status?.connection?.connected) {
        return res.status(400).json({ ok: false, error: '购买失败: 账号未运行' });
      }
      const data = await provider.buyRareShopGoods(accountId, {
        slot,
        count,
        version,
        confirmDiamond,
      });
      res.json({ ok: true, data });
    } catch (error) {
      sendRouteError(res, error, sendProviderError);
    }
  });

  app.post('/api/shop/rare/refresh', async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    const version = Number(req.body?.version) || 0;
    const confirmDiamond = req.body?.confirmDiamond === true;

    try {
      const status = provider.getStatus(accountId);
      if (!status?.connection?.connected) {
        return res.status(400).json({ ok: false, error: '刷新失败: 账号未运行' });
      }
      const data = await provider.refreshRareShop(accountId, {
        version,
        confirmDiamond,
      });
      res.json({ ok: true, data });
    } catch (error) {
      sendRouteError(res, error, sendProviderError);
    }
  });

  app.post('/api/shop/rare/refresh-ad', async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const status = provider.getStatus(accountId);
      if (!status?.connection?.connected) {
        return res.status(400).json({ ok: false, error: '广告刷新失败: 账号未运行' });
      }
      const data = await provider.refreshRareShopByAd(accountId);
      res.json({ ok: true, data });
    } catch (error) {
      sendRouteError(res, error, sendProviderError);
    }
  });

  app.post('/api/shop/rare/run-auto', async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const status = provider.getStatus(accountId);
      if (!status?.connection?.connected) {
        return res.status(400).json({ ok: false, error: '执行失败: 账号未运行' });
      }
      const data = await provider.runRareShopAutoBuy(accountId);
      res.json({ ok: true, data });
    } catch (error) {
      sendRouteError(res, error, sendProviderError);
    }
  });
}

module.exports = { registerAdminRareShopRoutes };
