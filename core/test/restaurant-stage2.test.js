/**
 * 餐厅第二阶段回归测试：
 * - 自动补菜（RestockDish）与餐厅币不足冷却
 * - 自动菜谱研发（清理弹窗、研发中不重发、跳过 1054208 需试做菜谱）
 * - 自动信任抽检（DECIDE=2 / VIEW_RESULT=3）
 * - 学艺学满自动召回（RecallStudy）与保护期外偷师两步驱逐（PreviewEvictLearner → EvictLearner）
 * - 好友餐厅互动（FriendService.GetAll global_scene_id=3：帮清垃圾、蹭饭、派驻学艺）
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

const calls = [];
let sendHandler = null;
const mockAuto = {
    restaurant: true,
    restaurant_orders: false,
    restaurant_clean: false,
    restaurant_wage: false,
    restaurant_daily_benefit: false,
    restaurant_share: false,
    restaurant_task: false,
    restaurant_trust_check: true,
    restaurant_study_recall: true,
    restaurant_restock: true,
    restaurant_research: true,
    restaurant_evict_learner: true,
    restaurant_friend_clean: true,
    restaurant_friend_mooch: true,
    restaurant_study_dispatch: true,
};

function installMocks() {
    const networkId = require.resolve(path.join(SRC, 'utils', 'network'));
    require.cache[networkId] = {
        id: networkId,
        filename: networkId,
        loaded: true,
        exports: {
            getUserState: () => ({ gid: 1284168173, accountId: 'acc-rst-2' }),
            isConnected: () => true,
            sendMsgAsync: async (service, method, payload) => {
                const buf = Buffer.from(payload);
                calls.push({ service, method, payload: buf });
                if (sendHandler) return sendHandler(service, method, buf);
                return { body: Buffer.alloc(0) };
            },
        },
    };
    const storeId = require.resolve(path.join(SRC, 'models', 'store'));
    require.cache[storeId] = {
        id: storeId,
        filename: storeId,
        loaded: true,
        exports: {
            getAutomation: () => mockAuto,
            isAutomationOn: k => !!mockAuto[k],
        },
    };
    const eventsId = require.resolve(path.join(SRC, 'services', 'daily-events'));
    require.cache[eventsId] = {
        id: eventsId,
        filename: eventsId,
        loaded: true,
        exports: { recordEvent: () => {} },
    };
}

installMocks();

const { loadProto, types } = require(path.join(SRC, 'utils', 'proto'));
const api = require(path.join(SRC, 'services', 'restaurant-api'));
const orchestrator = require(path.join(SRC, 'services', 'restaurant-orchestrator'));

test.before(async () => {
    await loadProto();
});

test.beforeEach(() => {
    calls.length = 0;
    sendHandler = null;
    orchestrator.resetRestaurantStateForTests();
    Object.assign(mockAuto, {
        restaurant: true,
        restaurant_orders: false,
        restaurant_clean: false,
        restaurant_wage: false,
        restaurant_daily_benefit: false,
        restaurant_share: false,
        restaurant_task: false,
        restaurant_trust_check: true,
        restaurant_study_recall: true,
        restaurant_restock: true,
        restaurant_research: true,
        restaurant_evict_learner: true,
        restaurant_friend_clean: true,
        restaurant_friend_mooch: true,
        restaurant_study_dispatch: true,
    });
});

test('餐厅第二阶段全链路：自动补菜、跳过需试做菜谱并研发下一道、处理信任抽检、召回学满、驱逐偷师与好友互动', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const researchedDishes = [];
    const viewedPopups = [];
    const decidedChecks = [];
    const viewedChecks = [];
    const recalledIds = [];
    const evictedTokens = [];
    const moochedGids = [];
    const cleanedFriendGids = [];
    const dispatchedStudies = [];

    sendHandler = (_service, method, payload) => {
        if (method === 'GetRestaurant') {
            return {
                body: types.RestaurantGetRestaurantReply.encode(types.RestaurantGetRestaurantReply.create({
                    restaurant: {
                        status: api.RESTAURANT_STATUS.CREATED,
                        profile: { name: '二期测试馆', level: 10 },
                        dish_slots: {
                            main_slot: [
                                { slot_id: 1, unlocked: true, slot_type: 1, dish_id: 3001, remaining: 5, capacity: 100 },
                            ],
                        },
                        staffs: [
                            {
                                staff_id: 1,
                                employment_id: 501,
                                job: 1,
                                trust_checks: [
                                    { check_id: 81, next_action: 2 },
                                    { check_id: 82, next_action: 3 },
                                ],
                            },
                        ],
                    },
                })).finish(),
            };
        }
        if (method === 'RestockDish') {
            return {
                body: types.RestaurantRestockDishReply.encode(types.RestaurantRestockDishReply.create({
                    slots: [{ slot_id: 1, unlocked: true, slot_type: 1, dish_id: 3001, remaining: 100, capacity: 100 }],
                    costs: [{ id: 1034, count: 200 }],
                })).finish(),
            };
        }
        if (method === 'GetAllRecipeProgress') {
            return {
                body: types.RestaurantRecipeProgressOverview.encode(types.RestaurantRecipeProgressOverview.create({
                    cuisine_id: 2,
                    recipes: {
                        3001: { dish_id: 3001, recipe_state: 2, research_progress: { popup_unshown: true } },
                        3002: { dish_id: 3002, recipe_state: 1 },
                        3003: { dish_id: 3003, recipe_state: 1 },
                    },
                })).finish(),
            };
        }
        if (method === 'MarkResearchPopupViewed') {
            const req = types.RestaurantMarkResearchPopupViewedRequest.decode(payload);
            viewedPopups.push(Number(req.dish_id));
            return { body: Buffer.alloc(0) };
        }
        if (method === 'ResearchRecipe') {
            const req = types.RestaurantResearchRecipeRequest.decode(payload);
            const dishId = Number(req.dish_id);
            if (dishId === 3002) {
                const err = new Error('RestaurantRecipeTrialRequired code=1054208');
                err.code = 1054208;
                throw err;
            }
            researchedDishes.push(dishId);
            return {
                body: types.RestaurantResearchRecipeReply.encode(types.RestaurantResearchRecipeReply.create({
                    recipe: { dish_id: dishId, recipe_state: 4 },
                })).finish(),
            };
        }
        if (method === 'TrustCheckDecide') {
            const req = types.RestaurantTrustCheckDecideRequest.decode(payload);
            decidedChecks.push([Number(req.employment_id), Number(req.check_id), Number(req.option)]);
            return { body: Buffer.alloc(0) };
        }
        if (method === 'TrustCheckMarkViewed') {
            const req = types.RestaurantTrustCheckMarkViewedRequest.decode(payload);
            viewedChecks.push([Number(req.employment_id), Number(req.check_id)]);
            return { body: Buffer.alloc(0) };
        }
        if (method === 'GetStudyDispatches') {
            return {
                body: types.RestaurantGetStudyDispatchesReply.encode(types.RestaurantGetStudyDispatchesReply.create({
                    records: [
                        { dispatch_id: 9001, state: 1, dish_id: 3010, learned_sec: 3600, plan_study_sec: 3600, recall_ready_at: nowSec - 10 },
                    ],
                })).finish(),
            };
        }
        if (method === 'RecallStudy') {
            const req = types.RestaurantRecallStudyRequest.decode(payload);
            recalledIds.push(Number(req.dispatch_id));
            return { body: Buffer.alloc(0) };
        }
        if (method === 'GetHostLearners') {
            return {
                body: types.RestaurantGetHostLearnersReply.encode(types.RestaurantGetHostLearnersReply.create({
                    learners: [
                        // 保护期内，必须跳过
                        { learner: { dispatch_id: 101, profile: { gid: 7001, name: '保护期访客' }, protection_end_at: nowSec + 600 } },
                        // 保护期已过，应两步驱逐
                        { learner: { dispatch_id: 102, profile: { gid: 7002, name: '可驱逐访客' }, protection_end_at: nowSec - 60 } },
                    ],
                })).finish(),
            };
        }
        if (method === 'PreviewEvictLearner') {
            return {
                body: types.RestaurantPreviewEvictLearnerReply.encode(types.RestaurantPreviewEvictLearnerReply.create({
                    preview_token: 'tok-evict-102',
                    protection_remain_sec: 0,
                })).finish(),
            };
        }
        if (method === 'EvictLearner') {
            const req = types.RestaurantEvictLearnerRequest.decode(payload);
            evictedTokens.push([Number(req.learner_gid), Number(req.dispatch_id), req.preview_token]);
            return { body: Buffer.alloc(0) };
        }
        if (method === 'GetAll') {
            const req = types.GetAllFriendsRequest.decode(payload);
            assert.equal(Number(req.global_scene_id), 3);
            return {
                body: types.GetAllFriendsReply.encode(types.GetAllFriendsReply.create({
                    game_friends: [
                        {
                            gid: 8001,
                            name: '好友甲',
                            restaurant: {
                                social: { can_clean_trash: true, can_mooch: true },
                                study: { can_study: true, reception_free: 1 },
                            },
                        },
                    ],
                })).finish(),
            };
        }
        if (method === 'GetRestaurantVisitorView') {
            return {
                body: types.RestaurantGetRestaurantVisitorViewReply.encode(types.RestaurantGetRestaurantVisitorViewReply.create({
                    restaurant: { social: { trashes: [{ trash_id: 55 }] } },
                })).finish(),
            };
        }
        if (method === 'CleanTrash') {
            const req = types.RestaurantCleanTrashRequest.decode(payload);
            cleanedFriendGids.push(Number(req.host_gid));
            return {
                body: types.RestaurantCleanTrashReply.encode(types.RestaurantCleanTrashReply.create({ cleaned_count: 1 })).finish(),
            };
        }
        if (method === 'MoochDish') {
            const req = types.RestaurantMoochDishRequest.decode(payload);
            moochedGids.push(Number(req.host_gid));
            return {
                body: types.RestaurantMoochDishReply.encode(types.RestaurantMoochDishReply.create({
                    coin: 88,
                    dishes: [{ dish_id: 3001, count: 1 }],
                })).finish(),
            };
        }
        if (method === 'GetStudyCandidates') {
            return {
                body: types.RestaurantGetStudyCandidatesReply.encode(types.RestaurantGetStudyCandidatesReply.create({
                    candidates: [
                        { dish_id: 4001, total_proficiency: 0, proficiency_cap: 100, is_my_cuisine: false, preview: { expected_proficiency: 50 } },
                        { dish_id: 3005, total_proficiency: 20, proficiency_cap: 100, is_my_cuisine: true, preview: { expected_proficiency: 30 } },
                    ],
                })).finish(),
            };
        }
        if (method === 'DispatchStudy') {
            const req = types.RestaurantDispatchStudyRequest.decode(payload);
            dispatchedStudies.push([Number(req.host_gid), Number(req.dish_id)]);
            return { body: Buffer.alloc(0) };
        }
        return { body: Buffer.alloc(0) };
    };

    const res = await orchestrator.runRestaurantOperation('all');
    assert.equal(res.hadWork, true);
    assert.deepEqual(res.actions, [
        'restock',
        'recipe_research',
        'trust_check',
        'study_recall',
        'evict_learner',
        'friend_clean',
        'friend_mooch',
        'study_dispatch',
    ]);
    assert.deepEqual(viewedPopups, [3001]);
    assert.deepEqual(researchedDishes, [3003], '3002 需试做(1054208)应自动跳过，研发 3003');
    assert.deepEqual(decidedChecks, [[501, 81, 1]]);
    assert.deepEqual(viewedChecks, [[501, 82]]);
    assert.deepEqual(recalledIds, [9001]);
    assert.deepEqual(evictedTokens, [[7002, 102, 'tok-evict-102']], '只驱逐保护期已过访客并透传 preview_token');
    assert.deepEqual(cleanedFriendGids, [8001]);
    assert.deepEqual(moochedGids, [8001]);
    assert.deepEqual(dispatchedStudies, [[8001, 3005]], '优先派驻本菜系菜品 3005');
});

test('餐厅自动补菜：餐厅币不足(1000019)进入 30 分钟冷却不刷接口', async () => {
    let restockCalls = 0;
    sendHandler = (_service, method) => {
        if (method === 'RestockDish') {
            restockCalls += 1;
            const err = new Error('code=1000019 餐厅币不足');
            err.code = 1000019;
            throw err;
        }
        return { body: Buffer.alloc(0) };
    };

    const fakeAnalysis = {
        dishSlots: {
            restockNeededSlots: [{ slotId: 1, dishId: 3001, remaining: 0, capacity: 100 }],
        },
    };
    const r1 = await orchestrator.performRestock(fakeAnalysis);
    const r2 = await orchestrator.performRestock(fakeAnalysis);
    assert.equal(r1, 0);
    assert.equal(r2, 0);
    assert.equal(restockCalls, 1, '余额不足后 30 分钟内不得重复打 RestockDish');
});
