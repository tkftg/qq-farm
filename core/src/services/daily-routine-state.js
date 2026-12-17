const fs = require('node:fs');
const path = require('node:path');
const { getDataFile } = require('../config/runtime-paths');

const stateByAccount = new Map();

function getDateKey(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeAccountId(accountId) {
  return String(accountId || 'default').replace(/[^\w.-]/g, '_').slice(0, 80) || 'default';
}

function statePath(accountId) {
  return getDataFile(`daily-routine-${normalizeAccountId(accountId)}.json`);
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

function sanitizeMeta(meta) {
  if (!isPlainObject(meta)) return null;
  const cleaned = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
      cleaned[k] = v;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

function loadState(accountId, dateKey) {
  const accountKey = normalizeAccountId(accountId);
  const cached = stateByAccount.get(accountKey);
  if (cached && cached.date === dateKey) return cached;

  let state = null;
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(accountKey), 'utf8'));
    if (raw && raw.date === dateKey && raw.done && typeof raw.done === 'object') {
      state = {
        date: dateKey,
        done: { ...raw.done },
        meta: isPlainObject(raw.meta) ? { ...raw.meta } : {},
      };
    }
  } catch { /* 无文件或损坏时安全地重新核对当天任务 */ }

  if (!state) state = { date: dateKey, done: {}, meta: {} };
  stateByAccount.set(accountKey, state);
  return state;
}

function persistState(accountId, state) {
  try {
    const file = statePath(accountId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
    return true;
  } catch {
    // 落盘失败只退化为本进程去重，不能阻断后续每日任务。
    return false;
  }
}

function isDailyRoutineDone(accountId, routineKey, now = new Date()) {
  const key = String(routineKey || '').trim();
  if (!key) return false;
  const state = loadState(accountId, getDateKey(now));
  return state.done[key] === true;
}

function getDailyRoutineMeta(accountId, routineKey, now = new Date()) {
  const key = String(routineKey || '').trim();
  if (!key) return null;
  const state = loadState(accountId, getDateKey(now));
  return isPlainObject(state.meta && state.meta[key]) ? { ...state.meta[key] } : null;
}

function markDailyRoutineDone(accountId, routineKey, nowOrMeta = new Date(), maybeMeta = null) {
  const key = String(routineKey || '').trim();
  if (!key) return false;

  let now = new Date();
  let rawMeta = maybeMeta;
  if (isPlainObject(nowOrMeta)) {
    rawMeta = nowOrMeta;
  } else if (nowOrMeta !== undefined && nowOrMeta !== null) {
    now = nowOrMeta;
  }

  const dateKey = getDateKey(now);
  const state = loadState(accountId, dateKey);
  const wasDone = state.done[key] === true;
  const nextMeta = sanitizeMeta(rawMeta);
  let metaChanged = false;

  if (nextMeta) {
    const prevMeta = isPlainObject(state.meta[key]) ? state.meta[key] : {};
    const mergedMeta = { ...prevMeta, ...nextMeta };
    if (JSON.stringify(prevMeta) !== JSON.stringify(mergedMeta)) {
      state.meta[key] = mergedMeta;
      metaChanged = true;
    }
  }

  if (wasDone && !metaChanged) return false;
  state.done[key] = true;
  persistState(accountId, state);
  return !wasDone || metaChanged;
}

function resetMemoryForTest() {
  stateByAccount.clear();
}

module.exports = {
  getDateKey,
  getDailyRoutineMeta,
  isDailyRoutineDone,
  markDailyRoutineDone,
  resetMemoryForTest,
};
