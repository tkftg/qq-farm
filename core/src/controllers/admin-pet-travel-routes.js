/**
 * 宠物旅行面板路由
 *
 * 只做鉴权、参数解析、业务错误码透传与转发，业务逻辑在 worker 里（services/pet-travel*）。
 *
 * 读：
 *   GET  /api/pet-travel            获取宠物旅行全量状态（等级/宠物/行囊/商店/信件/待结算）
 *   GET  /api/pet-travel/map        获取地图城市解锁进度
 *   GET  /api/pet-travel/diaries    分页获取旅行游记
 *
 * 写：
 *   POST /api/pet-travel/operate        手动触发一轮自动化
 *   POST /api/pet-travel/depart         手动选择狗狗与行囊出发
 *   POST /api/pet-travel/claim-initial  领取初始旅行物资
 *   POST /api/pet-travel/claim-settle   领取归来结算奖励
 *   POST /api/pet-travel/claim-letter   领取指定信件奖励
 *   POST /api/pet-travel/buy            购买商店物品（钻石/非金币商品未二次确认返回 400 + DIAMOND_CONFIRM_REQUIRED）
 */

function requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount) {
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

function handleRouteError(res, error, sendProviderError) {
  const code = error && error.business === true && typeof error.code === 'string'
    ? error.code
    : '';
  if (code) {
    res.status(400).json({
      ok: false,
      error: (error && error.message) || '操作失败',
      code,
    });
    return;
  }
  sendProviderError(res, error);
}

function registerAdminPetTravelRoutes({
  app,
  provider,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
}) {
  const withAccount = handler => async (req, res) => {
    const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
    if (!accountId) return;
    try {
      await handler(accountId, req, res);
    } catch (error) {
      handleRouteError(res, error, sendProviderError);
    }
  };

  app.get('/api/pet-travel', withAccount(async (accountId, req, res) => {
    const force = String((req.query && req.query.force) || '') === '1';
    res.json({ ok: true, data: await provider.getPetTravel(accountId, force) });
  }));

  app.get('/api/pet-travel/map', withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getPetTravelMap(accountId) });
  }));

  app.get('/api/pet-travel/diaries', withAccount(async (accountId, req, res) => {
    const beforeTripId = Number((req.query && req.query.beforeTripId) || 0) || 0;
    const limit = Number((req.query && req.query.limit) || 20) || 20;
    res.json({ ok: true, data: await provider.getPetTravelDiaries(accountId, beforeTripId, limit) });
  }));

  app.post('/api/pet-travel/operate', withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.doPetTravelOp(accountId) });
  }));

  app.post('/api/pet-travel/depart', withAccount(async (accountId, req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    res.json({ ok: true, data: await provider.petTravelDepart(accountId, body) });
  }));

  app.post('/api/pet-travel/claim-initial', withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.petTravelClaimInitial(accountId) });
  }));

  app.post('/api/pet-travel/claim-settle', withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.petTravelClaimSettle(accountId) });
  }));

  app.post('/api/pet-travel/claim-letter', withAccount(async (accountId, req, res) => {
    const uid = Number((req.body && req.body.uid) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelClaimLetter(accountId, uid) });
  }));

  app.post('/api/pet-travel/buy', withAccount(async (accountId, req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    res.json({
      ok: true,
      data: await provider.petTravelBuyGoods(accountId, {
        goodsId: Number(body.goodsId) || 0,
        num: Number(body.num) || 1,
        confirmDiamond: body.confirmDiamond === true,
      }),
    });
  }));

  app.post('/api/pet-travel/deploy-dog', withAccount(async (accountId, req, res) => {
    const dogId = Number((req.body && req.body.dogId) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelDeployDog(accountId, dogId) });
  }));

  app.post('/api/pet-travel/withdraw-dog', withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.petTravelWithdrawDog(accountId) });
  }));

  app.get('/api/pet-travel/invites', withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getPetTravelInvites(accountId) });
  }));

  app.post('/api/pet-travel/invite', withAccount(async (accountId, req, res) => {
    const gids = Array.isArray(req.body && req.body.gids) ? req.body.gids : [];
    res.json({ ok: true, data: await provider.petTravelSendInvite(accountId, gids) });
  }));

  // ─── 旅行纪念（明信片图册）───
  app.get('/api/pet-travel/card-book', withAccount(async (accountId, req, res) => {
    const force = String((req.query && req.query.force) || '') === '1';
    res.json({ ok: true, data: await provider.getPetTravelCardBook(accountId, force) });
  }));

  app.post('/api/pet-travel/card-book/unlock', withAccount(async (accountId, req, res) => {
    const cardId = Number((req.body && req.body.cardId) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelUnlockCard(accountId, cardId) });
  }));

  app.post('/api/pet-travel/card-book/claim-progress', withAccount(async (accountId, req, res) => {
    const rewardId = Number((req.body && req.body.rewardId) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelClaimCardProgress(accountId, rewardId) });
  }));

  app.post('/api/pet-travel/card-book/clear-new', withAccount(async (accountId, req, res) => {
    const cardIds = Array.isArray(req.body && req.body.cardIds) ? req.body.cardIds : [];
    res.json({ ok: true, data: await provider.petTravelClearNewCards(accountId, cardIds) });
  }));

  app.get('/api/pet-travel/card-book/friend-counts', withAccount(async (accountId, req, res) => {
    const cardId = Number((req.query && req.query.cardId) || 0) || 0;
    res.json({ ok: true, data: await provider.getPetTravelCardFriendCounts(accountId, cardId) });
  }));

  app.post('/api/pet-travel/card-book/gift', withAccount(async (accountId, req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    res.json({
      ok: true,
      data: await provider.petTravelGiftCard(
        accountId,
        Number(body.cardId) || 0,
        Number(body.receiverGid) || 0,
      ),
    });
  }));

  app.post('/api/pet-travel/card-book/request', withAccount(async (accountId, req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    res.json({
      ok: true,
      data: await provider.petTravelRequestCard(
        accountId,
        Number(body.cardId) || 0,
        Number(body.targetGid) || 0,
      ),
    });
  }));

  app.post('/api/pet-travel/card-book/claim-gift', withAccount(async (accountId, req, res) => {
    const messageId = String((req.body && req.body.messageId) || '').trim();
    res.json({ ok: true, data: await provider.petTravelClaimCardGift(accountId, messageId) });
  }));

  app.post('/api/pet-travel/card-book/agree-request', withAccount(async (accountId, req, res) => {
    const messageId = String((req.body && req.body.messageId) || '').trim();
    res.json({ ok: true, data: await provider.petTravelAgreeCardRequest(accountId, messageId) });
  }));

  app.post('/api/pet-travel/card-book/reject-request', withAccount(async (accountId, req, res) => {
    const messageId = String((req.body && req.body.messageId) || '').trim();
    res.json({ ok: true, data: await provider.petTravelRejectCardRequest(accountId, messageId) });
  }));

  // ─── 旅行纪念（文创藏品）───
  app.get('/api/pet-travel/relics', withAccount(async (accountId, req, res) => {
    const force = String((req.query && req.query.force) || '') === '1';
    res.json({ ok: true, data: await provider.getPetTravelRelics(accountId, force) });
  }));

  app.post('/api/pet-travel/relics/upgrade', withAccount(async (accountId, req, res) => {
    const collectionId = Number((req.body && req.body.collectionId) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelUpgradeRelic(accountId, collectionId) });
  }));

  app.post('/api/pet-travel/relics/display', withAccount(async (accountId, req, res) => {
    const collectionId = Number((req.body && req.body.collectionId) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelSwitchRelicDisplay(accountId, collectionId) });
  }));

  app.post('/api/pet-travel/relics/clear-new', withAccount(async (accountId, req, res) => {
    const collectionId = Number((req.body && req.body.collectionId) || 0) || 0;
    res.json({ ok: true, data: await provider.petTravelClearRelicNew(accountId, collectionId) });
  }));

  app.post('/api/pet-travel/relics/claim-score-reward', withAccount(async (accountId, _req, res) => {
    res.json({ ok: true, data: await provider.petTravelClaimRelicScoreReward(accountId) });
  }));
}

module.exports = { registerAdminPetTravelRoutes };
