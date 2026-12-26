const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-cardbook-'));
process.env.FARM_DATA_DIR = dataDir;
const privateConfigPath = path.join(dataDir, 'private-config.json');
fs.writeFileSync(privateConfigPath, '{}\n', { mode: 0o600 });
process.env.FARM_PRIVATE_CONFIG_FILE = privateConfigPath;

const gameConfig = require('../src/config/gameConfig');
const { loadProto, types } = require('../src/utils/proto');
const cardbook = require('../src/services/pet-travel-cardbook');
const { registerAdminPetTravelRoutes } = require('../src/controllers/admin-pet-travel-routes');

test.before(async () => {
    await loadProto();
});

test.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test('1103、29007 等缺失物品与植物配置加载完整且无重复 ID', () => {
    const itemsPath = path.join(__dirname, '../src/gameConfig/EventItems.json');
    const plantsPath = path.join(__dirname, '../src/gameConfig/EventPlants.json');
    const eventItems = JSON.parse(fs.readFileSync(itemsPath, 'utf8'));
    const eventPlants = JSON.parse(fs.readFileSync(plantsPath, 'utf8'));

    assert.equal(new Set(eventItems.map(x => x.id)).size, eventItems.length, 'EventItems 不得出现重复 ID');
    assert.equal(new Set(eventPlants.map(x => x.id)).size, eventPlants.length, 'EventPlants 不得出现重复 ID');

    assert.equal(gameConfig.getItemById(1103)?.name, '探险经验');
    assert.equal(Number(gameConfig.getItemById(1103)?.type), 39);

    assert.equal(gameConfig.getItemById(29007)?.name, '珙桐种子');
    assert.equal(Number(gameConfig.getItemById(29007)?.type), 5);
    assert.equal(gameConfig.getItemById(49007)?.name, '珙桐');
    assert.equal(gameConfig.getItemById(1049007)?.name, '黄金·珙桐');

    const plant29007 = gameConfig.getPlantBySeedId(29007);
    assert.equal(plant29007?.id, 1029007);
    assert.equal(plant29007?.name, '珙桐');
    assert.equal(plant29007?.size, 1);

    assert.equal(gameConfig.getPlantById(1028005)?.name, '金露云酪');
    assert.equal(gameConfig.getPlantById(1028005)?.size, 2);
});

test('cardbookpb Proto 加载、前缀注册与消息编解码往返一致', () => {
    assert.ok(types.CardBookGetCardBookRequest, '应注册 CardBookGetCardBookRequest');
    assert.ok(types.CardBookGetCardBookReply, '应注册 CardBookGetCardBookReply');
    assert.ok(types.CardBookCardBookChangedNotify, '应注册 CardBookCardBookChangedNotify');

    const inboxMsg = types.CardBookGetCardInboxReply.create({
        messages: [{
            message_id: 'msg-001',
            type: 1,
            from_gid: 88001,
            card_id: 1700001,
            created_at: 1797000000,
            dog_id: 90031,
            sender_name: '好友小甲',
        }],
    });
    const decoded = types.CardBookGetCardInboxReply.decode(
        types.CardBookGetCardInboxReply.encode(inboxMsg).finish(),
    );
    assert.equal(decoded.messages.length, 1);
    assert.equal(decoded.messages[0].message_id, 'msg-001');
    assert.equal(Number(decoded.messages[0].from_gid), 88001);
    assert.equal(Number(decoded.messages[0].card_id), 1700001);
    assert.equal(decoded.messages[0].sender_name, '好友小甲');
});

