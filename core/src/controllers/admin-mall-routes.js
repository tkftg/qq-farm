const { getItemById, getItemImageById, getPlantBySeedId, isSeedItem } = require("../config/gameConfig");
const { isIntimacyItem } = require("../config/intimacy-items");
const { parseMallPriceInfo, parseMallLimitInfo, parseMallItemIds, parseMallItems, MALL_SLOT_TYPES } = require("../services/mall");
const { toNum } = require("../utils/utils");

const FEATURED_MALL_GOODS_ORDER = [1002, 1003, 1006];
const INTIMACY_MALL_GOODS_IDS = new Set([10006]); // 发疯大葱
const PERMANENT_END_TIME_THRESHOLD = 2051222400; // 2035-01-01 00:00:00 UTC，区分常驻商品 2036-12-31 占位截止时间
const SHORT_TERM_LIMITED_WINDOW_SECONDS = 180 * 86400;
const MALL_GOODS_PRICE_OVERRIDES = {
  1002: 42,
  1003: 34,
  1006: 33,
};
const MALL_GOODS_META = {
  1002: {
    name: "10小时有机化肥",
    images: [
      "/game-config/seed_images_named/80011_organic_1.png",
      "/game-config/seed_images_named/80013_organic_8.png",
    ],
    layout: "horizontal",
  },
  1003: {
    name: "10小时化肥",
    images: [
      "/game-config/seed_images_named/80001_ordinary_1.png",
      "/game-config/seed_images_named/80003_ordinary_8.png",
    ],
    layout: "horizontal",
  },
  1006: {
    name: "狗粮礼包",
    images: [
      "/game-config/seed_images_named/90004_dog_food_1.png",
      "/game-config/seed_images_named/90005_dog_food_3.png",
      "/game-config/seed_images_named/90006_dog_food_5.png",
    ],
    layout: "triangle",
  },
};

function isTimeLimitedEndTime(endTime) {
  const numericEnd = toNum(endTime) || 0;
  return numericEnd > 0 && numericEnd < PERMANENT_END_TIME_THRESHOLD;
}

function isShortTermLimitedEndTime(endTime, nowSeconds = Math.floor(Date.now() / 1000)) {
  const numericEnd = toNum(endTime) || 0;
  return isTimeLimitedEndTime(numericEnd)
    && numericEnd > nowSeconds
    && (numericEnd - nowSeconds) <= SHORT_TERM_LIMITED_WINDOW_SECONDS;
}

function isActivityMallGoods(discount, nowSeconds) {
  const endTime = toNum(discount?.end_time) || 0;
  if (discount?.is_activity === true) return true;
  if (nowSeconds !== undefined) {
    return isShortTermLimitedEndTime(endTime, nowSeconds) || isTimeLimitedEndTime(endTime);
  }
  return isTimeLimitedEndTime(endTime);
}

function getDiscountItemIds(discount) {
  return (Array.isArray(discount?.item_ids) ? discount.item_ids : [discount?.item_ids])
    .flatMap(parseMallItemIds);
}

function getDiscountItems(discount) {
  const rawList = Array.isArray(discount?.item_ids) ? discount.item_ids : [discount?.item_ids];
  const parsed = rawList.flatMap(parseMallItems);
  const aggregated = new Map();
  for (const entry of parsed) {
    const itemId = toNum(entry?.itemId) || 0;
    const count = Math.max(1, toNum(entry?.count) || 1);
    if (itemId <= 0) continue;
    const prev = aggregated.get(itemId);
    if (prev) {
      prev.count += count;
    } else {
      const info = getItemById(itemId);
      const isSeed = Boolean(getPlantBySeedId(itemId) || isSeedItem(itemId));
      aggregated.set(itemId, {
        itemId,
        count,
        name: String(info?.name || `道具 #${itemId}`),
        image: getItemImageById(itemId) || "",
        isSeed,
      });
    }
  }
  return Array.from(aggregated.values());
}

function isSeedPackMallGoods(discount) {
  return getDiscountItems(discount).some(item => item.isSeed);
}

function isIntimacyMallGoods(discount) {
  const id = toNum(discount?.goods_id) || 0;
  if (INTIMACY_MALL_GOODS_IDS.has(id)) return true;
  return getDiscountItemIds(discount).some(itemId => isIntimacyItem(itemId));
}

function isLimitedShopMallGoods(discount) {
  return toNum(discount?.slot_type) === MALL_SLOT_TYPES.LIMITED_SHOP && discount?.enabled !== false;
}

function shouldExposeMallGoods(discount) {
  const id = toNum(discount?.goods_id) || 0;
  return id > 0 && (
    FEATURED_MALL_GOODS_ORDER.includes(id)
    || isActivityMallGoods(discount)
    || isIntimacyMallGoods(discount)
    || isLimitedShopMallGoods(discount)
    || isSeedPackMallGoods(discount)
  );
}

function getMallSortTier(item) {
  if (item.isSeedPack || item.isActivity) return 0;
  if (item.isIntimacyItem || item.isLimitedShop) return 1;
  return 2;
}

function compareMallGoods(left, right) {
  const leftTier = getMallSortTier(left);
  const rightTier = getMallSortTier(right);
  if (leftTier !== rightTier) return leftTier - rightTier;
  if (leftTier < 2) return left.sourceOrder - right.sourceOrder;
  return FEATURED_MALL_GOODS_ORDER.indexOf(left.goodsId)
    - FEATURED_MALL_GOODS_ORDER.indexOf(right.goodsId);
}

