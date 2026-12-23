const { getRoot } = require('../utils/proto');
const { sendMsgAsync } = require('../utils/network');
const { getItemById, getItemImageById } = require('../config/gameConfig');

// 仅由下面的业务模块绑定常量。浏览器不提供服务名、方法名或原始协议。
function bindService(service) {
  const prefix = service.slice(0, service.lastIndexOf('.'));
  const suffix = prefix === 'msgboardpb' ? 'Response' : 'Reply';
  return async function call(method, fields = {}) {
    const root = getRoot();
    const request = root.lookupType(`${prefix}.${method}Request`);
    const reply = root.lookupType(`${prefix}.${method}${suffix}`);
    for (const field of Object.keys(fields)) {
      if (!Object.hasOwn(request.fields, field)) throw new Error(`请求参数与协议定义不符 ${method}.${field}`);
    }
    const message = request.fromObject(fields);
    const error = request.verify(message);
    if (error) throw new Error(error);
    const { body } = await sendMsgAsync(service, method, request.encode(message).finish());
    return reply.toObject(reply.decode(body), { longs: String, defaults: true });
  };
}

function integer(value, min = 1, max = 2147483647) {
  if (!/^\d+$/.test(String(value)) || Number(value) < min || Number(value) > max) {
    throw new Error('编号或数量超出有效范围');
  }
  return Number(value);
}

// 物品 uid 与建筑实例 ID 可能超过 JS 安全整数，跨进程时保持十进制字符串。
function id(value) {
  const key = String(value);
  if ((typeof value === 'number' && !Number.isSafeInteger(value))
    || !/^[1-9]\d{0,18}$/.test(key) || BigInt(key) > 9223372036854775807n) {
    throw new Error('无效的对象编号');
  }
  return key;
}

function keyText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new Error('无效的标识');
  return value.trim();
}

function list(values, parse = id) {
  if (!Array.isArray(values) || !values.length || values.length > 100) throw new Error('请一次选择 1 至 100 项');
  return [...new Set(values.map(v => parse(v)))];
}

function flag(value) {
  if (typeof value !== 'boolean') throw new Error('请指定操作状态');
  return value;
}

function itemInfo(itemId) {
  const key = Number(itemId);
  return { name: getItemById(key)?.name || `物品 #${key}`, image: getItemImageById(key) || '' };
}

function rewards(items = []) {
  return items.map(item => ({ id: String(item.id), count: Number(item.count), ...itemInfo(item.id) }));
}

module.exports = { bindService, integer, id, keyText, list, flag, itemInfo, rewards };
