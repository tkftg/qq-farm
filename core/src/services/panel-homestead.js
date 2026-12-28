const { bindService, integer, id, list, rewards, itemInfo } = require('./panel-rpc');
const { inRanchScene } = require('./pasture-scene');
const { invalidatePanelBagCache } = require('./warehouse');
const { getUserState } = require('../utils/network');
const operations = require('./pasture-operations');
const { runWithPastureContext } = require('./pasture-context');
const names = require('../gameConfig/PastureNames.json');

const estate = bindService('gamepb.homesteadpb.HomesteadService');
const city = bindService('gamepb.homesteadpb.MainCityService');
const book = bindService('gamepb.illustratedpb.IllustratedService');

function inScene(fn) {
  return params => inRanchScene(() => fn(params), { onLocked: 'throw' });
}

// 先校验当前报价，再在写请求周围使用牧场的待核对账本。只把已发包且结果未知的请求留给面板核对。
async function write(target, label, items, send) {
  const account = getUserState()?.accountId || process.env.FARM_ACCOUNT_ID;
  if (!account) throw new Error('牧场操作缺少账号标识');
  const costs = items.map(item => ({ resourceKey: `item:${item.id}`, amount: String(item.count) }));
  if (operations.hasPendingTarget(account, target) || costs.some(c => Number(operations.reserved(account, c.resourceKey)) > 0)) {
    throw new Error('有相同目标或道具的操作结果未知，请先在牧场页面核对');
  }
  const record = operations.addPending(account, { target, label, costs });
  let sent;
  try {
    const result = await runWithPastureContext({ onSent(service, method) { sent = { service, method }; } }, send);
    operations.acknowledge(account, record.id);
    return result;
  } catch (err) {
    const isRejected = !sent
      || ((err && (err.isServerBusinessError === true || err.name === 'GatewayError'))
        && ((err.methodName === sent.method && err.serviceName === sent.service)
          || (!err.methodName && String(err.message || '').startsWith(`${sent.service}.${sent.method}`))));
    if (isRejected) {
      operations.acknowledge(account, record.id);
      throw err;
    }
    operations.updateMessage(account, record.id, '请求已发出，结果未知');
    throw new Error(`${label}结果未知，请先在牧场页面核对，勿重复提交`);
  }
}

function coordinate(value) {
  return integer(value, 0);
}

function quote(costs) {
  return costs.map(c => `${c.id}x${c.count}`).sort().join(',');
}

function confirmQuote(p, costs) {
  if (p.quote !== quote(costs)) throw new Error('消耗已变化，请刷新核对后重试');
}

function enrichSpeed(speed) {
  if (!speed || !Number(speed.item_id)) return speed;
  return { ...speed, item_name: itemInfo(speed.item_id).name };
}

function facility(entry) {
  return { ...entry, name: entry.name || names.facilities[entry.facility_id] || `建筑 #${entry.facility_id}` };
}

async function getEstate(includeInventory = false) {
  const data = await estate('AllCells');
  const stock = includeInventory && !data.building_items.length
    ? (await estate('GetBuildingList')).items : data.building_items;
  const placed = new Set(data.facilities.map(f => f.instance_id));
  const regionMap = new Map();
  for (const cell of data.cells) {
    if (!cell.region_id) continue;
    const previous = regionMap.get(cell.region_id);
    if (!previous || Number(cell.unlock_end_time) > 0 || cell.unlock_need.length > previous.cost.length) {
      regionMap.set(cell.region_id, {
        id: cell.region_id, end: Number(cell.unlock_end_time), seconds: cell.unlock_secs,
        cost: rewards(cell.unlock_need), quote: quote(cell.unlock_need), status: cell.status,
      });
    }
  }
  return {
    width: data.grid_width, height: data.grid_height,
    cells: data.cells.map(c => ({ x: c.grid_x, y: c.grid_y, occupied: c.occupied_by, region: c.region_id, status: c.status })),
    facilities: data.facilities.map(f => facility({
      instance_id: f.instance_id, facility_id: f.facility_id, level: f.level, position_x: f.position_x, position_y: f.position_y,
      rotation: f.rotation, width: f.width, height: f.height, upgrade_end_time: Number(f.upgrade_end_time),
    })),
    inventory: stock.filter(b => !placed.has(b.inst_id)).map(facility),
    regions: [...regionMap.values()], speed: enrichSpeed(data.region_speed_up), quota: data.region_quota_count, used: data.region_occupied_count,
  };
}

