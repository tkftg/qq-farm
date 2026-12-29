const { getItemById, getItemImageById, getPlantByFruitId } = require('../config/gameConfig');
const { types } = require('../utils/proto');
const { sendMsgAsync } = require('../utils/network');
const { toNum } = require('../utils/utils');

async function getCareerInfo(gid) {
  const numericGid = toNum(gid);
  if (!numericGid) throw new Error('缺少有效的角色 GID');

  const payload = types.CareerInfoGetRequest.encode(
    types.CareerInfoGetRequest.create({ gid: numericGid }),
  ).finish();
  const { body } = await sendMsgAsync(
    'gamepb.careerpb.CareerService',
    'CareerInfoGet',
    payload,
  );
  const reply = types.CareerInfoGetReply.decode(body);

  return normalizeCareer(reply, numericGid);
}

function normalizeCareer(reply, numericGid) {
  const farm = reply.farm || reply;
  const ranch = reply.ranch;
  const restaurant = reply.restaurant;
  function itemsOf(rows, kind) {
    return (rows || []).map((item) => {
      const id = toNum(item.fruit_id);
      const dish = kind === 'dish' && require('./restaurant-analyzer');
      const name = dish ? dish.getDishName(id) : getItemById(id)?.name || getPlantByFruitId(id)?.name || '物品 #' + id;
      return {
        seedId: id, fruitId: id, name,
        image: dish ? dish.getDishImage(id) : getItemImageById(id),
        harvestCount: toNum(item.harvest_count),
      };
    });
  }

  return {
    items: itemsOf(farm.harvest_items),
    ranch: ranch ? {
      items: itemsOf(ranch.harvest_items),
      level: toNum(ranch.level), exp: toNum(ranch.exp),
      totalProduced: toNum(ranch.total_produced),
      totalHarvestCount: toNum(ranch.total_harvest_count),
      totalStealCount: toNum(ranch.total_steal_count),
    } : null,
    restaurant: restaurant ? {
      name: restaurant.name, level: toNum(restaurant.level), exp: toNum(restaurant.exp),
      decorLevel: toNum(restaurant.decor_level), decorScore: toNum(restaurant.decor_score),
      totalSold: toNum(restaurant.total_sold), mainSold: toNum(restaurant.total_main_sold),
      sideSold: toNum(restaurant.total_side_sold), freeloadCount: toNum(restaurant.freeload_count),
      flowers: toNum(restaurant.received_flower_count),
      items: itemsOf(restaurant.sold_dishes, 'dish'),
      mainItems: itemsOf(restaurant.main_sold_dishes, 'dish'),
      sideItems: itemsOf(restaurant.side_sold_dishes, 'dish'),
    } : null,
    totalHarvestCount: toNum(farm.total_harvest_count),
    totalStealCount: toNum(farm.total_steal_count),
    name: String(reply.name || ''),
    avatar: String(reply.avatar_url || ''),
    level: toNum(reply.level),
    exp: toNum(reply.exp),
    gid: toNum(reply.gid) || numericGid,
    platform: toNum(reply.platform),
    openId: String(reply.open_id || ''),
  };
}

module.exports = { getCareerInfo, normalizeCareer };
