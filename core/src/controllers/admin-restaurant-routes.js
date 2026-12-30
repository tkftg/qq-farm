/**
 * 餐厅面板路由（第一阶段：只读展示 + 零成本高频日常手动触发）
 *
 * 读：
 *   GET  /api/restaurant           餐厅只读总览（等级/装扮/菜槽库存/订单/垃圾/员工/任务/每日状态）
 *
 * 写：
 *   POST /api/restaurant/operate   手动触发第一阶段零成本操作（all / orders / clean / wage / benefit / share / task）
 */

function sendMissingAccount(res, statusCode = 400) {
  const payload = { ok: false, error: "Missing x-account-id" };
  return statusCode ? res.status(statusCode).json(payload) : res.json(payload);
}

function requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount, missingStatusCode = 400) {
  const accountId = getAccountIdFromRequest(req);
  if (!accountId) {
    sendMissingAccount(res, missingStatusCode);
    return null;
  }

  if (!canAccessAccount(req, accountId)) {
    res.status(403).json({ ok: false, error: "无权访问此账号" });
    return null;
  }

  return accountId;
}

const RESTAURANT_OPS = new Set([
  "all",
  "orders",
  "clean",
  "restock",
  "research",
  "decor",
  "trust_check",
  "wage",
  "study",
  "evict",
  "benefit",
  "share",
  "task",
  "activities",
  "visit",
]);

const SUB_ACTION_WHITELIST = {
  profile: new Set(["create", "rename", "set_character"]),
  activities: new Set([
    "claim_signin",
    "claim_boom_plan",
    "claim_reunion_all",
    "claim_reunion_self",
    "claim_newbie_redpack",
    "claim_all",
    "resolve_gift",
    "relations",
  ]),
  tasks: new Set(["claim_task", "claim_all", "claim_active"]),
  bag: new Set(["use", "sell"]),
  recipes: new Set(["select_cuisine", "research", "speed_up", "trial", "reveal", "restock", "replace", "recycle"]),
  staff: new Set([
    "hire",
    "change_job",
    "preview_dismiss",
    "dismiss",
    "preview_resign",
    "resign",
    "claim_wage",
    "claim_reward",
    "trust_check_start",
  ]),
  build: new Set([
    "switch_layout",
    "buy_layout",
    "rename_layout",
    "expand",
    "upgrade_furniture",
    "buy_furniture_good",
    "preview_smart_decor",
    "apply_smart_decor",
  ]),
  study: new Set(["candidates", "dispatch", "recall", "pay_tuition", "evict", "expose"]),
  mall: new Set(["buy"]),
};

function registerAdminRestaurantRoutes({
  app,
  provider,
  getAccountIdFromRequest,
  canAccessAccount,
  sendProviderError,
}) {
  const withAccount = (handler) => async (req, res) => {
    const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
    if (!accountId)
      return;
    try {
      await handler(accountId, req, res);
    }
    catch (error) {
      sendProviderError(res, error);
    }
  };

  app.get("/api/restaurant", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurant(accountId) });
  }));

  app.post("/api/restaurant/operate", withAccount(async (accountId, req, res) => {
    const opType = String((req.body && req.body.op) || "all");
    if (!RESTAURANT_OPS.has(opType)) {
      res.status(400).json({ ok: false, error: `不支持的餐厅操作类型: ${opType}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantOp(accountId, opType) });
  }));

  // ─── 餐厅三大活动（开业大吉 / 爆单计划 / 餐厅相聚）───
  app.get("/api/restaurant/activities", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "activities") });
  }));

  app.post("/api/restaurant/activities/claim", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "claim_all");
    if (!SUB_ACTION_WHITELIST.activities.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的活动领取动作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "activities", action, body) });
  }));

  // ─── 餐厅任务系统（成长/每日/活跃度宝箱）───
  app.get("/api/restaurant/tasks", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "tasks") });
  }));

  app.post("/api/restaurant/tasks/claim", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "claim_all");
    if (!SUB_ACTION_WHITELIST.tasks.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的任务操作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "tasks", action, body) });
  }));

  // ─── 餐厅独立仓库与外卖 ───
  app.get("/api/restaurant/bag", withAccount(async (accountId, req, res) => {
    const tabId = Number((req.query && req.query.tabId) || 0) || 0;
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "bag", { tabId }) });
  }));

  app.post("/api/restaurant/bag/use", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "bag", "use", req.body || {}) });
  }));

  app.post("/api/restaurant/bag/sell", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "bag", "sell", req.body || {}) });
  }));

  // ─── 餐厅菜谱系统 ───
  app.get("/api/restaurant/recipes", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "recipes") });
  }));

  app.post("/api/restaurant/recipes/action", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "");
    if (!SUB_ACTION_WHITELIST.recipes.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的菜谱操作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "recipes", action, body) });
  }));

  // ─── 餐厅工作与雇佣系统 ───
  app.get("/api/restaurant/staff", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "staff") });
  }));

  app.post("/api/restaurant/staff/action", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "");
    if (!SUB_ACTION_WHITELIST.staff.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的工作操作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "staff", action, body) });
  }));

  // ─── 餐厅装修与布局系统 ───
  app.get("/api/restaurant/build", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "build") });
  }));

  app.post("/api/restaurant/build/action", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "");
    if (!SUB_ACTION_WHITELIST.build.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的装修操作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "build", action, body) });
  }));

  // ─── 餐厅基础建档/改名/切换形象 ───
  app.post("/api/restaurant/profile/action", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "");
    if (!SUB_ACTION_WHITELIST.profile.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的餐厅基础操作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "profile", action, body) });
  }));

  // ─── 餐厅学艺/偷师独立系统 ───
  app.get("/api/restaurant/study", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "study") });
  }));

  app.post("/api/restaurant/study/action", withAccount(async (accountId, req, res) => {
    const body = req.body || {};
    const action = String(body.action || "");
    if (!SUB_ACTION_WHITELIST.study.has(action)) {
      res.status(400).json({ ok: false, error: `不支持的学艺操作: ${action}` });
      return;
    }
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "study", action, body) });
  }));

  // ─── 餐厅礼包/限时商城系统 ───
  app.get("/api/restaurant/mall", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.getRestaurantSubPanel(accountId, "mall") });
  }));

  app.post("/api/restaurant/mall/buy", withAccount(async (accountId, req, res) => {
    res.json({ ok: true, data: await provider.doRestaurantSubAction(accountId, "mall", "buy", req.body || {}) });
  }));
}

module.exports = { registerAdminRestaurantRoutes, RESTAURANT_OPS, SUB_ACTION_WHITELIST };