function getCurrencyMeta(currencyId, status) {
  const id = toNum(currencyId) || 0;
  const balances = {
    1001: status?.status?.gold,
    1002: status?.status?.coupon,
    1004: status?.status?.diamond,
    1005: status?.status?.goldBean,
  };
  const rawBalance = balances[id];
  const balanceKnown = rawBalance !== undefined && rawBalance !== null;
  const item = getItemById(id);
  return {
    currencyName: item?.name || (id > 0 ? `道具 #${id}` : ""),
    currencyBalance: balanceKnown ? Math.max(0, toNum(rawBalance)) : 0,
    balanceKnown,
  };
}

function getAuthorizedAccountId({
  req,
  res,
  getAccountIdFromRequest,
  canAccessAccount,
}) {
  const accountId = getAccountIdFromRequest(req);
  if (!accountId) {
    res.status(400).json({ ok: false, error: "Missing\x20x-account-id" });
    return null;
  }
  if (!canAccessAccount(req, accountId)) {
    res.status(403).json({ ok: false, error: "无权访问此账号" });
    return null;
  }
  return accountId;
}

function registerAdminMallRoutes({
  app,
  provider,
  adminLogger,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
}) {
  app.get("/api/shop/mall", async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const status = provider.getStatus(accountId);
      if (!status || !status.connection || !status.connection.connected) {
        return res.json({
          ok: false,
          error: "获取道具商城失败:\x20账号未运行",
        });
      }

      const discounts = await provider.getMallGoods(accountId);
      // 商城刷新会同步查询余额，使用 worker 本次上报的状态。
      const current = provider.getStatus(accountId);
      const userTicket = current?.status?.coupon || 0;
      const userDiamond = current?.status?.diamond ?? null;
      const goods = [];

      for (const [sourceOrder, discount] of discounts.entries()) {
        const id = toNum(discount.goods_id) || 0;
        if (!shouldExposeMallGoods(discount)) continue;

        const meta = MALL_GOODS_META[id] || {};

        const isFree = discount.is_free === true;
        const limitBytes = discount.limit;
        const isLimited = !!(limitBytes && (limitBytes.length === undefined || limitBytes.length > 0));
        const endTime = toNum(discount.end_time) || 0;
        const nowSeconds = Math.floor(Date.now() / 1000);
        if (endTime > 0 && nowSeconds > endTime) continue;
        const priceInfo = parseMallPriceInfo(discount.price);
        const currencyId = priceInfo.currencyId || (isFree ? 0 : 1002);
        const currencyMeta = getCurrencyMeta(currencyId, current);
        const price = MALL_GOODS_PRICE_OVERRIDES[id] || priceInfo.price;
        let limitCount = 0;
        let boughtNum = 0;
        let limitType = 0;
        if (isLimited) {
          try {
            const limitInfo = parseMallLimitInfo(limitBytes);
            if (limitInfo) {
              limitCount = limitInfo.limitCount || 0;
              boughtNum = limitInfo.boughtNum || 0;
              limitType = limitInfo.limitType || 0;
            }
          } catch {}
        }

        const isSoldOut = limitCount > 0 && boughtNum >= limitCount;
        const items = getDiscountItems(discount);
        const itemIds = items.map(entry => entry.itemId);
        const dynamicImages = items.map(entry => entry.image).filter(Boolean);
        const isSeedPack = items.some(entry => entry.isSeed);
        const isTimeLimited = isTimeLimitedEndTime(endTime);
        const isActivity = discount.is_activity === true || isTimeLimited;
        const slotType = toNum(discount.slot_type) || 0;
        const isLimitedShop = slotType === MALL_SLOT_TYPES.LIMITED_SHOP;
        const isIntimacy = isIntimacyMallGoods(discount);
        goods.push({
          id,
          goodsId: id,
          slotType,
          name: meta.name || String(discount.name || `活动商品 #${id}`),
          type: toNum(discount.type) || 0,
          itemIds,
          items,
          price,
          currencyId,
          ...currencyMeta,
          isFree,
          isLimited,
          limitCount,
          boughtNum,
          limitType,
          isSoldOut,
          isActivity,
          isSeedPack,
          isTimeLimited,
          isLimitedShop,
          isIntimacyItem: isIntimacy,
          sourceOrder,
          endTime,
          displayEndTime: isTimeLimited ? endTime : 0,
          discount: discount.discount || "",
          images: meta.images || dynamicImages,
          layout: meta.layout || "single",
          canBuy: !isSoldOut && (isFree || !currencyMeta.balanceKnown || currencyMeta.currencyBalance >= price),
        });
      }

      goods.sort(compareMallGoods);
      for (const item of goods) delete item.sourceOrder;
      res.json({ ok: true, data: goods, userTicket, userDiamond });
    } catch (error) {
      adminLogger.error("获取道具商城失败", {
        error: error.message,
        stack: error.stack,
      });
      const message = error.message || "未知错误";
      res.json({ ok: false, error: `获取道具商城失败:\x20${  message}` });
    }
  });

  app.post("/api/shop/mall/buy", async (req, res) => {
    const accountId = getAuthorizedAccountId({
      req,
      res,
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const { goodsId, count } = req.body || {};
      if (!goodsId || !count) {
        return res.status(400).json({ ok: false, error: "参数不完整" });
      }

      const data = await provider.buyMallGoods(accountId, goodsId, count);
      res.json({ ok: true, data });
    } catch (error) {
      sendProviderError(res, error);
    }
  });
}

module.exports = {
  compareMallGoods,
  getDiscountItems,
  isActivityMallGoods,
  isIntimacyMallGoods,
  isLimitedShopMallGoods,
  isSeedPackMallGoods,
  isShortTermLimitedEndTime,
  registerAdminMallRoutes,
  shouldExposeMallGoods,
};