async function cityView() {
  const data = await city('GetMainCityInfo', { source: 0 });
  const buildings = data.main_city?.speed_up ? (await estate('GetBuildingList')).items : [];
  const upgrading = buildings.filter(b => b.inst_id !== data.main_city?.inst_id && Number(b.upgrade_end_time) > 0)
    .map(b => ({ id: b.inst_id, name: facility(b).name, end: Number(b.upgrade_end_time) }));
  return {
    upgrading,
    city: data.main_city && {
      ...data.main_city,
      name: data.main_city.name || names.facilities[data.main_city.facility_id] || '主城',
      speed_up: enrichSpeed(data.main_city.speed_up),
      upgrade_cost: rewards(data.main_city.upgrade_cost),
    },
    goods: data.goods.map(g => ({
      ...g,
      name: g.name || names.facilities[g.facility_id] || '',
      quote: quote(g.cost),
      cost: rewards(g.cost),
    })),
  };
}

async function purchase(p) {
  const goodsId = id(p.id);
  const { goods } = await city('GetMainCityInfo', { source: 0 });
  const offer = goods.find(g => g.goods_id === goodsId);
  if (!offer || offer.state !== 1 || (offer.max_count > 0 && offer.built_count >= offer.max_count)) throw new Error('该建筑已不可购买');
  confirmQuote(p, offer.cost);
  const reply = await write(`building:buy:${goodsId}`, `购买${offer.name || goodsId}`, offer.cost,
    () => city('BuyBuilding', { goods_id: goodsId }));
  invalidatePanelBagCache();
  return { consumed: rewards(reply.consumed), items: reply.items };
}

async function unlock(p) {
  const region = integer(p.region);
  const current = (await getEstate()).regions.find(r => r.id === region);
  if (!current || current.status !== 6 || current.end || current.quote !== p.quote) throw new Error('区域或解锁条件已变化，请刷新');
  await write(`region:${region}`, `解锁区域 ${region}`, current.cost,
    () => estate('UnlockRegion', { region_id: region, do_shared: false }));
  invalidatePanelBagCache();
  return {};
}

async function speedUp(p) {
  const area = p.region != null;
  const snapshot = area ? await getEstate() : await cityView();
  if (area && !snapshot.regions.some(r => r.id === integer(p.region) && r.status === 7)) throw new Error('区域不在解锁中');
  if (!area && snapshot.city?.upgrade?.inst_id !== id(p.id) && !snapshot.upgrading.some(b => b.id === id(p.id))) {
    throw new Error('建筑不在升级中');
  }
  const speed = area ? snapshot.speed : snapshot.city?.speed_up;
  const count = integer(p.count);
  if (!speed || speed.item_id !== id(p.item) || count > Number(speed.own_count)) throw new Error('加速道具已变化或数量不足');
  const args = { count, item_id: speed.item_id };
  const target = area ? `region:${integer(p.region)}` : `building:${id(p.id)}`;
  const reply = await write(target, area ? '区域解锁加速' : '建筑升级加速', [{ id: speed.item_id, count }], () => area
    ? estate('SpeedUpRegionUnlock', { ...args, region_id: integer(p.region) })
    : estate('SpeedUpBuildingUpgrade', { ...args, inst_id: id(p.id) }));
  invalidatePanelBagCache();
  return { consumed: rewards(reply.consumed) };
}

module.exports = {
  estate: inScene(() => getEstate(true)),
  city: inScene(cityView),
  buyBuilding: inScene(purchase),
  unlockRegion: inScene(unlock),
  speedUp: inScene(speedUp),
  knownGoods: inScene(p => city('MarkGoodsKnown', { goods_ids: list(p.ids) })),
  knownBuildings: inScene(p => estate('MarkBuildingKnown', { inst_ids: list(p.ids) })),
  completeRegion: inScene(async (p) => {
    const region = integer(p.region);
    if (!(await getEstate()).regions.some(r => r.id === region && r.status === 8)) throw new Error('区域尚未到达确认状态');
    await estate('CompleteRegionUnlock', { region_id: region });
    return {};
  }),
  place: inScene(p => estate('PlaceFacility', {
    inst_id: id(p.id), position_x: coordinate(p.x), position_y: coordinate(p.y), rotation: integer(p.rotation, 0, 3),
  })),
  move: inScene(p => estate('MoveFacility', {
    instance_id: id(p.id), new_position_x: coordinate(p.x), new_position_y: coordinate(p.y), new_rotation: integer(p.rotation, 0, 3),
  })),
  remove: inScene(p => estate('RemoveFacility', { instance_id: id(p.id) })),
  building: inScene(async (p) => {
    const { info } = await estate('GetFacilityInfo', { instance_id: id(p.id) });
    if (!info) throw new Error('未找到建筑信息');
    return { name: info.name, level: info.level, capacity: info.capacity, cost: rewards(info.upgrade_cost) };
  }),
  async animals() {
    return Object.entries(names.animals).map(([key, name]) => ({ id: key, name }));
  },
  rank: inScene(async (p) => {
    const data = await book('GetRanchWeightRankV2', { animal_id: id(p.id) });
    return { groups: data.groups.map(g => ({ ...g, name: names.animals[g.animal_id] || g.animal_id })) };
  }),
};
