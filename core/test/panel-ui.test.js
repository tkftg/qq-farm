const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const web = path.resolve(__dirname, '../../web');
const vue = require(path.join(web, 'node_modules/vue'));
const compiler = require(path.join(web, 'node_modules/vue/compiler-sfc'));
const ts = require(path.join(web, 'node_modules/typescript'));

function renderScript(t, file, props = {}, overrides = {}) {
  const account = vue.reactive({ currentAccountId: 'A', currentAccount: {} });
  const friends = vue.reactive({ friends: [], fetchCloseFriendOverview: async () => {} });
  const calls = [];
  function queue(url, options) {
    return new Promise(resolve => calls.push({
      url, options, reply: data => resolve({ data: { ok: true, data } }),
    }));
  }
  const toast = { warning() {}, success() {}, error() {} };
  const deps = {
    'vue': { ...vue, onMounted() {} },
    '@/router/chunk-recovery': { isChunkLoadError: () => false, recoverCurrentChunk: () => false },
    'pinia': { storeToRefs: vue.toRefs },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/friend': { useFriendStore: () => friends },
    '@/stores/status': { useStatusStore: () => vue.reactive({ status: {} }) },
    '@/stores/toast': { useToastStore: () => toast },
    '@/api': { __esModule: true, default: { get: queue, post: queue } },
    ...overrides,
  };
  const source = fs.readFileSync(path.join(web, 'src/components', file), 'utf8');
  const isVue = file.endsWith('.vue');
  const content = isVue ? compiler.compileScript(compiler.parse(source, { filename: file }).descriptor, { id: 'case' }).content : source;
  const code = ts.transpileModule(content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.compileFunction(code, ['require', 'exports'])(name => {
    if (name.endsWith('.vue')) return {};
    assert.ok(deps[name], name);
    return deps[name];
  }, exports);
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const ui = scope.run(() => isVue ? exports.default.setup(vue.reactive(props), { expose() {}, emit() {} }) : exports.usePanel());
  return { ui, calls, friends, account };
}

test('dog selector discards late responses and never feeds the previous target', async (t) => {
  const { ui, calls, account } = renderScript(t, 'ExtraFeaturesPanel.vue');
  ui.selectedFriendGid.value = 1;
  const pending = ui.queryFriendDog();
  ui.selectedFriendGid.value = 2;
  calls[0].reply({ hostGid: 1 });
  await pending;
  assert.equal(ui.friendFeedInfo.value, null);
  await ui.feedFriendDogAction(true);
  assert.equal(calls.length, 1);
  const current = ui.queryFriendDog();
  calls[1].reply({ hostGid: 2, foodList: [{ id: 55, count: 1 }] });
  await current;
  assert.equal(ui.selectedFoodId.value, 55);
  account.currentAccountId = 'B';
  assert.equal(ui.friendFeedInfo.value, null);
  await ui.feedFriendDogAction(true);
  assert.equal(calls.length, 2);
});

test('message board ignores a late response, pages with the current owner and clears drafts on switch', async (t) => {
  const { ui, calls } = renderScript(t, 'friends/FriendsMsgBoardPanel.vue', { accountId: 'A', friends: [] });
  ui.newMessageText.value = '旧草稿';
  ui.targetOwnerGid.value = 22;
  assert.equal(ui.newMessageText.value, '');
  calls[1].reply({ ownerGid: 22, hasMore: true });
  await vue.nextTick();
  calls[0].reply({ ownerGid: 11 });
  await vue.nextTick();
  assert.equal(ui.boardData.value.ownerGid, 22);
  assert.equal(ui.more.value, true);
  const page = ui.fetchPage(2);
  assert.equal(calls[2].options.params.page, 2);
  assert.equal(calls[2].options.params.gid, 22);
  calls[2].reply({ ownerGid: 22, hasMore: false });
  await page;
  assert.equal(ui.more.value, false);
  ui.subMode.value = 'interactions';
  assert.equal(calls[3].options.params.page, 1);
  calls[3].reply({ interactions: [], hasMore: true });
  await vue.nextTick();
  assert.equal(ui.more.value, true);
});

test('close friend batch accurately reports mixed results and stops on account switch', async (t) => {
  const applications = [1, 2, 3].map(gid => ({ gid, applyType: gid === 3 ? 2 : 1 }));
  const { ui, friends, account } = renderScript(t, 'friends/FriendsCloseFriendsPanel.vue', { accountId: 'A', overview: { applications } });
  const attempted = [];
  friends.acceptCloseFriend = async (_, gid) => {
    attempted.push(gid);
    return { ok: gid === 2 };
  };
  const result = await ui.acceptAllEstablish();
  assert.deepEqual(attempted, [1, 2]);
  assert.equal(result.ok, false);
  assert.match(result.error, /已同意 1 条，失败 1 条/);
  friends.acceptCloseFriend = async (_, gid) => {
    attempted.push(gid);
    account.currentAccountId = 'B';
    return { ok: true };
  };
  assert.equal((await ui.acceptAllEstablish()).ok, false);
  assert.deepEqual(attempted, [1, 2, 1]);
});

test('tool requests ignore old responses and discard pending confirmation after an account change', async (t) => {
  const { ui, account, calls } = renderScript(t, 'tools/usePanel.ts');
  const old = ui.load('friendList');
  const next = ui.load('blocked');
  calls[1].reply(['new']);
  await next;
  calls[0].reply(['old']);
  await old;
  assert.equal(ui.data.value[0], 'new');
  ui.change('确认', 'mailDelete', { box: 1, ids: ['a'] }, async () => {});
  account.currentAccountId = 'B';
  ui.settle(true);
  await vue.nextTick();
  assert.equal(calls.length, 2);
});

test('图鉴单买与一键购买在账号或图鉴类型变化时作废，只提交当前确认的订单', async (t) => {
  const orders = [];
  const apple = { name: '苹果', goodsId: 101, price: 30, canBuy: true };
  const store = vue.reactive({
    loading: false, buying: false, items: [apple, { goodsId: 102, price: 50, canBuy: true }],
    summary: {}, clearIllustratedData() {}, fetchList() {},
    async buySeed(...args) { orders.push(args); return { ok: true }; },
    async buyAllSeeds(...args) { orders.push(args); return { ok: true }; },
  });
  const { ui, account } = renderScript(t, '../views/Illustrated.vue', {}, {
    '@/stores/illustrated': { useIllustratedStore: () => store },
    '@/utils/number-format': { formatGoldAmount: String },
  });
  ui.openPurchase(apple);
  assert.match(ui.confirmMessage.value, /账号 A/);
  account.currentAccountId = 'B';
  assert.equal(ui.purchase.value, null);
  await ui.runConfirmedAction();
  ui.openPurchase();
  assert.match(ui.confirmMessage.value, /80 金币/);
  account.currentAccountId = 'A';
  await ui.runConfirmedAction();
  ui.openPurchase();
  ui.illustratedType.value = 2;
  await ui.runConfirmedAction();
  assert.deepEqual(orders, []);

  ui.openPurchase(apple);
  await Promise.all([ui.runConfirmedAction(), ui.runConfirmedAction()]);
  ui.openPurchase();
  await ui.runConfirmedAction();
  assert.deepEqual(orders, [['A', 101, 30], ['A', 2]]);
});