test('buildCardBookView 正确计算集卡进度、四档奖励、解锁与赠卡/索卡状态', () => {
    // 准备 10 张已获得卡（其中前 2 张持有 2 张可用于赠送）
    const ptc = require('../src/gameConfig/PetTravelConfig.json');
    const ownedIds = ptc.cardBook.cards.slice(0, 10).map(c => c.id);
    const cards = ownedIds.map((id, idx) => ({
        card_id: id,
        count: idx < 2 ? 2 : 1,
        is_new: idx === 0,
        first_acquired_at: 1797000100,
        first_acquired_source: 1,
        first_acquired_dog_id: 90031,
        first_gift_sender_name: '',
    }));

    const view = cardbook.buildCardBookView({
        cardBookReply: {
            cards,
            books: [{ book_id: 1, claimed_reward_ids: [] }],
        },
        inboxReply: {
            messages: [
                {
                    message_id: 'gift-1',
                    type: 1,
                    from_gid: 9001,
                    card_id: ownedIds[2],
                    created_at: 1797000200,
                    sender_name: '赠卡好友',
                },
                {
                    message_id: 'req-1',
                    type: 2,
                    from_gid: 9002,
                    card_id: ownedIds[0],
                    created_at: 1797000300,
                    sender_name: '索卡好友',
                },
            ],
        },
        quotaReply: {
            daily_gift_remaining: 2,
            daily_request_remaining: 3,
        },
        fragmentCount: 25,
    });

    assert.equal(view.fragmentCount, 25);
    assert.equal(view.books.length, 1);
    const book = view.books[0];
    assert.equal(book.totalCount, 40);
    assert.equal(book.collectedCount, 10);
    assert.equal(book.completionRate, 25);

    // 集齐 10 张档位可领取，20 张档位未达成
    assert.equal(book.progressRewards[0].claimable, true);
    assert.equal(book.progressRewards[1].claimable, false);

    // 卡片可赠/可解锁判定
    const giftableCard = book.cards.find(c => c.cardId === ownedIds[0]);
    assert.equal(giftableCard.giftableCount, 1);
    assert.equal(giftableCard.canGift, true);

    const missingCheapCard = book.cards.find(c => !c.owned && c.unlockFragmentCost <= 20);
    assert.ok(missingCheapCard);
    assert.equal(missingCheapCard.canUnlockByFragment, true);
    assert.equal(missingCheapCard.canRequest, true);

    const reqMsg = view.inbox.find(m => m.messageId === 'req-1');
    assert.equal(reqMsg.canAgree, true);
    assert.equal(view.stats.claimableProgressCount, 1);
    assert.equal(view.stats.inboxGiftCount, 1);
    assert.equal(view.stats.inboxRequestCount, 1);
    assert.equal(view.stats.newCardCount, 1);
});

test('runCardBookAutoClaims 仅自动领进度奖励与好友赠卡，绝不解锁或主动/同意赠卡', async t => {
    const netPath = require.resolve('../src/utils/network');
    const apiPath = require.resolve('../src/services/pet-travel-cardbook-api');
    const svcPath = require.resolve('../src/services/pet-travel-cardbook');
    const oldNet = require.cache[netPath];
    const oldApi = require.cache[apiPath];
    const oldSvc = require.cache[svcPath];

    const ptc = require('../src/gameConfig/PetTravelConfig.json');
    const ownedCards = ptc.cardBook.cards.slice(0, 10).map(c => ({
        card_id: c.id,
        count: 2,
    }));

    const calls = [];
    let getCardBookFinished = false;
    let inboxSawCardBookFinished = false;
    t.after(() => {
        if (oldNet) require.cache[netPath] = oldNet;
        else delete require.cache[netPath];
        if (oldApi) require.cache[apiPath] = oldApi;
        else delete require.cache[apiPath];
        if (oldSvc) require.cache[svcPath] = oldSvc;
        else delete require.cache[svcPath];
    });

    const net = require('../src/utils/network');
    require.cache[netPath] = {
        id: netPath,
        filename: netPath,
        loaded: true,
        exports: {
            ...net,
            sendMsgAsync: async (service, method, bytes) => {
                calls.push({ service, method });
                if (method === 'GetCardBook') {
                    await new Promise(resolve => setTimeout(resolve, 10));
                    getCardBookFinished = true;
                    return {
                        body: types.CardBookGetCardBookReply.encode({
                            cards: ownedCards,
                            books: [{ book_id: 1, claimed_reward_ids: [] }],
                        }).finish(),
                    };
                }
                if (method === 'GetCardInbox') {
                    inboxSawCardBookFinished = getCardBookFinished;
                    return {
                        body: types.CardBookGetCardInboxReply.encode({
                            messages: [
                                { message_id: 'gift-auto', type: 1, from_gid: 1001, card_id: 1700001, sender_name: '甲' },
                                { message_id: 'req-skip', type: 2, from_gid: 1002, card_id: 1700001, sender_name: '乙' },
                            ],
                        }).finish(),
                    };
                }
                if (method === 'ClaimBookProgressReward') {
                    assert.equal(Buffer.from(bytes).toString('hex'), '08001001');
                    return {
                        body: types.CardBookClaimBookProgressRewardReply.encode({
                            rewards: [{ id: 1005, count: 1000 }],
                            book_state: { book_id: 1, claimed_reward_ids: [1] },
                        }).finish(),
                    };
                }
                if (method === 'ClaimCardGift') {
                    return {
                        body: types.CardBookClaimCardGiftReply.encode({
                            card: { card_id: 1700001, count: 3 },
                            rewards: [],
                        }).finish(),
                    };
                }
                throw new Error(`Unexpected RPC method: ${method}`);
            },
        },
    };
    delete require.cache[apiPath];
    delete require.cache[svcPath];

    const isolatedCardbook = require('../src/services/pet-travel-cardbook');
    isolatedCardbook.resetCardBookAutoStateForTests();
    const actions = [];
    const res = await isolatedCardbook.runCardBookAutoClaims({ actions });

    assert.equal(inboxSawCardBookFinished, true, 'GetCardBook 完成后才能请求 GetCardInbox');
    assert.equal(res.claimedProgress, 1);
    assert.equal(res.claimedGifts, 1);
    assert.equal(actions.length, 2);
    assert.deepEqual(
        calls.map(c => c.method),
        ['GetCardBook', 'GetCardInbox', 'ClaimBookProgressReward', 'ClaimCardGift'],
    );
});

