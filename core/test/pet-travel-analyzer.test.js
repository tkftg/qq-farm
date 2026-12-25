const test = require('node:test');
const assert = require('node:assert/strict');

const { loadProto, types } = require('../src/utils/proto');
const analyzer = require('../src/services/pet-travel-analyzer');

test('resolveGoodsCurrency 精确区分金币、钻石与未知货币', () => {
    const gold = analyzer.resolveGoodsCurrency({ id: 30001, item_id: 8010011 });
    assert.equal(gold.priceId, 1001);
    assert.equal(gold.currencyType, 'gold');
    assert.equal(gold.canAutoBuy, true);

    const diamond = analyzer.resolveGoodsCurrency({ id: 30004, item_id: 8010014 });
    assert.equal(diamond.priceId, 1004);
    assert.equal(diamond.currencyType, 'diamond');
    assert.equal(diamond.canAutoBuy, false);

    const unknown = analyzer.resolveGoodsCurrency({ id: 999999, item_id: 999999 });
    assert.equal(unknown.currencyType, 'unknown');
    assert.equal(unknown.canAutoBuy, false);
});

test('analyzeTravelSummary 正确计算宠物状态、疲劳与下一次唤醒时间', () => {
    const nowMs = 1_800_000_000_000; // 1800000000 sec
    const dogInfo = {
        current_deployed_dog_id: 90001,
        dogs: [
            { id: 90001, name: '田园犬', owned: true, activated: true },
            { id: 90021, name: '护主犬', owned: true, activated: true },
        ],
    };

    const travelingSummary = {
        travel_profile: { level: 6, exp: 300 },
        travel_state: {
            phase: { 90021: 2 },
            fatigue_until: { 90001: 1_800_000_600 },
            travel_start_s: 1_799_990_000,
            travel_end_s: 1_800_001_000,
        },
        items: [
            { id: 8010011, count: 2 },
            { id: 70110001, count: 1 },
            { id: 70110000, count: 1 },
        ],
        goods_list: [
            { id: 30001, item_id: 8010011, price: 500, unlocked: true },
            { id: 30004, item_id: 8010014, price: 20, unlocked: true },
        ],
    };

    const a1 = analyzer.analyzeTravelSummary(travelingSummary, dogInfo, nowMs);
    assert.equal(a1.activePhase, 2);
    assert.equal(a1.activeDog.dogId, 90021);
    assert.equal(a1.travelRemainSec, 1000);
    assert.equal(a1.nextWakeAtMs, (1_800_001_000 + 2) * 1000);

    // 空闲时验证 selectAutoDog 策略
    const idleSummary = {
        travel_profile: { level: 6, exp: 300 },
        travel_state: { phase: {}, fatigue_until: {} },
        items: [],
        goods_list: [
            { id: 30001, item_id: 8010011, price: 500, unlocked: true },
            { id: 30005, item_id: 8010021, price: 1200, unlocked: true },
            { id: 30004, item_id: 8010014, price: 20, unlocked: true },
        ],
    };
    const a2 = analyzer.analyzeTravelSummary(idleSummary, dogInfo, nowMs);
    // fastest 选速度 500 的护主犬
    assert.equal(analyzer.selectAutoDog(a2, { strategy: 'fastest' }).dogId, 90021);
    // preferred 指定田园犬
    assert.equal(analyzer.selectAutoDog(a2, { strategy: 'preferred', preferredDogId: 90001 }).dogId, 90001);
});

test('selectAutoFood 严格只允许金币自动购买，绝不选钻石或未知货币', () => {
    const nowMs = 1_800_000_000_000;
    const onlyDiamondSummary = {
        travel_profile: { level: 1, exp: 0 },
        travel_state: {},
        items: [{ id: 8010014, count: 3 }], // 背包只有钻石食物麻婆豆腐
        goods_list: [
            { id: 30004, item_id: 8010014, price: 20, unlocked: true },
        ],
    };
    const aDiamond = analyzer.analyzeTravelSummary(onlyDiamondSummary, null, nowMs);
    const planDiamond = analyzer.selectAutoFood(aDiamond, {
        strategy: 'highest_gold',
        allowAutoBuyGold: true,
        currentGold: 999999,
    });
    assert.equal(planDiamond, null);

    // 金币与钻石混排时，自动购买只选金币商品
    const mixedSummary = {
        travel_profile: { level: 6, exp: 0 },
        travel_state: {},
        items: [],
        goods_list: [
            { id: 30001, item_id: 8010011, price: 500, unlocked: true },
            { id: 30005, item_id: 8010021, price: 1200, unlocked: true },
            { id: 30004, item_id: 8010014, price: 20, unlocked: true },
        ],
    };
    const aMixed = analyzer.analyzeTravelSummary(mixedSummary, null, nowMs);
    const planHigh = analyzer.selectAutoFood(aMixed, {
        strategy: 'highest_gold',
        allowAutoBuyGold: true,
        currentGold: 5000,
    });
    assert.equal(planHigh.source, 'buy_gold');
    assert.equal(planHigh.goodsId, 30005);
    assert.equal(planHigh.priceId, 1001);

    const planCheap = analyzer.selectAutoFood(aMixed, {
        strategy: 'cheapest_gold',
        allowAutoBuyGold: true,
        currentGold: 5000,
    });
    assert.equal(planCheap.source, 'buy_gold');
    assert.equal(planCheap.goodsId, 30001);

    // 金币不足时返回 insufficient_gold，不购买
    const planPoor = analyzer.selectAutoFood(aMixed, {
        strategy: 'cheapest_gold',
        allowAutoBuyGold: true,
        currentGold: 100,
    });
    assert.equal(planPoor.source, 'insufficient_gold');
});

