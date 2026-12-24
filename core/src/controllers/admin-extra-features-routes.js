/**
 * 扩展功能管理端路由：
 * ① 成就系统（/api/achieve/*）
 * ② 二十四节气 V2（/api/solar-terms-v2/*）
 * ③ 天气与天气采集瓶（/api/weather/*）
 * ④ 兑换码（/api/giftcode/*）
 * ⑤ 订单系统（/api/orders/*）
 * ⑥ 看家犬扩展（/api/dog/*：加狗粮、查/喂好友狗、激活/购买、改名、守护日志）
 * ⑦ 密友申请标记已读（/api/close-friends/mark-applications-viewed）
 * ⑧ 留言板（/api/msgboard/*）
 */

function requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount) {
    const accountId = getAccountIdFromRequest(req);
    if (!accountId) {
        res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        return null;
    }
    if (!canAccessAccount(req, accountId)) {
        res.status(403).json({ ok: false, error: '无权访问该账号' });
        return null;
    }
    return accountId;
}

function registerAdminExtraFeaturesRoutes({
    app,
    provider,
    getAccountIdFromRequest,
    canAccessAccount,
    sendProviderError,
}) {
    // 按账号分发至独立 worker，仅允许 panel-actions 中列出的业务动作。
    app.post('/api/panel/:action', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const data = await provider.runPanelAction(accountId, req.params.action, req.body || {});
            res.json({ ok: true, data });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ① 成就系统 ====================
    app.get('/api/achieve', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const force = req.query.force === '1' || req.query.force === 'true';
            const scopeKind = Number(req.query.scopeKind) || 1;
            const scopeId = Number(req.query.scopeId) || 0;
            res.json({ ok: true, data: await provider.getAchieveOverview(accountId, { scopeKind, scopeId, force }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/achieve/claim-goal', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.claimAchieveGoal(accountId, {
                    goalId: Number(body.goalId) || 0,
                    scopeKind: Number(body.scopeKind) || 1,
                    scopeId: Number(body.scopeId) || 0,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/achieve/claim-level', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.claimAchieveLevel(accountId, {
                    scopeKind: Number(body.scopeKind) || 1,
                    scopeId: Number(body.scopeId) || 0,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/achieve/claim-all', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.claimAllAchieveRewards(accountId, {
                    scopeKind: Number(body.scopeKind) || 1,
                    scopeId: Number(body.scopeId) || 0,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ② 节气 V2 ====================
    app.get('/api/solar-terms-v2', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const force = req.query.force === '1' || req.query.force === 'true';
            res.json({ ok: true, data: await provider.getSolarTermsV2Overview(accountId, { force }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/solar-terms-v2/claim', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const id = Number(req.body?.id) || 0;
            res.json({ ok: true, data: await provider.claimSolarTermsV2(accountId, id) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/solar-terms-v2/answer', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const id = Number(req.body?.id) || 0;
            const optionIndex = Number(req.body?.optionIndex);
            res.json({ ok: true, data: await provider.answerSolarTermsV2(accountId, id, optionIndex) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/solar-terms-v2/claim-season', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const id = Number(req.body?.id) || 0;
            res.json({ ok: true, data: await provider.claimSolarSeasonV2(accountId, id) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/solar-terms-v2/claim-all', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.claimAllSolarTermsV2Rewards(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ③ 天气 & 天气采集瓶 ====================
    app.get('/api/weather', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const force = req.query.force === '1' || req.query.force === 'true';
            res.json({ ok: true, data: await provider.getWeatherOverview(accountId, { force }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/weather/draw', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.drawWeatherBottle(accountId, {
                    freeCount: Number(body.freeCount) || 0,
                    paidCount: Number(body.paidCount) || 0,
                    hostGid: Number(body.hostGid) || 0,
                    activityId: Number(body.activityId) || 0,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ④ 兑换码 ====================
    app.get('/api/giftcode/history', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.getGiftCodeHistory(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/giftcode/redeem', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const code = String(req.body?.code || '').trim();
            res.json({ ok: true, data: await provider.redeemGiftCode(accountId, code) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑤ 订单系统 ====================
    app.get('/api/orders', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const force = req.query.force === '1' || req.query.force === 'true';
            res.json({ ok: true, data: await provider.getOrderPanel(accountId, { force }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/orders/submit', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const slotIndex = Number(req.body?.slotIndex);
            const instanceId = String(req.body?.instanceId || '');
            res.json({ ok: true, data: await provider.submitOrder(accountId, slotIndex, instanceId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/orders/refresh', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const slotIndex = Number(req.body?.slotIndex);
            res.json({ ok: true, data: await provider.refreshOrder(accountId, slotIndex) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/orders/submit-all', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.submitAllSubmittableOrders(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑥ 看家犬扩展（喂好友狗/加狗粮/激活/改名/日志） ====================
    app.post('/api/dog/add-food', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const foodId = Number(req.body?.foodId) || 0;
            const count = Number(req.body?.count) || 1;
            res.json({ ok: true, data: await provider.addOwnDogFood(accountId, foodId, count) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.get('/api/dog/friend-feed-info', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const hostGid = Number(req.query.gid) || 0;
            res.json({ ok: true, data: await provider.getFriendDogFeedInfo(accountId, hostGid) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/dog/feed-friend', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.feedFriendDog(accountId, Number(body.gid) || 0, {
                    foods: Array.isArray(body.foods) ? body.foods : [],
                    fill: body.fill === true,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/dog/activate', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const dogId = Number(req.body?.dogId) || 0;
            res.json({ ok: true, data: await provider.activateDog(accountId, dogId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/dog/buy-activate', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const dogId = Number(req.body?.dogId) || 0;
            const price = Number(req.body?.price) || 0;
            res.json({ ok: true, data: await provider.buyAndActivateDog(accountId, dogId, price) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/dog/rename', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const dogId = Number(req.body?.dogId) || 0;
            const name = String(req.body?.name || '');
            res.json({ ok: true, data: await provider.setDogCustomName(accountId, dogId, name) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.get('/api/dog/protect-logs', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const from = Number(req.query.from) || 0;
            const count = Number(req.query.count) || 20;
            const filterType = Number(req.query.filterType) || 0;
            res.json({ ok: true, data: await provider.getDogProtectLogs(accountId, { from, count, filterType }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑦ 密友申请标记已读 ====================
    app.post('/api/close-friends/mark-applications-viewed', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const fromGids = Array.isArray(req.body?.fromGids) ? req.body.fromGids : [];
            res.json({ ok: true, data: await provider.markCloseFriendApplicationsViewed(accountId, fromGids) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑧ 留言板 ====================
    app.get('/api/msgboard/messages', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const gid = Number(req.query.gid) || 0;
            const page = Number(req.query.page) || 1;
            const pageSize = Number(req.query.pageSize) || 20;
            res.json({ ok: true, data: await provider.getMsgBoardMessages(accountId, { gid, page, pageSize }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/post', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.postMsgBoardMessage(accountId, {
                    ownerGid: Number(body.ownerGid) || 0,
                    content: String(body.content || ''),
                    visibility: Number(body.visibility) || 1,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/reply', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.postMsgBoardReply(accountId, {
                    parentId: String(body.parentId || ''),
                    content: String(body.content || ''),
                    replyToId: String(body.replyToId || ''),
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/delete', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const entryId = String(req.body?.entryId || '');
            res.json({ ok: true, data: await provider.deleteMsgBoardEntry(accountId, entryId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/like', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.likeMsgBoardEntry(accountId, {
                    entryId: String(body.entryId || ''),
                    isLike: body.isLike !== false,
                    entryType: Number(body.entryType) || 1,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/pin', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.pinMsgBoardEntry(accountId, {
                    entryId: String(body.entryId || ''),
                    pinned: body.pinned !== false,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.get('/api/msgboard/interactions', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const page = Number(req.query.page) || 1;
            const pageSize = Number(req.query.pageSize) || 20;
            res.json({ ok: true, data: await provider.getMsgBoardInteractions(accountId, { page, pageSize }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/interactions/delete', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const interactionIds = Array.isArray(req.body?.interactionIds) ? req.body.interactionIds : [];
            res.json({ ok: true, data: await provider.deleteMsgBoardInteractions(accountId, interactionIds) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/profile', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.setMsgBoardProfile(accountId, {
                    welcomeMessage: String(body.welcomeMessage || ''),
                    authPrompted: body.authPrompted === true,
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/msgboard/closed', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.setMsgBoardClosed(accountId, req.body?.closed === true) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑨ 牧场装饰与装饰奖励 ====================
    app.get('/api/ranch-decor', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const force = req.query.force === '1' || req.query.force === 'true';
            const clearRedDot = req.query.clearRedDot === '1' || req.query.clearRedDot === 'true';
            res.json({ ok: true, data: await provider.getRanchDecorOverview(accountId, { force, clearRedDot }) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/ranch-decor/place', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.placeRanchDecor(accountId, req.body || {}) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/ranch-decor/recall', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.recallRanchDecor(accountId, req.body?.entityId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/ranch-decor/claim', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.claimRanchDecorRewards(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑩ 地块扫雪 / 社交道具清理 ====================
    app.get('/api/land-social', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.getOwnLandSocialItems(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/land-social/clean', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const body = req.body || {};
            res.json({
                ok: true,
                data: await provider.cleanLandSocialItems(accountId, {
                    landIds: Array.isArray(body.landIds) ? body.landIds : [],
                    itemIds: Array.isArray(body.itemIds) ? body.itemIds : [],
                }),
            });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑪ 变异图鉴 ====================
    app.get('/api/mutant-book', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.getMutantBookOverview(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/mutant-book/read', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.markMutantBookRead(accountId, Number(req.body?.bookType) || 0) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    // ==================== ⑫ 弱引导任务领奖 ====================
    app.get('/api/guide', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            res.json({ ok: true, data: await provider.getGuideOverview(accountId) });
        } catch (error) {
            sendProviderError(res, error);
        }
    });

    app.post('/api/guide/claim', async (req, res) => {
        const accountId = requireAccessibleAccount(req, res, getAccountIdFromRequest, canAccessAccount);
        if (!accountId) return;
        try {
            const nodeId = Number(req.body?.nodeId) || 0;
            const data = nodeId > 0
                ? await provider.claimWeakGuideReward(accountId, nodeId)
                : await provider.claimAllWeakGuideRewards(accountId);
            res.json({ ok: true, data });
        } catch (error) {
            sendProviderError(res, error);
        }
    });
}

module.exports = { registerAdminExtraFeaturesRoutes };