test('runCardBookAutoClaims 在 GetCardBook 超时或失败后不发 GetCardInbox 并进入 30 分钟冷却', async t => {
    const netPath = require.resolve('../src/utils/network');
    const apiPath = require.resolve('../src/services/pet-travel-cardbook-api');
    const svcPath = require.resolve('../src/services/pet-travel-cardbook');
    const oldNet = require.cache[netPath];
    const oldApi = require.cache[apiPath];
    const oldSvc = require.cache[svcPath];

    const calls = [];
    let shouldFail = true;
    t.after(() => {
        if (oldNet) require.cache[netPath] = oldNet;
        else delete require.cache[netPath];
        if (oldApi) require.cache[apiPath] = oldApi;
        else delete require.cache[apiPath];
        if (oldSvc) require.cache[svcPath] = oldSvc;
        else delete require.cache[svcPath];
    });

    const net = require('../src/utils/network');
    require.cache[netPath] = {
        id: netPath,
        filename: netPath,
        loaded: true,
        exports: {
            ...net,
            sendMsgAsync: async (service, method, _body, timeoutMs) => {
                calls.push({ service, method, timeoutMs });
                if (method === 'GetCardBook') {
                    if (shouldFail) throw new Error('请求超时: GetCardBook');
                    return {
                        body: types.CardBookGetCardBookReply.encode({
                            cards: [],
                            books: [{ book_id: 1, claimed_reward_ids: [] }],
                        }).finish(),
                    };
                }
                if (method === 'GetCardInbox') {
                    return {
                        body: types.CardBookGetCardInboxReply.encode({ messages: [] }).finish(),
                    };
                }
                throw new Error(`Unexpected RPC method: ${method}`);
            },
        },
    };
    delete require.cache[apiPath];
    delete require.cache[svcPath];

    const isolatedCardbook = require('../src/services/pet-travel-cardbook');
    isolatedCardbook.resetCardBookAutoStateForTests();

    const r1 = await isolatedCardbook.runCardBookAutoClaims({ actions: [] });
    assert.deepEqual(r1, { claimedProgress: 0, claimedGifts: 0 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GetCardBook');
    assert.equal(calls[0].timeoutMs, 8000);

    // 冷却期内再次触发，直接跳过不发任何 RPC
    const r2 = await isolatedCardbook.runCardBookAutoClaims({ actions: [] });
    assert.equal(r2.skipped, true);
    assert.equal(calls.length, 1);

    // 重置冷却后恢复正常巡检
    isolatedCardbook.resetCardBookAutoStateForTests();
    shouldFail = false;
    const r3 = await isolatedCardbook.runCardBookAutoClaims({ actions: [] });
    assert.deepEqual(r3, { claimedProgress: 0, claimedGifts: 0 });
    assert.deepEqual(calls.map(c => c.method), ['GetCardBook', 'GetCardBook', 'GetCardInbox']);
});

test('注册全部旅行纪念 HTTP 路由并校验鉴权与转发', async () => {
    const routes = { get: {}, post: {} };
    const app = {
        get: (p, fn) => { routes.get[p] = fn; },
        post: (p, fn) => { routes.post[p] = fn; },
    };
    const forwarded = [];
    const provider = {
        getPetTravelCardBook: async (id, force) => { forwarded.push(['getCardBook', id, force]); return { books: [] }; },
        petTravelUnlockCard: async (id, cardId) => { forwarded.push(['unlock', id, cardId]); return { ok: true }; },
        petTravelClaimCardProgress: async (id, rewardId) => { forwarded.push(['claimProgress', id, rewardId]); return { ok: true }; },
        petTravelClearNewCards: async (id, cardIds) => { forwarded.push(['clearNew', id, cardIds]); return { ok: true }; },
        getPetTravelCardFriendCounts: async (id, cardId) => { forwarded.push(['friendCounts', id, cardId]); return { friends: [] }; },
        petTravelGiftCard: async (id, cardId, gid) => { forwarded.push(['gift', id, cardId, gid]); return { ok: true }; },
        petTravelRequestCard: async (id, cardId, gid) => { forwarded.push(['request', id, cardId, gid]); return { ok: true }; },
        petTravelClaimCardGift: async (id, msgId) => { forwarded.push(['claimGift', id, msgId]); return { ok: true }; },
        petTravelAgreeCardRequest: async (id, msgId) => { forwarded.push(['agreeReq', id, msgId]); return { ok: true }; },
        petTravelRejectCardRequest: async (id, msgId) => { forwarded.push(['rejectReq', id, msgId]); return { ok: true }; },
    };

    registerAdminPetTravelRoutes({
        app,
        provider,
        getAccountIdFromRequest: req => req.accountId || '',
        canAccessAccount: (_req, id) => id === 'acc-1',
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });

    const expectedGet = ['/api/pet-travel/card-book', '/api/pet-travel/card-book/friend-counts'];
    const expectedPost = [
        '/api/pet-travel/card-book/unlock',
        '/api/pet-travel/card-book/claim-progress',
        '/api/pet-travel/card-book/clear-new',
        '/api/pet-travel/card-book/gift',
        '/api/pet-travel/card-book/request',
        '/api/pet-travel/card-book/claim-gift',
        '/api/pet-travel/card-book/agree-request',
        '/api/pet-travel/card-book/reject-request',
    ];
    for (const p of expectedGet) assert.ok(routes.get[p], `missing GET ${p}`);
    for (const p of expectedPost) assert.ok(routes.post[p], `missing POST ${p}`);

    function mockRes() {
        const out = { statusCode: 200, body: null };
        const res = {
            status(code) { out.statusCode = code; return res; },
            json(payload) { out.body = payload; return res; },
        };
        return { res, out };
    }

    const unauth = mockRes();
    await routes.get['/api/pet-travel/card-book']({ accountId: '', query: {} }, unauth.res);
    assert.equal(unauth.out.statusCode, 400);

    const denied = mockRes();
    await routes.get['/api/pet-travel/card-book']({ accountId: 'acc-2', query: {} }, denied.res);
    assert.equal(denied.out.statusCode, 403);

    const ok1 = mockRes();
    await routes.get['/api/pet-travel/card-book']({ accountId: 'acc-1', query: { force: '1' } }, ok1.res);
    assert.equal(ok1.out.statusCode, 200);
    assert.deepEqual(forwarded[0], ['getCardBook', 'acc-1', true]);

    const ok2 = mockRes();
    await routes.post['/api/pet-travel/card-book/gift']({ accountId: 'acc-1', body: { cardId: 1700001, receiverGid: 888 } }, ok2.res);
    assert.equal(ok2.out.statusCode, 200);
    assert.deepEqual(forwarded[1], ['gift', 'acc-1', 1700001, 888]);
});

test('getCardFriendCountsView 即使服务端省略 unlocked(false) 仍允许赠送并按 card_count_valid/数量判定索要', async t => {
    const netPath = require.resolve('../src/utils/network');
    const friendPath = require.resolve('../src/services/friend');
    const apiPath = require.resolve('../src/services/pet-travel-cardbook-api');
    const svcPath = require.resolve('../src/services/pet-travel-cardbook');
    const oldNet = require.cache[netPath];
    const oldFriend = require.cache[friendPath];
    const oldApi = require.cache[apiPath];
    const oldSvc = require.cache[svcPath];

    t.after(() => {
        if (oldNet) require.cache[netPath] = oldNet;
        else delete require.cache[netPath];
        if (oldFriend) require.cache[friendPath] = oldFriend;
        else delete require.cache[friendPath];
        if (oldApi) require.cache[apiPath] = oldApi;
        else delete require.cache[apiPath];
        if (oldSvc) require.cache[svcPath] = oldSvc;
        else delete require.cache[svcPath];
    });

    const net = require('../src/utils/network');
    require.cache[netPath] = {
        id: netPath,
        filename: netPath,
        loaded: true,
        exports: {
            ...net,
            sendMsgAsync: async (_service, method) => {
                assert.equal(method, 'GetFriendCardCounts');
                return {
                    body: types.CardBookGetFriendCardCountsReply.encode({
                        self_card_count: 2,
                        friend_counts: [
                            { gid: 101, card_count: 0, card_count_valid: true, unlocked: false, daily_claim_remaining: 3 },
                            { gid: 102, card_count: 2, card_count_valid: true, unlocked: false, daily_claim_remaining: 1 },
                            { gid: 103, card_count: 0, card_count_valid: false, unlocked: false, daily_claim_remaining: 0 },
                        ],
                    }).finish(),
                };
            },
        },
    };
    const realFriend = require('../src/services/friend');
    require.cache[friendPath] = {
        id: friendPath,
        filename: friendPath,
        loaded: true,
        exports: {
            ...realFriend,
            getFriendsList: async () => [
                { gid: 101, name: '缺卡好友', level: 50 },
                { gid: 102, name: '余卡好友', level: 60 },
                { gid: 103, name: '保密好友', level: 70 },
            ],
        },
    };
    delete require.cache[apiPath];
    delete require.cache[svcPath];

    const isolatedCardbook = require('../src/services/pet-travel-cardbook');
    const view = await isolatedCardbook.getCardFriendCountsView(1700001);
    assert.equal(view.selfCardCount, 2);
    assert.equal(view.friends.length, 3);

    const byGid = new Map(view.friends.map(f => [f.gid, f]));
    assert.equal(byGid.get(101).dailyClaimRemaining, 3);
    assert.equal(byGid.get(101).canGiftTo, true);
    assert.equal(byGid.get(101).canRequestFrom, false);

    assert.equal(byGid.get(102).dailyClaimRemaining, 1);
    assert.equal(byGid.get(102).canGiftTo, true);
    assert.equal(byGid.get(102).canRequestFrom, true);

    assert.equal(byGid.get(103).dailyClaimRemaining, 0);
    assert.equal(byGid.get(103).canGiftTo, false);
    assert.equal(byGid.get(103).canRequestFrom, false);
});

test('手动按册领取多档只发一次，保护并发和超时，合并已确认进度', async t => {
    const api = require('../src/services/pet-travel-cardbook-api');
    const warehouse = require('../src/services/warehouse');
    const cfg = require('../src/gameConfig/PetTravelConfig.json').cardBook;
    const snapshot = async () => ({
        cards: cfg.cards.map(c => ({ card_id: c.id, count: 1 })),
        books: [{ book_id: 1, claimed_reward_ids: [] }],
    });
    cardbook.resetCardBookAutoStateForTests();
    t.after(() => cardbook.resetCardBookAutoStateForTests());
    t.mock.method(api, 'getCardBook', snapshot);
    t.mock.method(api, 'getCardBookForPanel', snapshot);
    t.mock.method(api, 'getCardInbox', async () => ({}));
    t.mock.method(api, 'getDailyQuota', async () => ({}));
    t.mock.method(warehouse, 'getBag', async () => ({}));
    let writes = 0;
    t.mock.method(api, 'claimBookProgressReward', async bookId => {
        assert.equal(bookId, 1);
        if (++writes === 1) throw new Error('timeout');
        return { book_state: { book_id: 1, claimed_reward_ids: [1, 2] } };
    });
    await assert.rejects(cardbook.manualClaimProgressReward(1), /timeout/);
    await assert.rejects(cardbook.manualClaimProgressReward(1), /已提交/);
    assert.equal(writes, 1);
    cardbook.resetCardBookAutoStateForTests();
    const first = cardbook.manualClaimProgressReward(1);
    await assert.rejects(cardbook.manualClaimProgressReward(1), /正在领取/);
    const { view } = await first;
    assert.equal(writes, 2);
    assert.deepEqual(view.books[0].progressRewards.filter(r => r.claimed).map(r => r.id), [1, 2]);
    await assert.rejects(cardbook.manualClaimProgressReward(9999), /暂无/);
    assert.equal(writes, 2);
});
