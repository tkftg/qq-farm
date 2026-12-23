const test = require('node:test');
const assert = require('node:assert/strict');

const { loadProto, types } = require('../src/utils/proto');
const { normalizeInt64Map, analyzeTravelSummary } = require('../src/services/pet-travel-analyzer');

test('travelpb 与修正后的 dogpb Proto 加载与前缀注册完整', async () => {
    await loadProto();

    const expectedTypes = [
        'TravelGetTravelInfoRequest',
        'TravelGetTravelInfoReply',
        'TravelClaimInitialItemRequest',
        'TravelClaimInitialItemReply',
        'TravelPlaceItemRequest',
        'TravelPlaceItemReply',
        'TravelClaimSettleRequest',
        'TravelClaimSettleReply',
        'TravelClaimLetterRequest',
        'TravelClaimLetterReply',
        'TravelBuyGoodsRequest',
        'TravelBuyGoodsReply',
        'TravelGetMapReply',
        'TravelGetDiariesReply',
        'TravelTravelSummaryNotify',
        'TravelTravelRedDotNotify',
    ];
    for (const name of expectedTypes) {
        assert.ok(types[name], `缺少注册类型 ${name}`);
    }
    // 确认未覆盖 shoppb 的 BuyGoodsRequest
    assert.notEqual(types.BuyGoodsRequest, types.TravelBuyGoodsRequest);
});

test('TravelSummary / TravelDogsState / PlaceItemRequest 编解码往返一致', async () => {
    await loadProto();

    const summaryBytes = types.TravelGetTravelInfoReply.encode({
        summary: {
            travel_profile: { level: 3, exp: 420 },
            travel_state: {
                fatigue_until: { 90001: 1800000100 },
                phase: { 90001: 2 },
                prepare_start_s: 1799990000,
                prepare_end_s: 1799990060,
                travel_start_s: 1799990060,
                travel_end_s: 1800004460,
            },
            trip_id: 123456789,
            luggage: {
                food: { id: 8010011, count: 1 },
                toy: { id: 70110001, count: 1 },
            },
            items: [{ id: 8010011, count: 5 }],
            goods_list: [
                { id: 30001, price: 500, item_id: 8010011, item_count: 1, unlocked: true },
                { id: 30004, price: 20, item_id: 8010014, item_count: 1, unlocked: true },
            ],
            letters: [
                { uid: 77, letter_cfg_id: 1001, created_at: 1799980000, items: [{ id: 1001, count: 800 }], dog_id: 90001 },
            ],
            initial_item: { pending: true, items: [{ id: 8010011, count: 1 }] },
        },
    }).finish();

    const decoded = types.TravelGetTravelInfoReply.decode(summaryBytes);
    assert.equal(Number(decoded.summary.travel_profile.level), 3);
    // protobufjs 把 map<int64, ...> 的键 decode 成 8 字节 LongBits 哈希字符串，需经 normalizeInt64Map / analyzeTravelSummary 还原
    const phaseMap = normalizeInt64Map(decoded.summary.travel_state.phase);
    const fatigueMap = normalizeInt64Map(decoded.summary.travel_state.fatigue_until);
    assert.equal(phaseMap[90001], 2);
    assert.equal(fatigueMap[90001], 1800000100);
    const analysis = analyzeTravelSummary(decoded.summary, null, 1799995000 * 1000);
    assert.equal(analysis.activeDog.dogId, 90001);
    assert.equal(analysis.activePhase, 2);
    assert.equal(Number(decoded.summary.luggage.food.id), 8010011);
    assert.equal(decoded.summary.initial_item.pending, true);
    assert.equal(decoded.summary.letters.length, 1);

    const placeBytes = types.TravelPlaceItemRequest.encode({
        foods: [{ id: 8010011, count: 1 }],
        toys: [{ id: 70110001, count: 1 }],
        dog_id: 90001,
    }).finish();
    const placeDec = types.TravelPlaceItemRequest.decode(placeBytes);
    assert.equal(Number(placeDec.dog_id), 90001);
    assert.equal(Number(placeDec.foods[0].id), 8010011);
});

test('修正后的 dogpb.DogInfo 与 GetDogInfoReply 保留 owned/activated 与旧兼容字段', async () => {
    await loadProto();

    const bytes = types.GetDogInfoReply.encode({
        dogs: [
            { id: 90001, name: '田园犬', owned: true, activated: true, expire_time: 0 },
            { id: 90031, name: '比熊犬', owned: false, activated: false },
        ],
        current_deployed_dog_id: 90001,
        pending_gift_count: 2,
    }).finish();

    const decoded = types.GetDogInfoReply.decode(bytes);
    assert.equal(decoded.dogs.length, 2);
    assert.equal(decoded.dogs[0].owned, true);
    assert.equal(decoded.dogs[0].activated, true);
    assert.equal(decoded.dogs[0].name, '田园犬');
    assert.equal(Number(decoded.current_deployed_dog_id), 90001);
    assert.equal(Number(decoded.pending_gift_count), 2);
});

test('旅行结算兼容单城市、隐藏城市及结伴城市列表，不丢失无道具奖励的待领状态', async () => {
    await loadProto();
    const { summary } = types.TravelGetTravelInfoReply.decode(Buffer.from('0a062a0408071009', 'hex'));
    const single = analyzeTravelSummary(summary);
    assert.equal(single.hasPendingSettle, true);
    assert.deepEqual(single.pendingSettle.cities.map(city => city.cityId), [7, 9]);
    const mixed = analyzeTravelSummary({ pending: { ...summary.pending, city_ids: [7, 8], hidden_city_ids: [0, 9] } });
    assert.deepEqual(mixed.pendingSettle.cities.map(city => city.cityId), [7, 8, 9]);
    assert.equal(analyzeTravelSummary({ pending: {} }).hasPendingSettle, false);
});
