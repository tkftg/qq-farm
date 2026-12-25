function requireOnlineAccount(req, res, {
  provider,
  getAccountIdFromRequest,
  canAccessAccount,
  actionLabel = '操作',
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
  const status = provider.getStatus(accountId);
  if (!status?.connection?.connected) {
    res.status(400).json({ ok: false, error: `${actionLabel}失败: 账号未运行` });
    return null;
  }
  return accountId;
}

function registerAdminCloseFriendRoutes({
  app,
  provider,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
}) {
  const ctx = { provider, getAccountIdFromRequest, canAccessAccount };

  app.get('/api/close-friends', async (req, res) => {
    const accountId = getAccountIdFromRequest(req);
    if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
    if (!canAccessAccount(req, accountId)) return res.status(403).json({ ok: false, error: '无权访问此账号' });

    try {
      const status = provider.getStatus(accountId);
      if (!status?.connection?.connected) {
        return res.json({ ok: false, error: '获取密友信息失败: 账号未运行' });
      }
      const force = req.query?.force === '1' || req.query?.force === 'true';
      const data = await provider.getCloseFriendOverview(accountId, force);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/apply', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '发送密友申请' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const relationType = Number(req.body?.relationType) || 0;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });
    if (relationType < 1 || relationType > 4) {
      return res.status(400).json({ ok: false, error: '无效的密友关系类型' });
    }

    try {
      const data = await provider.applyCloseFriend(accountId, gid, relationType);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/accept', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '同意密友申请' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const applyType = Number(req.body?.applyType) || 1;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });

    try {
      const data = await provider.acceptCloseFriend(accountId, gid, applyType);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/reject', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '拒绝密友申请' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const applyType = Number(req.body?.applyType) || 1;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });

    try {
      const data = await provider.rejectCloseFriend(accountId, gid, applyType);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/dissolve', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '解除密友关系' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const check = Number(req.body?.check) || 0;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });

    try {
      const data = await provider.dissolveCloseFriend(accountId, gid, check);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/remark', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '设置密友备注' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const remark = String(req.body?.remark || '');
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });

    try {
      const data = await provider.setCloseFriendRemark(accountId, gid, remark);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/privilege', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '设置密友特权' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });

    const setting = {};
    if (typeof req.body?.disableHelpPlant === 'boolean') {
      setting.disableHelpPlant = req.body.disableHelpPlant;
    }
    if (typeof req.body?.disableHelpHarvest === 'boolean') {
      setting.disableHelpHarvest = req.body.disableHelpHarvest;
    }

    try {
      const data = await provider.setCloseFriendPrivilege(accountId, gid, setting);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/claim-reward', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '领取密友奖励' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const oldLevel = Number(req.body?.oldLevel) || 0;
    const newLevel = Number(req.body?.newLevel) || 0;

    try {
      const data = await provider.claimCloseFriendReward(accountId, { gid, oldLevel, newLevel });
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/help-plant', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '密友帮种' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效密友 GID' });

    const seedId = Number(req.body?.seedId) || 0;
    const landIds = Array.isArray(req.body?.landIds) ? req.body.landIds : null;

    try {
      const data = await provider.helpPlantCloseFriend(accountId, gid, { seedId, landIds });
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/help-harvest', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '密友帮收' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效密友 GID' });

    const landIds = Array.isArray(req.body?.landIds) ? req.body.landIds : null;

    try {
      const data = await provider.helpHarvestCloseFriend(accountId, gid, { landIds });
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.get('/api/close-friends/intimacy-items', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '获取亲密道具' });
    if (!accountId) return;

    const freshBag = req.query?.fresh === '1' || req.query?.fresh === 'true';
    try {
      const data = await provider.getIntimacyItems(accountId, freshBag);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.get('/api/close-friends/weekly-limit', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '查询亲密度周上限' });
    if (!accountId) return;

    const gid = Number(req.query?.gid) || 0;
    const itemId = Number(req.query?.itemId) || 0;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效好友 GID' });

    try {
      const data = await provider.checkIntimacyWeeklyLimit(accountId, gid, itemId);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/use-intimacy-item', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '使用亲密道具' });
    if (!accountId) return;

    const gid = Number(req.body?.gid) || 0;
    const itemId = Number(req.body?.itemId) || 0;
    const count = Math.max(1, Number(req.body?.count) || 1);
    const landIds = Array.isArray(req.body?.landIds) ? req.body.landIds : null;
    const ignoreWeeklyLimit = req.body?.ignoreWeeklyLimit === true;
    if (gid <= 0) return res.status(400).json({ ok: false, error: '缺少有效目标 GID' });
    if (itemId <= 0) return res.status(400).json({ ok: false, error: '缺少有效道具 ID' });

    try {
      const data = await provider.useIntimacyItem(accountId, {
        gid,
        itemId,
        count,
        landIds,
        ignoreWeeklyLimit,
      });
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });

  app.post('/api/close-friends/clear-farm-social', async (req, res) => {
    const accountId = requireOnlineAccount(req, res, { ...ctx, actionLabel: '清理农场互动道具' });
    if (!accountId) return;

    const itemId = Number(req.body?.itemId) || 0;
    if (itemId <= 0) return res.status(400).json({ ok: false, error: '缺少有效道具 ID' });
    const ownerId = Number(req.body?.ownerId) || 0;

    try {
      const data = ownerId > 0
        ? await provider.clearOwnFarmSocialEvent(accountId, itemId, { ownerId })
        : await provider.clearOwnFarmSocialEvent(accountId, itemId);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });
}

module.exports = { registerAdminCloseFriendRoutes };
