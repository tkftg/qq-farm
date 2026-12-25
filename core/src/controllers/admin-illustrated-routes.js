const {
  buildIllustratedItem,
  getSeedShopGoodsMap,
  getUserLevel,
  sortIllustratedItems,
  summarizeIllustratedItems,
} = require("./admin-illustrated-helpers");
const {
  registerAdminIllustratedPurchaseRoutes,
} = require("./admin-illustrated-purchase-routes");
const { getNongmePlantData } = require("../services/nongme-plant-data");

function getAuthorizedAccountId(req, res, { getAccountIdFromRequest, canAccessAccount }) {
  const accountId = getAccountIdFromRequest(req);
  if (!accountId) {
    res.status(400).json({
      ok: false,
      error: "Missing x-account-id",
    });
    return null;
  }

  if (!canAccessAccount(req, accountId)) {
    res.status(403).json({
      ok: false,
      error: "无权访问此账号",
    });
    return null;
  }

  return accountId;
}

function registerAdminIllustratedRoutes({
  app,
  provider,
  adminLogger,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
}) {
  const routeContext = {
    provider,
    adminLogger,
    getAccountIdFromRequest,
    canAccessAccount,
    sendProviderError,
  };

  registerAdminIllustratedPurchaseRoutes({
    app,
    ...routeContext,
  });

  app.get("/api/illustrated", async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;

    try {
      const refresh = req.query.refresh === "true";
      const illustratedType = Number(req.query.illustrated_type) || 1;
      const userLevel = getUserLevel(provider, accountId);

      adminLogger.info("获取图鉴列表请求", {
        accountId,
        refresh,
        illustratedType,
      });

      const [seedGoodsMap, illustratedList, nongmeData] = await Promise.all([
        getSeedShopGoodsMap({
          provider,
          accountId,
          adminLogger,
          tolerateFailure: true,
        }),
        provider.getIllustratedList(accountId, refresh, illustratedType),
        getNongmePlantData(refresh),
      ]);

      adminLogger.info("图鉴列表数据", {
        itemsCount: illustratedList?.items?.length || 0,
        hasRaw: !!illustratedList?.__raw,
        rawCount: illustratedList?.__raw?.rawItemCount || 0,
      });

      const items = sortIllustratedItems(
        (illustratedList?.items || []).map(item =>
          buildIllustratedItem(item, {
            seedGoodsMap,
            userLevel,
            adminLogger,
            nongmeFruitMap: nongmeData.byFruitId,
          }),
        ),
      );
      const summary = {
        ...summarizeIllustratedItems(items),
        hasClaimableReward: !!illustratedList?.has_claimable_reward,
        hasClaimedReward: !!illustratedList?.has_claimed_reward,
        currentLevel: Number(illustratedList?.level) || 0,
        currentScore: Number(illustratedList?.current_score) || 0,
        nextScore: Number(illustratedList?.next_score) || 0,
        buffEffects: Array.isArray(illustratedList?.buff_effects)
          ? illustratedList.buff_effects.map(b => ({
              effectType: Number(b?.effect_type ?? b?.attr_id) || 0,
              value: Number(b?.value ?? b?.attr_value) || 0,
            })).filter(b => b.effectType > 0)
          : [],
      };

      adminLogger.info("图鉴列表返回", {
        total: summary.total,
        unlocked: summary.unlocked,
        canBuy: summary.canBuy,
        userLevel,
      });

      res.json({
        ok: true,
        data: {
          items,
          summary,
          userLevel,
        },
      });
    } catch (err) {
      adminLogger.error("获取图鉴列表失败", {
        error: err.message,
        stack: err.stack,
      });
      sendProviderError(res, err);
    }
  });

  app.post("/api/illustrated/claim", async (req, res) => {
    const accountId = getAuthorizedAccountId(req, res, routeContext);
    if (!accountId) return;
    try {
      const rawType = Number(req.body?.illustrated_type ?? req.body?.type);
      const illustratedType = rawType === 2 ? 2 : 1;
      const reply = await provider.claimIllustratedRewards(accountId, illustratedType);
      const items = (Array.isArray(reply?.items) ? reply.items : []).map(it => ({
        id: Number(it?.id) || 0,
        count: Number(it?.count) || 0,
      })).filter(it => it.id > 0 && it.count > 0);
      res.json({
        ok: true,
        data: {
          items,
          claimedLevelIds: Array.isArray(reply?.claimed_level_ids) ? reply.claimed_level_ids.map(Number) : [],
          currentLevel: Number(reply?.current_level) || 0,
        },
      });
    } catch (err) {
      adminLogger.error("领取图鉴奖励失败", { error: err.message });
      sendProviderError(res, err);
    }
  });
}

module.exports = { registerAdminIllustratedRoutes };
