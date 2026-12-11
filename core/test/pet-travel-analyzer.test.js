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

    // 2) 看家中(current_deployed_dog_id) 即使服务端 activated=false 也视作已激活并保留自定义昵称
    assert.equal(byId.get(90031).owned, true);
    assert.equal(byId.get(90031).activated, true);
    assert.equal(byId.get(90031).canDepart, true);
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
