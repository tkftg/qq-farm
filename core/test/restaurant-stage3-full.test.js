/**
 * 餐厅第三阶段全量功能回归测试
 *
 * 覆盖八大核心能力：
 *   1. 开业大吉活动（client_id = 301，兼容 NewbieOpen cmd=77 与 DailySignin cmd=4）
 *   2. 爆单计划活动（client_id = 222，多分组 GrowthFund cmd=76，严禁触发付费解锁/买经验）
 *   3. 餐厅相聚活动（client_id = 311/312，InviteGift cmd=110 档位奖励 + cmd=112 自身福利）
 *   4. 任务系统（task_type=7 成长 / 8 每日分组 + 活跃度宝箱 ClaimDailyReward）
 *   5. 餐厅独立仓库（GetBag / GetBagTab scene=3 + Use 外卖 UseTakeoutReply + Sell）
 *   6. 菜谱完整操作（SelectCuisine / SpeedUp / Trial / Reveal / Replace / Recycle）
 *   7. 工作与雇佣操作（Candidates / Hire / ChangeJob / Dismiss / Resign）
 *   8. 装修与布局操作（LayoutSet / SwitchLayout / BuyLayout / Expand / UpgradeFurniture）+ 管理端路由校验
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const { loadProto, types } = require(path.join(SRC, 'utils', 'proto'));
const {
    parseRestaurantActivitiesFromGroups,
    RESTAURANT_ACTIVITY_CLIENT_IDS,
    ACTIVITY_CMD,
} = require(path.join(SRC, 'services', 'restaurant-activity'));
const {
    summarizeTasks,
    buildBagView,
    buildRecipesView,
    buildStaffView,
    buildDecorView,
} = require(path.join(SRC, 'services', 'restaurant-analyzer'));
const {
    registerAdminRestaurantRoutes,
    RESTAURANT_OPS,
    SUB_ACTION_WHITELIST,
} = require(path.join(SRC, 'controllers', 'admin-restaurant-routes'));

function mockModule(relPath, exportsObj) {
    const resolved = require.resolve(path.join(SRC, relPath));
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsObj };
}

function loadFreshActivityService(apiMock, auto = {}) {
    const fullAuto = {
        restaurant_activity_signin: true,
        restaurant_activity_boom_plan: true,
        restaurant_activity_reunion: true,
        ...auto,
    };
    delete require.cache[require.resolve(path.join(SRC, 'services', 'restaurant-activity'))];
    mockModule('models/store', {
        getAutomation: () => fullAuto,
        isAutomationOn: k => !!fullAuto[k],
    });
    mockModule('utils/network', {
        isConnected: () => true,
        getUserState: () => ({ gid: 10001, accountId: 'acc-rst-3' }),
    });
    mockModule('services/daily-events', { recordEvent: () => {} });
    mockModule('services/restaurant-api', apiMock);
    const svc = require(path.join(SRC, 'services', 'restaurant-activity'));
    svc.resetRestaurantActivityStateForTests();
    return svc;
}

function loadFreshOrchestrator({ apiMock, activityMock = null, auto = {} }) {
    const fullAuto = {
        restaurant: true,
        restaurant_orders: true,
        restaurant_clean: true,
        restaurant_wage: true,
        restaurant_daily_benefit: true,
        restaurant_share: true,
        restaurant_task: true,
        restaurant_trust_check: true,
        restaurant_study_recall: true,
        restaurant_activity_signin: true,
        restaurant_activity_boom_plan: true,
        restaurant_activity_reunion: true,
        ...auto,
    };
    for (const rel of ['services/restaurant-orchestrator', 'services/restaurant-visit']) {
        delete require.cache[require.resolve(path.join(SRC, rel))];
    }
    mockModule('models/store', {
        getAutomation: () => fullAuto,
        isAutomationOn: k => !!fullAuto[k],
    });
    mockModule('utils/network', {
        isConnected: () => true,
        getUserState: () => ({ gid: 10001, accountId: 'acc-rst-3' }),
    });
    mockModule('services/daily-events', { recordEvent: () => {} });
    mockModule('services/pasture-routines', { isClaimableFreeCanMallGood: () => false });
    mockModule('services/restaurant-api', {
        RESTAURANT_STATUS: { UNKNOWN: 0, NOT_CREATED: 1, CREATED: 2 },
        RECIPE_STATE: { UNKNOWN: 0, RESEARCHABLE: 1, MASTERED: 2, LEVEL_LOCKED: 3, RESEARCHING: 4 },
        STUDY_STATE: { UNKNOWN: 0, LEARNING: 1, DONE: 2, SETTLED: 3 },
        TRUST_CHECK_ACTION: { UNKNOWN: 0, START: 1, DECIDE: 2, VIEW_RESULT: 3 },
        TRUST_CHECK_RECEIVER_OPTION: { UNKNOWN: 0, TRUST: 1, CHECK: 2 },
        EMPLOYMENT_STATE: { UNKNOWN: 0, WORKING: 1, UNCLAIMED: 2, CLAIMED: 3 },
        RESTAURANT_ERROR_CODES: { NOT_CREATED: 1054003, SCENE_LOCKED: 1045002, INSUFFICIENT_BALANCE: 1000019 },
        RESTAURANT_MALL_SLOT_GIFT: 8,
        RESTAURANT_MALL_SLOT_LIMITED: 9,
        RESTAURANT_DAY_SHARE_ID: 204,
        selfGid: () => 10001,
        ...apiMock,
    });
    if (activityMock) {
        mockModule('services/restaurant-activity', activityMock);
    }
    const orch = require(path.join(SRC, 'services', 'restaurant-orchestrator'));
    orch.resetRestaurantStateForTests();
    return orch;
}

test('Proto：三大餐厅活动、独立仓库/外卖及菜谱/员工/装修消息编解码闭环', async () => {
    await loadProto();

    // 1. 餐厅活动 List / Operate 编解码
    const listReqBytes = types.RestaurantActivityListRequest.encode(
        types.RestaurantActivityListRequest.create({ game_scene_id: 3 }),
    ).finish();
    assert.equal(types.RestaurantActivityListRequest.decode(listReqBytes).game_scene_id, 3);

    const opReqBytes = types.RestaurantActivityOperateRequest.encode(
        types.RestaurantActivityOperateRequest.create({
            id: 2026122801,
            cmd: 76,
            growth_fund_claim: { tier_id: 3 },
        }),
    ).finish();
    const opReq = types.RestaurantActivityOperateRequest.decode(opReqBytes);
    assert.equal(Number(opReq.cmd), 76);
    assert.equal(Number(opReq.growth_fund_claim.tier_id), 3);

    // 2. 餐厅仓库 GetBag / UseTakeoutReply 编解码
    const bagReqBytes = types.GetBagRequest.encode(
        types.GetBagRequest.create({ global_scene_id: 3, tab_id: 2 }),
    ).finish();
    const bagReq = types.GetBagRequest.decode(bagReqBytes);
    assert.equal(bagReq.global_scene_id, 3);
    assert.equal(Number(bagReq.tab_id), 2);

    const useReplyBytes = types.UseReply.encode(
        types.UseReply.create({
            takeout: { used_count: 1, sold_count: 5, coin: 880, exp: 120 },
        }),
    ).finish();
    const useReply = types.UseReply.decode(useReplyBytes);
    assert.equal(Number(useReply.takeout.sold_count), 5);
    assert.equal(Number(useReply.takeout.coin), 880);

    // 3. 菜谱/员工/装修新增消息编码无异常
    assert.ok(types.RestaurantSelectCuisineRequest.encode({ cuisine_id: 2 }).finish().length > 0);
    assert.ok(types.RestaurantHireStaffRequest.encode({ targets: [{ source: 2, target_id: 20001, tier_id: 1, job: 1 }] }).finish().length > 0);
    assert.ok(types.RestaurantUpgradeFurnitureRequest.encode({ instance_id: 9001 }).finish().length > 0);
});

test('三大活动：开业大吉(301)、爆单计划(222)、餐厅相聚(311) 解析与零付费自动领奖', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const groups = [
        {
            head: { id: 90001, name: '餐厅开业活动组', start_time: nowSec - 3600, end_time: nowSec + 86400 },
            children: [
                {
                    head: { id: 90011, group_id: 90001, client_id: RESTAURANT_ACTIVITY_CLIENT_IDS.OPENING_SIGNIN, name: '开业大吉', start_time: nowSec - 3600, end_time: nowSec + 86400 },
                    newbie_open: {
                        signin_days: [
                            { day: 1, state: 3, rewards: [{ id: 1034, count: 100 }] },
                            { day: 2, state: 2, rewards: [{ id: 1034, count: 200 }] },
                            { day: 3, state: 1, rewards: [{ id: 1034, count: 300 }] },
                        ],
                    },
                },
                {
                    head: { id: 90022, group_id: 90001, client_id: RESTAURANT_ACTIVITY_CLIENT_IDS.BOOM_PLAN, name: '爆单计划', start_time: nowSec - 3600, end_time: nowSec + 86400 },
                    growth_fund: {
                        unlocked: false,
                        level: 5,
                        score: 500,
                        groups: [
                            {
                                group_id: 1,
                                unlocked: false,
                                level: 5,
                                has_claimable_reward: true,
                                tiers: [
                                    {
                                        tier_id: 1,
                                        group_id: 1,
                                        reached: true,
                                        free_reward: [{ id: 1034, count: 500 }],
                                        reward: [{ id: 1004, count: 50 }],
                                        free_claimed: false,
                                        paid_claimed: false,
                                    },
                                    {
                                        tier_id: 2,
                                        group_id: 1,
                                        reached: true,
                                        free_reward: [{ id: 1034, count: 600 }],
                                        reward: [{ id: 1004, count: 60 }],
                                        free_claimed: true,
                                        paid_claimed: false,
                                    },
                                ],
                            },
                        ],
                    },
                },
                {
                    head: { id: 90033, group_id: 90001, client_id: RESTAURANT_ACTIVITY_CLIENT_IDS.REUNION, name: '餐厅相聚', start_time: nowSec - 3600, end_time: nowSec + 86400 },
                    invite_gift: {
                        valid_invites: 2,
                        my_invitee_type: 1,
                        tiers: [
                            { tier_id: 1, required_invites: 1, progress: 2, status: 1, reward: [{ id: 1034, count: 300 }] },
                            { tier_id: 2, required_invites: 3, progress: 2, status: 0, reward: [{ id: 1034, count: 600 }] },
                        ],
                        conds: [
                            { invitee_type: 1, reward: [{ id: 1034, count: 888 }], reward_claimed: false },
                        ],
                    },
                },
            ],
        },
    ];

    const parsed = parseRestaurantActivitiesFromGroups(groups, nowSec);
    assert.equal(parsed.openingSignin.claimableCount, 1);
    assert.equal(parsed.openingSignin.mode, 'newbie_open');
    // tier 2 仅剩未解锁付费奖励，不应被计入可领
    assert.deepEqual(parsed.boomPlan.claimableTierIds, [1]);
    assert.equal(parsed.reunion.claimableCount, 2); // 1个档位 + 1个自身福利

    const ops = [];
    const svc = loadFreshActivityService({
        listRestaurantActivities: async () => ({ groups }),
        getRestaurantActivityGroup: async () => ({ group: groups[0] }),
        operateRestaurantActivity: async (id, cmd, body) => {
            ops.push({ id, cmd, body });
            if (cmd === ACTIVITY_CMD.NEWBIE_OPEN_SIGNIN_CLAIM) {
                return { newbie_open_signin_claim: { claimed_days: [2], awards: [{ id: 1034, count: 200 }] } };
            }
            if (cmd === ACTIVITY_CMD.GROWTH_FUND_CLAIM) {
                return { growth_fund_claim: { claimed_tier_ids: [1], awards: [{ id: 1034, count: 500 }] } };
            }
            if (cmd === ACTIVITY_CMD.INVITE_GIFT_CLAIM_ALL) {
                return { invite_gift_claim_all: { claimed_tier_ids: [1], awards: [{ id: 1034, count: 300 }] } };
            }
            if (cmd === ACTIVITY_CMD.INVITE_GIFT_CLAIM_SELF) {
                return { invite_gift_claim_self: { awards: [{ id: 1034, count: 888 }] } };
            }
            return {};
        },
    });

    const autoRes = await svc.runRestaurantActivitiesAutomation({ force: true });
    assert.equal(autoRes.signin, 1);
    assert.equal(autoRes.boomPlan, 1);
    assert.equal(autoRes.reunion, 2);
    // 严格校验绝未发出付费解锁(75)或买经验(100)指令
    assert.deepEqual(ops.map(o => o.cmd), [77, 76, 110, 112]);
});

test('任务系统：成长/每日分组识别并自动领取日活宝箱(ClaimDailyReward)', async () => {
    const taskReply = {
        task_info: {
            growth_tasks: [
                { id: 7001, task_type: 7, desc: '升级餐厅到3级', progress: 3, total_progress: 3, is_unlocked: true, is_claimed: false, rewards: [{ id: 1034, count: 200 }] },
            ],
            daily_tasks: [
                { id: 8001, task_type: 8, desc: '结算10单', progress: 5, total_progress: 10, is_unlocked: true, is_claimed: false, rewards: [{ id: 1034, count: 100 }] },
            ],
            actives: [
                {
                    type: 1,
                    progress: 60,
                    rewards: [
                        { point_id: 1, need_progress: 30, status: 3, rewards: [{ id: 1034, count: 50 }] },
                        { point_id: 2, need_progress: 60, status: 2, rewards: [{ id: 1034, count: 150 }] },
                    ],
                },
            ],
        },
    };
    const summary = summarizeTasks(taskReply);
    assert.equal(summary.growthTasks.length, 1);
    assert.equal(summary.dailyTasks.length, 1);
    assert.deepEqual(summary.claimableIds, [7001]);
    assert.deepEqual(summary.claimableActives, [{ type: 1, pointIds: [2] }]);

    const calls = [];
    const orch = loadFreshOrchestrator({
        apiMock: {
            getRestaurantTasks: async () => taskReply,
            claimRestaurantTask: async (id) => { calls.push(['task', id]); return {}; },
            claimRestaurantDailyActiveReward: async (type, pointIds) => { calls.push(['active', type, pointIds]); return {}; },
        },
    });
    const claimed = await orch.performClaimTasks({ force: true });
    assert.equal(claimed, 2);
    assert.deepEqual(calls, [['task', 7001], ['active', 1, [2]]]);
});

test('仓库、菜谱、工作、装修子面板数据组装与动作分发', async () => {
    // 视图构建纯函数测试
    const bagView = buildBagView(
        { physical_items: [{ id: 1035, count: 4, uid: 11 }], virtual_items: [{ id: 1034, count: 9999 }], curr_grid_num: 1, max_grid_num: 100 },
        { tabs: [{ tab_id: 1, tab_name: '食材', item_count: 1 }] },
    );
    assert.equal(bagView.physicalItems.length, 1);
    assert.equal(bagView.tabs.length, 1);

    const recipeView = buildRecipesView({
        cuisine_id: 2,
        recipes: {
            101: { dish_id: 101, recipe_state: 2, proficiency: 100 },
            102: { dish_id: 102, recipe_state: 4, research_progress: { end_at_ms: Date.now() + 60_000 } },
        },
    });
    assert.equal(recipeView.cuisineName, '鲁菜');
    assert.equal(recipeView.summary.mastered, 1);
    assert.equal(recipeView.summary.researching, 1);

    const staffView = buildStaffView(
        { employer_state: { max_staffs: 3, staffs: [{ staff_id: 1, employment_id: 55, job: 1, can_change_job: true, profile: { name: '张三', gid: 2001 } }] }, employee_state: { active: [], history: [] } },
        { records: [] },
        { candidates: [{ target: { gid: 3001, name: '李四', source: 2 }, state: 1, hire_costs: [{ tier_id: 1, wage: 300, hire_sec: 3600 }] }] },
    );
    assert.equal(staffView.staffs.length, 1);
    assert.equal(staffView.candidates.length, 1);

    const decorView = buildDecorView(
        { score: { total_score: 500, decor_level: 3 }, layout: { layout_id: 1, furnitures: [{ instance_id: 88, item_id: 901, level: 2 }] } },
        { layout_set: { active_layout_id: 1, briefs: [{ layout_id: 1, name: '默认方案', active: true }] }, expansion: { x: 8, y: 8, count: 1 } },
        { furnitures: [], skin_ids: [1, 2] },
        { levels: [{ level: 3, required_score: 400, buffs: [{ type: 1, effect_value: 500 }] }] },
    );
    assert.equal(decorView.placedFurnitures.length, 1);
    assert.equal(decorView.levelRewards[0].reached, true);

    // 动作分发闭环验证
    const dispatched = [];
    const orch = loadFreshOrchestrator({
        apiMock: {
            useRestaurantItem: async (id, count) => { dispatched.push(['bag_use', id, count]); return { takeout: { used_count: 1, sold_count: 3, coin: 300, exp: 30 } }; },
            sellRestaurantItems: async (items) => { dispatched.push(['bag_sell', items.length]); return { sell_items: items, get_items: [{ id: 1034, count: 50 }] }; },
            selectCuisine: async (cid) => { dispatched.push(['select_cuisine', cid]); return { cuisine_id: cid }; },
            speedUpRecipeResearch: async (did, cnt) => { dispatched.push(['speed_up', did, cnt]); return {}; },
            trialRecipe: async (did, ings) => { dispatched.push(['trial', did, ings.length]); return { matched: true }; },
            revealRecipe: async (did) => { dispatched.push(['reveal', did]); return { ingredient_ids: [1, 2] }; },
            replaceDish: async (sid, did) => { dispatched.push(['replace', sid, did]); return {}; },
            recycleDish: async (sid, did, cnt) => { dispatched.push(['recycle', sid, did, cnt]); return {}; },
            hireStaff: async (targets) => { dispatched.push(['hire', targets[0].targetId, targets[0].job]); return {}; },
            changeStaffJob: async (eid, job) => { dispatched.push(['change_job', eid, job]); return {}; },
            dismissStaff: async (eid) => { dispatched.push(['dismiss', eid]); return {}; },
            resignEmployment: async (eid) => { dispatched.push(['resign', eid]); return {}; },
            switchLayout: async (lid) => { dispatched.push(['switch_layout', lid]); return {}; },
            buyLayout: async (lid) => { dispatched.push(['buy_layout', lid]); return {}; },
            expandLayout: async (x, y) => { dispatched.push(['expand', x, y]); return {}; },
            upgradeFurniture: async (iid) => { dispatched.push(['upgrade_furniture', iid]); return {}; },
        },
    });

    const useRes = await orch.doRestaurantSubAction('bag', 'use', { itemId: 1035, count: 1 });
    assert.equal(useRes.takeout.coin, 300);
    await orch.doRestaurantSubAction('bag', 'sell', { itemId: 1035, count: 2 });
    await orch.doRestaurantSubAction('recipes', 'select_cuisine', { cuisineId: 3 });
    await orch.doRestaurantSubAction('recipes', 'speed_up', { dishId: 102, count: 2 });
    await orch.doRestaurantSubAction('recipes', 'trial', { dishId: 103, ingredientIds: [11, 12] });
    await orch.doRestaurantSubAction('recipes', 'reveal', { dishId: 103 });
    await orch.doRestaurantSubAction('recipes', 'replace', { slotId: 1, dishId: 101 });
    await orch.doRestaurantSubAction('recipes', 'recycle', { slotId: 1, dishId: 101, count: 5 });
    await orch.doRestaurantSubAction('staff', 'hire', { targetId: 3001, job: 2 });
    await orch.doRestaurantSubAction('staff', 'change_job', { employmentId: 55, job: 3 });
    await orch.doRestaurantSubAction('staff', 'dismiss', { employmentId: 55 });
    await orch.doRestaurantSubAction('staff', 'resign', { employmentId: 66 });
    await orch.doRestaurantSubAction('build', 'switch_layout', { layoutId: 2 });
    await orch.doRestaurantSubAction('build', 'buy_layout', { layoutId: 3 });
    await orch.doRestaurantSubAction('build', 'expand', { xCells: 2, yCells: 0 });
    await orch.doRestaurantSubAction('build', 'upgrade_furniture', { instanceId: 88 });

    assert.equal(dispatched.length, 16);
});

test('物品名称配置：1.19.0.2 餐厅核心货币、外卖、活动券与家具均能解析为中文名称', () => {
    const { getItemById } = require(path.join(SRC, 'config', 'gameConfig'));
    const expected = [
        [1034, '美食金币'],
        [1035, '时钟'],
        [1036, '厨神券'],
        [1060, '爆单计划礼券'],
        [1061, '爆单积分'],
        [1104, '餐厅经验'],
        [6020, '摸鱼牌'],
        [80041, '小份外卖'],
        [18010001, '桌椅'],
    ];
    for (const [id, name] of expected) {
        const item = getItemById(id);
        assert.ok(item, `缺少物品配置 #${id}`);
        assert.equal(item.name, name, `物品 #${id} 名称应为 ${name}`);
    }
});

test('菜谱与菜系配置：官方 8 大菜系、450 道菜品、78 食材及全部餐厅实体中文名称精准对齐', () => {
    const {
        getCuisineName,
        getDishName,
        getDishMeta,
        getIngredientName,
        getItemTabName,
        getBuffName,
        getNpcStaffName,
        getStaffTierName,
        getLayoutSchemeName,
        getZoneName,
        getFurnitureName,
        getTaskDesc,
    } = require(path.join(SRC, 'services', 'restaurant-analyzer'));
    assert.equal(getCuisineName(1), '川菜');
    assert.equal(getCuisineName(2), '鲁菜');
    assert.equal(getCuisineName(3), '粤菜');
    assert.equal(getCuisineName(4), '湘菜');
    assert.equal(getDishName(1901001), '酸辣土豆丝');
    assert.equal(getDishName(1901002), '四川泡菜');
    assert.equal(getIngredientName(40005), '土豆');
    assert.equal(getItemTabName(10), '餐厅道具');
    assert.equal(getBuffName(1, 1), '精打细算');
    assert.equal(getNpcStaffName(1, 1), '小树');
    assert.equal(getNpcStaffName(2, 1), '小果');
    assert.equal(getNpcStaffName(3, 1), '首席看门官');
    assert.equal(getStaffTierName(1), '6小时');
    assert.equal(getLayoutSchemeName(1), '单桌布局');
    assert.equal(getZoneName(101), '厨房');
    assert.equal(getFurnitureName(18010001), '桌椅');
    assert.equal(getTaskDesc(500001), '为餐厅备料5份');
    const meta = getDishMeta(1901002);
    assert.equal(meta.ingredientCount, 2);
    assert.equal(meta.candidateIngredients.length, 10);
});

test('菜谱自动试配研发：遇 code=1054208 时自动按排除法试配成功后立即发起研发', async () => {
    // 1901002 四川泡菜，ingredientCount = 2，取候选列表里最后两个作为服务端正确答案，验证多轮排除法
    const { getDishMeta } = require(path.join(SRC, 'services', 'restaurant-analyzer'));
    const cand = getDishMeta(1901002).candidateIngredients;
    const secret = new Set([cand[cand.length - 2], cand[cand.length - 1]]);
    let trialedOk = false;
    let trialCount = 0;
    let researchCount = 0;

    const orch = loadFreshOrchestrator({
        apiMock: {
            RESTAURANT_ERROR_CODES: {
                NOT_CREATED: 1054003,
                SCENE_LOCKED: 1045002,
                INSUFFICIENT_BALANCE: 1000019,
                RECIPE_TRIAL_REQUIRED: 1054208,
                RECIPE_RESEARCH_BUSY: 1054218,
            },
            trialRecipe: async (_dishId, ingredientIds) => {
                trialCount += 1;
                const slots = ingredientIds.map(id => ({ ingredient_id: id, match: secret.has(id) }));
                const matched = slots.length === secret.size && slots.every(s => s.match);
                if (matched) trialedOk = true;
                return { matched, slots, trial_progress: { fail_count: matched ? 0 : trialCount, can_reveal: false, ingredient_ids: [] } };
            },
            researchRecipe: async (dishId) => {
                researchCount += 1;
                if (!trialedOk) {
                    const err = new Error('gamepb.restaurantpb.RestaurantRecipeService.ResearchRecipe 错误: code=1054208 请先试配成功');
                    err.code = 1054208;
                    throw err;
                }
                return { recipe: { dish_id: dishId, recipe_state: 4 }, costs: [{ id: 1034, count: 500 }] };
            },
        },
    });

    const res = await orch.doRestaurantSubAction('recipes', 'research', { dishId: 1901002, delayMs: 0 });
    assert.equal(res.dishName, '四川泡菜');
    assert.equal(res.autoTrialed, true);
    assert.ok(trialCount >= 1 && trialCount <= 6, `应在 <=6 轮内试配成功，实际 ${trialCount} 轮`);
    assert.equal(researchCount, 2, '首次遇 1054208 后试配成功应再次调用 ResearchRecipe');
});

test('管理端路由：全部 14 个餐厅子端点鉴权、白名单拦截与正常分发', async () => {
    const routes = new Map();
    const app = {
        get: (p, fn) => routes.set(`GET ${p}`, fn),
        post: (p, fn) => routes.set(`POST ${p}`, fn),
    };
    const called = [];
    const provider = {
        getRestaurant: async (id) => ({ id }),
        doRestaurantOp: async (id, op) => ({ id, op }),
        getRestaurantSubPanel: async (id, section, params) => { called.push(['GET', section, params]); return { section }; },
        doRestaurantSubAction: async (id, section, action, body) => { called.push(['POST', section, action, body]); return { ok: true }; },
    };

    registerAdminRestaurantRoutes({
        app,
        provider,
        getAccountIdFromRequest: req => req.headers && req.headers['x-account-id'],
        canAccessAccount: (_req, id) => id === 'acc-ok',
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });

    assert.ok(RESTAURANT_OPS.has('activities'));
    assert.ok(SUB_ACTION_WHITELIST.recipes.has('select_cuisine'));

    const runRoute = async (key, req) => {
        const res = {
            statusCode: 200,
            payload: null,
            status(c) { this.statusCode = c; return this; },
            json(p) { this.payload = p; return this; },
        };
        const fn = routes.get(key);
        assert.ok(fn, `缺少路由 ${key}`);
        await fn(req, res);
        return res;
    };

    // 越权拒绝
    const forbidden = await runRoute('GET /api/restaurant/activities', { headers: { 'x-account-id': 'acc-bad' } });
    assert.equal(forbidden.statusCode, 403);

    // 非法动作白名单拦截
    const invalid = await runRoute('POST /api/restaurant/recipes/action', {
        headers: { 'x-account-id': 'acc-ok' },
        body: { action: 'drop_table' },
    });
    assert.equal(invalid.statusCode, 400);

    // 正常六大子系统读写路由验证
    for (const sec of ['activities', 'tasks', 'bag', 'recipes', 'staff', 'build']) {
        const r = await runRoute(`GET /api/restaurant/${sec}`, { headers: { 'x-account-id': 'acc-ok' }, query: { tabId: '1' } });
        assert.equal(r.statusCode, 200);
        assert.equal(r.payload.data.section, sec);
    }
    const postChecks = [
        ['POST /api/restaurant/profile/action', { action: 'rename', name: '蜀味馆' }],
        ['POST /api/restaurant/activities/claim', { action: 'claim_signin' }],
        ['POST /api/restaurant/activities/claim', { action: 'resolve_gift', giftId: 'g1', accept: true }],
        ['POST /api/restaurant/activities/claim', { action: 'relations' }],
        ['POST /api/restaurant/tasks/claim', { action: 'claim_all' }],
        ['POST /api/restaurant/bag/use', { itemId: 1035, count: 1 }],
        ['POST /api/restaurant/bag/sell', { itemId: 1035, count: 1 }],
        ['POST /api/restaurant/recipes/action', { action: 'select_cuisine', cuisineId: 2 }],
        ['POST /api/restaurant/staff/action', { action: 'hire', targetId: 1002 }],
        ['POST /api/restaurant/build/action', { action: 'upgrade_furniture', instanceId: 88 }],
        ['POST /api/restaurant/build/action', { action: 'buy_furniture_good', goodsId: 501, price: 200 }],
        ['POST /api/restaurant/study/action', { action: 'pay_tuition', dispatchId: 99 }],
        ['POST /api/restaurant/mall/buy', { goodsId: 301, count: 1 }],
    ];
    for (const [key, body] of postChecks) {
        const r = await runRoute(key, { headers: { 'x-account-id': 'acc-ok' }, body });
        assert.equal(r.statusCode, 200, `${key} 应返回 200`);
    }
    for (const sec of ['study', 'mall']) {
        const r = await runRoute(`GET /api/restaurant/${sec}`, { headers: { 'x-account-id': 'acc-ok' } });
        assert.equal(r.statusCode, 200);
        assert.equal(r.payload.data.section, sec);
    }
    assert.equal(called.length, 21);
});

test('扩展功能闭环：开店/改名/形象、爆单赠礼、相聚关系、装修买家具、学艺交学费/揭发与餐厅商城', async () => {
    const { buildStudyView, buildMallView, buildStaffView } = require(path.join(SRC, 'services', 'restaurant-analyzer'));

    const staffView = buildStaffView(
        {
            employer_state: {
                max_staffs: 3,
                staffs: [{ staff_id: 1, employment_id: 11, job: 1, profile: { gid: 5001, name: '张三' }, buffs: [{ cfg_id: 3, type: 1, grade: 3, effect_value: 500 }] }],
            },
            active_buffs: [{ cfg_id: 3, type: 1, grade: 3, effect_value: 500 }],
        },
        { records: [] },
        {
            candidates: [
                { target: { gid: 6001, name: '小明', source: 2 }, state: 1, buffs: [{ cfg_id: 1, type: 1, grade: 1, effect_value: 100 }] },
                { target: { gid: 6002, name: '大厨老王', source: 2 }, state: 1, buffs: [{ cfg_id: 9, type: 3, grade: 3, effect_value: 300 }] },
            ],
        },
    );
    assert.equal(staffView.staffs[0].buffs[0].name, '日进斗金');
    assert.equal(staffView.staffs[0].buffs[0].desc, '全店金币收入+5%');
    assert.equal(staffView.candidates[0].name, '大厨老王'); // 高阶词条候选人优先排在前面
    assert.equal(staffView.candidates[0].buffs[0].name, '厨神附体');
    assert.equal(staffView.candidates[0].buffs[0].desc, '全店厨师效率+3%');

    const studyView = buildStudyView(
        {
            records: [
                { dispatch_id: 77, state: 2, host_gid: 4001, dish_id: 1901001, learned_sec: 120, plan_study_sec: 300, tuition: { id: 1034, count: 100 } },
                { dispatch_id: 78, state: 2, host_gid: 4002, dish_id: 1901001, learned_sec: 2160, plan_study_sec: 2160, tuition: null },
            ],
        },
        { learners: [{ learner: { dispatch_id: 88, dish_id: 1901002, protection_end_at: 0, can_expose: true, profile: { gid: 3001, name: '小王' } }, payable_tuition: { id: 1034, count: 50 } }] },
        [
            { gid: 4001, name: '老李', host_type: 0, restaurant: { restaurant: { name: '老李川味馆', level: 12 }, study: { can_study: true, reception_free: 2 }, social: { can_mooch: true } } },
            { gid: 100001, name: '大厨老王', host_type: 1, restaurant: { restaurant: { name: '系统示范馆', level: 8 }, study: { can_study: true, reception_free: 3 }, social: { can_mooch: false } } },
        ],
        Date.now(),
        new Map([[4002, '缓存好友阿强']]),
    );
    assert.equal(studyView.dispatches[0].dishName, '酸辣土豆丝');
    assert.equal(studyView.dispatches[0].hostName, '老李');
    assert.equal(studyView.dispatches[0].canRecall, false);
    assert.equal(studyView.dispatches[0].canPayTuition, true);
    assert.equal(studyView.dispatches[1].hostName, '缓存好友阿强');
    assert.equal(studyView.dispatches[1].canRecall, true);
    assert.equal(studyView.dispatches[1].canPayTuition, false);
    assert.equal(studyView.hostLearners[0].canEvict, true);
    assert.equal(studyView.hostLearners[0].canExpose, true);
    assert.equal(studyView.studyFriends.length, 2);
    assert.equal(studyView.studyFriends[0].name, '老李');
    assert.equal(studyView.studyFriends[0].restaurantLevel, 12);
    assert.equal(studyView.studyFriends[0].restaurantName, '老李川味馆');
    assert.equal(studyView.studyFriends[0].isNpc, false);
    assert.equal(studyView.studyFriends[1].name, '大厨老王');
    assert.equal(studyView.studyFriends[1].hostType, 1);
    assert.equal(studyView.studyFriends[1].isNpc, true);
    assert.equal(studyView.studyFriends[1].restaurantLevel, 8);

    const mallView = buildMallView(
        { goods: [{ goods_id: 801, name: '每日免费礼', is_free: true, item_ids: [{ id: 1034, count: 500 }], limit: { bought_count: 0, limit_count: 1 } }] },
        { goods: [{ goods_id: 901, name: '限时特惠', is_free: false, price: { id: 1034, count: 300 }, item_ids: [{ id: 1036, count: 10 }], limit: { bought_count: 0, limit_count: 2 } }] },
    );
    assert.equal(mallView.giftGoods[0].canBuy, true);
    assert.equal(mallView.limitedGoods[0].rewards[0].name, '厨神券');

    const called = [];
    const orch = loadFreshOrchestrator({
        apiMock: {
            createRestaurant: async (name, cid, chid) => { called.push(['create', name, cid, chid]); return {}; },
            renameRestaurant: async (name) => { called.push(['rename', name]); return { profile: { name } }; },
            setRestaurantCharacter: async (chid) => { called.push(['char', chid]); return { character_id: chid }; },
            renameLayout: async (lid, name) => { called.push(['rename_layout', lid, name]); return {}; },
            buyRestaurantShopGoods: async (gid, num, price) => { called.push(['buy_furn', gid, num, price]); return {}; },
            getStudyCandidates: async (hgid) => { called.push(['study_cand', hgid]); return { candidates: [{ dish_id: 1901001, is_my_cuisine: true }] }; },
            dispatchStudy: async (hgid, did) => { called.push(['study_disp', hgid, did]); return { dispatch_id: 101 }; },
            recallStudy: async (did) => { called.push(['study_recall', did]); return {}; },
            payStudyTuition: async (did) => { called.push(['study_tuition', did]); return {}; },
            previewEvictLearner: async () => ({ protection_remain_sec: 0, preview_token: 'tok-1' }),
            evictLearner: async (lgid, did, tok) => { called.push(['study_evict', lgid, did, tok]); return {}; },
            exposeLearner: async (hgid, lgid, did) => { called.push(['study_expose', hgid, lgid, did]); return {}; },
            purchaseRestaurantMall: async (gid, cnt) => { called.push(['mall_buy', gid, cnt]); return { success: true }; },
        },
        activityMock: {
            fetchRestaurantActivitiesPanel: async () => ({}),
            claimOpeningSignin: async () => ({ claimed: 0 }),
            claimBoomPlanRewards: async () => ({ claimed: 0 }),
            claimReunionRewards: async () => ({ claimed: 0 }),
            resolveBoomPlanGift: async ({ giftId, accept }) => { called.push(['resolve_gift', giftId, accept]); return { giftId, accept }; },
            getReunionRelationsAndReturnable: async () => { called.push(['relations']); return { inviter: null, invitees: [], returnable: [] }; },
            runRestaurantActivitiesAutomation: async () => ({ signin: 0, boomPlan: 0, reunion: 0 }),
            resetRestaurantActivityStateForTests: () => {},
        },
    });

    await orch.doRestaurantSubAction('profile', 'create', { name: '椒香小馆', cuisineId: 1, characterId: 2 });
    await orch.doRestaurantSubAction('profile', 'rename', { name: '巴蜀饭铺' });
    await orch.doRestaurantSubAction('profile', 'set_character', { characterId: 1 });
    await orch.doRestaurantSubAction('activities', 'resolve_gift', { giftId: 'gift-1', accept: true });
    await orch.doRestaurantSubAction('activities', 'relations', {});
    await orch.doRestaurantSubAction('build', 'rename_layout', { layoutId: 1, name: '极简风' });
    await orch.doRestaurantSubAction('build', 'buy_furniture_good', { goodsId: 501, num: 1, price: 300 });
    const cand = await orch.doRestaurantSubAction('study', 'candidates', { hostGid: 4001 });
    assert.equal(cand.candidates[0].dishName, '酸辣土豆丝');
    assert.equal(cand.candidates[0].cuisineName, '川菜');
    assert.ok(cand.candidates[0].unlockLevel >= 0);
    await orch.doRestaurantSubAction('study', 'dispatch', { hostGid: 4001, dishId: 1901001 });
    await orch.doRestaurantSubAction('study', 'recall', { dispatchId: 101 });
    await orch.doRestaurantSubAction('study', 'pay_tuition', { dispatchId: 77 });
    await orch.doRestaurantSubAction('study', 'evict', { learnerGid: 3001, dispatchId: 88 });
    await orch.doRestaurantSubAction('study', 'expose', { learnerGid: 3001, dispatchId: 88 });
    await orch.doRestaurantSubAction('mall', 'buy', { goodsId: 901, count: 1 });
    assert.equal(called.length, 14);
});

test('新手红包(2026123100, field 124 / cmd=82) 解析领奖与 activity.js 已适配活动 ID 登记', async () => {
    await loadProto();
    delete require.cache[require.resolve(path.join(SRC, 'services', 'restaurant-activity'))];
    delete require.cache[require.resolve(path.join(SRC, 'services', 'activity'))];
    const activity = require(path.join(SRC, 'services', 'activity'));
    assert.equal(activity.RESTAURANT_REUNION_ROOT_ACTIVITY_ID, 2026122900);
    assert.equal(activity.RESTAURANT_REUNION_MAIN_ACTIVITY_ID, 2026122901);
    assert.equal(activity.RESTAURANT_NEWBIE_REDPACK_ROOT_ACTIVITY_ID, 2026123100);
    assert.equal(activity.RESTAURANT_NEWBIE_REDPACK_MAIN_ACTIVITY_ID, 2026123101);
    assert.ok(Array.isArray(activity.RESTAURANT_KNOWN_ACTIVITY_IDS));

    // Proto 编解码验证 field 124 (ActivityBodyTask) & field 182 (TaskClaimReq/Rsp)
    const opBytes = types.RestaurantActivityOperateRequest.encode(
        types.RestaurantActivityOperateRequest.create({
            id: 2026123101,
            cmd: 82,
            task_claim: { task_id: 1 },
        }),
    ).finish();
    const opDec = types.RestaurantActivityOperateRequest.decode(opBytes);
    assert.equal(Number(opDec.cmd), 82);
    assert.equal(Number(opDec.task_claim.task_id), 1);

    const nowSec = Math.floor(Date.now() / 1000);
    const groups = [
        {
            head: { id: 2026123100, name: '新手红包', start_time: nowSec - 3600, end_time: nowSec + 86400 },
            children: [
                {
                    head: { id: 2026123101, group_id: 2026123100, type: 30, client_id: 312, name: '新手红包', start_time: nowSec - 3600, end_time: nowSec + 86400 },
                    task: {
                        tasks: [
                            { task_id: 1, progress: 5, target: 5, status: 2, desc: '餐厅升到5级', reward: [{ id: 101412, count: 1 }] },
                        ],
                    },
                },
            ],
        },
    ];
    const parsed = parseRestaurantActivitiesFromGroups(groups, nowSec);
    assert.equal(parsed.newbieRedpack.found, true);
    assert.deepEqual(parsed.newbieRedpack.claimableTaskIds, [1]);

    const ops = [];
    const svc = loadFreshActivityService({
        listRestaurantActivities: async () => ({ groups }),
        getRestaurantActivityGroup: async () => ({ group: groups[0] }),
        operateRestaurantActivity: async (id, cmd, body) => {
            ops.push({ id, cmd, body });
            return { task_claim: { claimed_task_ids: [1], awards: [{ id: 101412, count: 1 }] } };
        },
    });
    const res = await svc.runRestaurantActivitiesAutomation({ force: true });
    assert.equal(res.newbieRedpack, 1);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].cmd, 82);
});

test('学艺待结算（STUDY_STATE.DONE）无学费时自动召回结算，有学费账单时不自动扣费', async () => {
    const called = [];
    const orch = loadFreshOrchestrator({
        apiMock: {
            getStudyDispatches: async () => ({
                records: [
                    // 学满后转为待结算（DONE=2）且无学费：必须自动调 RecallStudy 结算
                    { dispatch_id: 201, state: 2, host_gid: 1182175870, dish_id: 1901001, learned_sec: 2160, plan_study_sec: 2160, tuition: null },
                    // 被房主驱逐转为待结算（DONE=2）且有学费账单：绝不自动召回或交学费
                    { dispatch_id: 202, state: 2, host_gid: 28087, dish_id: 1901002, learned_sec: 600, plan_study_sec: 2160, tuition: { id: 1034, count: 500 } },
                    // 已结算（SETTLED=3）：跳过
                    { dispatch_id: 203, state: 3, host_gid: 28087, dish_id: 1901001, learned_sec: 2160, plan_study_sec: 2160 },
                ],
            }),
            recallStudy: async (did) => {
                called.push(['recall', did]);
                return { end_reason: 3, learned_sec: 2160 };
            },
            payStudyTuition: async (did) => {
                called.push(['pay_tuition', did]);
                return {};
            },
            getHostLearners: async () => ({ learners: [] }),
        },
        activityMock: {
            runRestaurantActivitiesAutomation: async () => ({ signin: 0, boomPlan: 0, reunion: 0 }),
            resetRestaurantActivityStateForTests: () => {},
        },
    });

    const res = await orch.performStudyAndLearners({ force: true });
    assert.equal(res.recalled, 1);
    assert.equal(res.activeStudyCount, 1); // 201 已结算释放，仅剩 202 待用户交学费
    assert.deepEqual(called, [['recall', 201]]);
});

test('QQ 端 getRestaurantFriends 在 GetAll 为空时通过 GetBriefInfo + 已知好友分批走 GetGameFriends(scene=3) 补齐好友与 NPC', async () => {
    await loadProto();
    const calls = [];
    delete require.cache[require.resolve(path.join(SRC, 'services', 'restaurant-api'))];
    mockModule('config/config', { CONFIG: { platform: 'qq' } });
    mockModule('services/scene-state', { canPlay: () => true });
    mockModule('services/friend-api', {
        getEffectiveKnownQqFriendGids: () => [5001, 5002],
        getRosterSnapshot: () => ({ gids: [5002, 5003] }),
    });
    mockModule('models/store', {
        readFriendListCache: () => [{ gid: 5003, name: '老三' }],
    });
    mockModule('utils/network', {
        getUserState: () => ({ gid: 10001, accountId: 'acc-qq-1' }),
        sendMsgAsync: async (svc, method, payload) => {
            calls.push([svc, method]);
            if (method === 'GetAll') {
                return { body: types.GetAllFriendsReply.encode(types.GetAllFriendsReply.create({ game_friends: [] })).finish() };
            }
            if (method === 'GetBriefInfo') {
                const req = types.FriendGetBriefInfoRequest.decode(payload);
                assert.equal(Number(req.global_scene_id), 3);
                return {
                    body: types.FriendGetBriefInfoReply.encode(types.FriendGetBriefInfoReply.create({
                        friend_gids: [100001, 5001],
                    })).finish(),
                };
            }
            if (method === 'GetGameFriends') {
                const req = types.GetGameFriendsRequest.decode(payload);
                assert.equal(Number(req.global_scene_id), 3);
                const reqGids = req.gids.map(Number);
                assert.ok(reqGids.includes(100001));
                assert.ok(reqGids.includes(5001));
                assert.ok(reqGids.includes(5002));
                assert.ok(reqGids.includes(5003));
                return {
                    body: types.GetAllFriendsReply.encode(types.GetAllFriendsReply.create({
                        game_friends: [
                            { gid: 100001, name: '系统NPC小厨', host_type: 1, restaurant: { restaurant: { name: 'NPC示范店', level: 10 }, study: { can_study: true, reception_free: 2 } } },
                            { gid: 5001, name: 'QQ好友A', host_type: 0, restaurant: { restaurant: { name: 'A餐馆', level: 15 }, study: { can_study: true, reception_free: 1 }, social: { can_mooch: true } } },
                        ],
                    })).finish(),
                };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const rstApi = require(path.join(SRC, 'services', 'restaurant-api'));
    const list = await rstApi.getRestaurantFriends();
    assert.equal(list.length, 2);
    assert.ok(calls.some(([, m]) => m === 'GetBriefInfo'));
    assert.ok(calls.some(([, m]) => m === 'GetGameFriends'));
    const npc = list.find(f => Number(f.gid) === 100001);
    const fr = list.find(f => Number(f.gid) === 5001);
    assert.equal(Number(npc.host_type), 1);
    assert.equal(Number(npc.restaurant.restaurant.level), 10);
    assert.equal(Boolean(fr.restaurant.study.can_study), true);
    assert.equal(Boolean(fr.restaurant.social.can_mooch), true);
});

test('withFriendRestaurantVisit 先调 VisitService.EnterScene(scene=3) 再执行业务，最后确保 LeaveScene', async () => {
    await loadProto();
    const seq = [];
    delete require.cache[require.resolve(path.join(SRC, 'services', 'restaurant-api'))];
    mockModule('services/scene-state', { canPlay: () => true });
    mockModule('utils/network', {
        getUserState: () => ({ gid: 10001, accountId: 'acc-visit-1' }),
        sendMsgAsync: async (svc, method, payload) => {
            seq.push(`${svc}.${method}`);
            if (method === 'EnterScene') {
                const req = types.VisitEnterSceneRequest.decode(payload);
                assert.equal(Number(req.host_gid), 100001);
                assert.equal(Number(req.global_scene_id), 3);
                assert.equal(Number(req.reason), 2);
                assert.equal(Number(req.host_type), 1);
                return { body: types.VisitEnterSceneReply.encode(types.VisitEnterSceneReply.create({ global_scene_id: 3 })).finish() };
            }
            if (method === 'LeaveScene') {
                const req = types.VisitLeaveSceneRequest.decode(payload);
                assert.equal(Number(req.host_gid), 100001);
                assert.equal(Number(req.global_scene_id), 3);
                assert.equal(Number(req.host_type), 1);
                return { body: types.VisitLeaveSceneReply.encode(types.VisitLeaveSceneReply.create({})).finish() };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const rstApi = require(path.join(SRC, 'services', 'restaurant-api'));
    const ret = await rstApi.withFriendRestaurantVisit(100001, 1, async () => {
        seq.push('GetStudyCandidates');
        return { ok: true };
    });
    assert.deepEqual(ret, { ok: true });
    assert.deepEqual(seq, [
        'gamepb.visitpb.VisitService.EnterScene',
        'GetStudyCandidates',
        'gamepb.visitpb.VisitService.LeaveScene',
    ]);
});