test('selectAutoFood 支持最高等级升级购买、指定背包食物（含背包钻石）与指定食物等级', () => {
    const nowMs = 1_800_000_000_000;
    const summary = {
        travel_profile: { level: 11, exp: 0 },
        travel_state: {},
        items: [
            { id: 8010011, count: 5 }, // Lv.1 宠物香肠（金币系）
            { id: 8010034, count: 2 }, // Lv.3 张飞牛肉（背包已有钻石系）
        ],
        goods_list: [
            { id: 30001, item_id: 8010011, price: 500, unlocked: true },  // Lv.1 金币
            { id: 30005, item_id: 8010021, price: 1200, unlocked: true }, // Lv.2 金币
            { id: 30009, item_id: 8010031, price: 2500, unlocked: true }, // Lv.3 金币（当前最高）
            { id: 30012, item_id: 8010034, price: 60, unlocked: true },   // Lv.3 钻石
            { id: 30017, item_id: 8010051, price: 8000, unlocked: false }, // Lv.5 金币未解锁
        ],
    };
    const analysis = analyzer.analyzeTravelSummary(summary, null, nowMs);

    // 1. 最高等级优先：背包只有 Lv.1，但商店已解锁 Lv.3 -> 自动购买 Lv.3 最高等级金币食物
    const upgradeBuy = analyzer.selectAutoFood(analysis, {
        strategy: 'highest_gold',
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(upgradeBuy.source, 'buy_gold');
    assert.equal(upgradeBuy.foodId, 8010031);
    assert.equal(upgradeBuy.goodsId, 30009);

    // 2. 背包已有当前最高等级 Lv.3 时，直接使用背包不花金币
    const withTopBag = analyzer.analyzeTravelSummary({
        ...summary,
        items: [...summary.items, { id: 8010031, count: 1 }],
    }, null, nowMs);
    const useTopBag = analyzer.selectAutoFood(withTopBag, {
        strategy: 'highest_gold',
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(useTopBag.source, 'bag');
    assert.equal(useTopBag.foodId, 8010031);

    // 3. 金币不足买 Lv.3 时，兜底用背包已有金币食物 Lv.1 出发
    const fallbackLowBag = analyzer.selectAutoFood(analysis, {
        strategy: 'highest_gold',
        allowAutoBuyGold: true,
        currentGold: 1000,
    });
    assert.equal(fallbackLowBag.source, 'bag');
    assert.equal(fallbackLowBag.foodId, 8010011);

    // 4. 指定背包里已有的钻石食物（张飞牛肉）-> 允许消耗背包库存
    const usePreferredDiamondBag = analyzer.selectAutoFood(analysis, {
        strategy: 'preferred',
        preferredFoodId: 8010034,
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(usePreferredDiamondBag.source, 'bag');
    assert.equal(usePreferredDiamondBag.foodId, 8010034);

    // 5. 指定背包里没有的钻石食物（回锅肉）-> 绝不买钻石，自动回退购买最高等级金币食物 Lv.3
    const fallbackFromEmptyDiamond = analyzer.selectAutoFood(analysis, {
        strategy: 'preferred',
        preferredFoodId: 8010054,
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(fallbackFromEmptyDiamond.source, 'buy_gold');
    assert.equal(fallbackFromEmptyDiamond.foodId, 8010031);
    assert.equal(fallbackFromEmptyDiamond.priceId, 1001);

    // 6. 指定金币食物 Lv.2（背包没有但已解锁）-> 自动购买 Lv.2 金币食物
    const buyPreferredGold = analyzer.selectAutoFood(analysis, {
        strategy: 'preferred',
        preferredFoodId: 8010021,
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(buyPreferredGold.source, 'buy_gold');
    assert.equal(buyPreferredGold.foodId, 8010021);

    // 7. 指定食物等级 Lv.2 -> 背包没有 Lv.2 金币食物，自动买 Lv.2 金币食物
    const buyByLevel = analyzer.selectAutoFood(analysis, {
        strategy: 'level',
        preferredFoodLevel: 2,
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(buyByLevel.source, 'buy_gold');
    assert.equal(buyByLevel.foodId, 8010021);

    // 8. 指定未解锁等级 Lv.5 -> 自动回退购买当前已解锁最高等级 Lv.3
    const fallbackUnlockedLevel = analyzer.selectAutoFood(analysis, {
        strategy: 'level',
        preferredFoodLevel: 5,
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(fallbackUnlockedLevel.source, 'buy_gold');
    assert.equal(fallbackUnlockedLevel.foodId, 8010031);

    // 9. 未指定食物或等级（0）-> 按当前最高等级购买 Lv.3
    const unspecifiedLevel = analyzer.selectAutoFood(analysis, {
        strategy: 'level',
        preferredFoodLevel: 0,
        allowAutoBuyGold: true,
        currentGold: 10000,
    });
    assert.equal(unspecifiedLevel.source, 'buy_gold');
    assert.equal(unspecifiedLevel.foodId, 8010031);
});

test('GetDogInfoReply 正确解析已激活但 owned=false 的宠物与自定义昵称', async () => {
    await loadProto();
    const nowMs = 1_800_000_000_000;
    const encoded = types.GetDogInfoReply.encode(types.GetDogInfoReply.create({
        current_deployed_dog_id: 90031,
        dogs: [
            {
                id: 90001,
                name: '田园犬',
                owned: false,
                activated: true,
                rename_info: { custom_name: '阿黄' },
            },
            {
                id: 90021,
                name: '护主犬',
                owned: false,
                activated: false,
                rename_info: { custom_name: '小黑' },
            },
            {
                id: 90031,
                name: '比熊犬',
                owned: false,
                activated: false,
                rename_info: { custom_name: '' },
            },
            {
                id: 90003,
                name: '斑点狗',
                owned: true,
                activated: false,
            },
        ],
    })).finish();
    const decoded = types.GetDogInfoReply.decode(encoded);
    const summary = {
        travel_profile: { level: 1, exp: 0 },
        travel_state: { phase: {}, fatigue_until: {} },
        letters: [
            { uid: 101, letter_cfg_id: 1, dog_id: 90001, items: [{ id: 8010011, count: 1 }] },
        ],
        items: [],
        goods_list: [],
    };
    const a = analyzer.analyzeTravelSummary(summary, decoded, nowMs);
    const byId = new Map(a.dogs.map(d => [d.dogId, d]));

    // 1) activated=true 即使 owned=false 也应判定为已拥有且可出发
    assert.equal(byId.get(90001).owned, true);
    assert.equal(byId.get(90001).activated, true);
    assert.equal(byId.get(90001).canDepart, true);
    assert.equal(byId.get(90001).name, '阿黄');
    assert.equal(byId.get(90001).originName, '田园犬');
    assert.equal(byId.get(90001).customName, '阿黄');

    // 2) 看家中(current_deployed_dog_id) 即使服务端 activated=false 也视作已激活；
    //    但官方禁止直接派看家犬出游（1049009），因此 canDepart=false、canSwapToDepart=true
    assert.equal(byId.get(90031).owned, true);
    assert.equal(byId.get(90031).activated, true);
    assert.equal(byId.get(90031).isDeployed, true);
    assert.equal(byId.get(90031).canGuard, true);
    assert.equal(byId.get(90031).canDepart, false);
    assert.equal(byId.get(90031).canSwapToDepart, true);
    assert.equal(byId.get(90031).name, '比熊犬');
    assert.equal(byId.get(90031).customName, '');

    // 3) 未拥有也未激活时仍为不可用，但保留各自原始名与昵称解析
    assert.equal(byId.get(90021).owned, false);
    assert.equal(byId.get(90021).activated, false);
    assert.equal(byId.get(90021).canDepart, false);
    assert.equal(byId.get(90021).name, '小黑');
    assert.equal(byId.get(90021).originName, '护主犬');

    // 4) 已拥有但未激活
    assert.equal(byId.get(90003).owned, true);
    assert.equal(byId.get(90003).activated, false);
    assert.equal(byId.get(90003).canDepart, false);

    // 5) 信件显示优先用自定义昵称
    assert.equal(a.letters[0].dogName, '阿黄');
});

test('selectGuardReplacementDog 与 selectAutoDog：排除看家犬直接出游，开启自动换狗时优先换疲劳狗看家', () => {
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    // 场景 1：比熊犬(500)在看家，柯基(200)空闲，牧羊犬(100)疲劳中，斑点狗(200)疲劳更久
    const dogInfo = {
        current_deployed_dog_id: 90031,
        dogs: [
            { id: 90031, name: '比熊犬', owned: true, activated: true },
            { id: 90011, name: '柯基', owned: true, activated: true },
            { id: 90002, name: '牧羊犬', owned: true, activated: true },
            { id: 90003, name: '斑点狗', owned: true, activated: true },
        ],
    };
    const summary = {
        travel_profile: { level: 10, exp: 0 },
        travel_state: {
            phase: {},
            fatigue_until: {
                90002: nowSec + 1200,
                90003: nowSec + 2400,
            },
        },
        items: [],
        goods_list: [],
    };
    const analysis = analyzer.analyzeTravelSummary(summary, dogInfo, nowMs);

    // 替补看家优先选疲劳最久的斑点狗
    const guard1 = analyzer.selectGuardReplacementDog(analysis, 90031);
    assert.equal(guard1.dogId, 90003);

    // fastest + allowSwapGuard=true：选速度最快的比熊犬出发，并附带把疲劳斑点狗换上看家
    const pickFastest = analyzer.selectAutoDog(analysis, { strategy: 'fastest', allowSwapGuard: true });
    assert.equal(pickFastest.dogId, 90031);
    assert.equal(pickFastest.swapGuardDog.dogId, 90003);

    // fastest + allowSwapGuard=false：绝不选看家犬，直接选空闲的柯基
    const pickNoSwap = analyzer.selectAutoDog(analysis, { strategy: 'fastest', allowSwapGuard: false });
    assert.equal(pickNoSwap.dogId, 90011);
    assert.equal(pickNoSwap.swapGuardDog, null);

    // idle_first + allowSwapGuard=true：有空闲非看家狗柯基时优先不换狗
    const pickIdleFirst = analyzer.selectAutoDog(analysis, { strategy: 'idle_first', allowSwapGuard: true });
    assert.equal(pickIdleFirst.dogId, 90011);
    assert.equal(pickIdleFirst.swapGuardDog, null);

    // 场景 2：双狗（比熊犬看家未疲劳 + 牧羊犬疲劳中），idle_first 也能换疲劳牧羊犬看家释放比熊犬
    const twoDogAnalysis = analyzer.analyzeTravelSummary({
        travel_profile: { level: 10, exp: 0 },
        travel_state: { phase: {}, fatigue_until: { 90002: nowSec + 1800 } },
        items: [],
        goods_list: [],
    }, {
        current_deployed_dog_id: 90031,
        dogs: [
            { id: 90031, name: '比熊犬', owned: true, activated: true },
            { id: 90002, name: '牧羊犬', owned: true, activated: true },
        ],
    }, nowMs);
    const pickTwo = analyzer.selectAutoDog(twoDogAnalysis, { strategy: 'idle_first', allowSwapGuard: true });
    assert.equal(pickTwo.dogId, 90031);
    assert.equal(pickTwo.swapGuardDog.dogId, 90002);
    assert.equal(analyzer.selectAutoDog(twoDogAnalysis, { strategy: 'idle_first', allowSwapGuard: false }), null);

    // 场景 3：仅有 1 只狗且正在看家时，无论策略如何都不撤空看家位
    const soloGuard = analyzer.analyzeTravelSummary({
        travel_profile: { level: 1, exp: 0 },
        travel_state: { phase: {}, fatigue_until: {} },
        items: [],
        goods_list: [],
    }, {
        current_deployed_dog_id: 90001,
        dogs: [{ id: 90001, name: '田园犬', owned: true, activated: true }],
    }, nowMs);
    assert.equal(analyzer.selectGuardReplacementDog(soloGuard, 90001), null);
    assert.equal(analyzer.selectAutoDog(soloGuard, { strategy: 'fastest', allowSwapGuard: true }), null);

    // 场景 4：无疲劳狗时，替补看家优先选速度最慢的闲置狗
    const noFatigueAnalysis = analyzer.analyzeTravelSummary({
        travel_profile: { level: 10, exp: 0 },
        travel_state: { phase: {}, fatigue_until: {} },
        items: [],
        goods_list: [],
    }, {
        current_deployed_dog_id: 90031,
        dogs: [
            { id: 90031, name: '比熊犬', owned: true, activated: true },
            { id: 90011, name: '柯基', owned: true, activated: true },
            { id: 90002, name: '牧羊犬', owned: true, activated: true },
        ],
    }, nowMs);
    assert.equal(analyzer.selectGuardReplacementDog(noFatigueAnalysis, 90031).dogId, 90002);
});
