const { bindService } = require('./panel-rpc');
const { refreshSceneInfo } = require('../utils/network');
const { PLAYABLE, TOGGLEABLE } = require('./scene-state');

const user = bindService('gamepb.userpb.UserService');
const misc = bindService('gamepb.miscpb.MiscService');
const sceneKeys = { 1: 'default_globalscene', 2: 'disable_bigfarm', 3: 'disable_restaurant' };
const prefs = {
  nudge: 'disable_nudge',
  monthCard: 'disable_month_card',
  offline: 'disable_interact_offline_summary',
  board: 'allow_msgboard_apply',
};

function settingsView(state, generic, settings) {
  const rows = new Map(generic.map(row => [row.key, row]));
  const value = (key, fallback) => {
    const row = rows.get(key);
    return row?.has_value ? Number(row.value?.int_val) : fallback;
  };
  const active = state.globalSceneId;
  const scenes = [1, 2, 3].map(id => {
    const status = Number(state.sceneStatuses?.[id]) || 0;
    const enabled = id === 1 || (value(sceneKeys[id], status === 3 ? 1 : 0) === 0);
    return {
      id, status, enabled,
      selectable: id === 1 || (PLAYABLE.includes(status) && enabled),
      toggleable: id !== 1 && TOGGLEABLE.includes(status) && !(enabled && active === id),
    };
  });
  const preferred = value(sceneKeys[1], state.defaultSceneId || 1);
  const preferences = {};
  for (const [key, field] of Object.entries(prefs)) {
    if (key === 'board' && !state.unlockedSystemIds?.some(id => id === 118 || id === 305)) continue;
    if (key === 'offline' && active !== 1) continue;
    preferences[key] = key === 'board' ? !!settings[field] : !settings[field];
  }
  return { active, preferred, scenes, preferences };
}

async function gameSettings() {
  const [state, generic, account] = await Promise.all([
    refreshSceneInfo(),
    misc('GetGenericSettings', { keys: Object.values(sceneKeys) }),
    user('GetUserSettings'),
  ]);
  if (!account.settings) throw new Error('未返回账号偏好，请刷新后重试');
  return settingsView(state, generic.settings, account.settings);
}

function writeSceneKey(id, value) {
  return misc('SetGenericSetting', { key: sceneKeys[id], value: { int_val: value } });
}

let saving = false;
async function changeGameSetting({ key, value, scene }) {
  if (saving) throw new Error('正在保存游戏设置');
  if (typeof key !== 'string' || !['preferred', 'gameplay', ...Object.keys(prefs)].includes(key)) throw new Error('不支持的游戏设置');
  if (key === 'preferred' ? ![1, 2, 3].includes(value) : typeof value !== 'boolean') throw new Error('设置值无效');
  if (key === 'gameplay' && ![2, 3].includes(scene)) throw new Error('玩法无效');
  saving = true;
  try {
    const before = await gameSettings();
    let verify;
    if (key === 'preferred') {
      if (!before.scenes.some(s => s.id === value && s.selectable)) throw new Error('该玩法未开启或尚未解锁');
      await writeSceneKey(1, value);
      verify = result => result.preferred === value;
    } else if (key === 'gameplay') {
      const target = before.scenes.find(s => s.id === scene);
      if (!target.toggleable || (!value && before.active === scene)) throw new Error('请检查解锁状态并先切回农场');
      const reset = !value && before.preferred === scene;
      await writeSceneKey(scene, value ? 0 : 1);
      if (reset) {
        try { await writeSceneKey(1, 1); }
        catch { throw new Error('玩法已关闭，默认入口未能切回农场，请刷新核对'); }
      }
      verify = result => result.scenes.find(s => s.id === scene).enabled === value && (!reset || result.preferred === 1);
    } else {
      if (!Object.hasOwn(before.preferences, key)) throw new Error('当前场景或账号未开放该设置');
      await user('SetUserSettings', { [prefs[key]]: key === 'board' ? value : !value });
      verify = result => result.preferences[key] === value;
    }
    const updated = await gameSettings();
    if (!verify(updated)) throw new Error('服务器返回的设置与预期不一致，请刷新核对');
    return updated;
  } finally {
    saving = false;
  }
}

module.exports = { gameSettings, changeGameSetting };
