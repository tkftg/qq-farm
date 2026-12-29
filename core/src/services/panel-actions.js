const actions = Object.freeze({
  ...require('./panel-inventory'),
  ...require('./panel-social'),
  ...require('./panel-official'),
  ...require('./panel-game-settings'),
  ...require('./panel-homestead'),
});

async function runPanelAction(name, params = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(actions, name)) throw new Error('不支持的面板操作');
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('无效的操作参数');
  return actions[name](params);
}

module.exports = { runPanelAction };
