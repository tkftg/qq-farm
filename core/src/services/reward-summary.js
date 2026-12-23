const { getItemById } = require('../config/gameConfig');
const { toNum } = require('../utils/utils');

// 1002 是点券，1101 是种植经验。保留旧回包的金币和经验别名。
function formatSingleReward(id, count = 1) {
  const itemId = toNum(id);
  const amount = toNum(count);
  if (itemId <= 0 || amount <= 0) return '';
  if (itemId === 1001 || itemId === 500001) return `金币${amount}`;
  if (itemId === 1101 || itemId === 500002) return `经验${amount}`;
  if (itemId === 1002) return `点券${amount}`;
  const name = getItemById(itemId)?.name || `物品#${itemId}`;
  return `${name}x${amount}`;
}

function getRewardSummary(items) {
  if (!Array.isArray(items)) return '';
  return items.map(item => formatSingleReward(item?.id, item?.count ?? 0)).filter(Boolean).join('/');
}

module.exports = { formatSingleReward, getRewardSummary };
