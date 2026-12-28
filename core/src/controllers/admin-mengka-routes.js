const mengkaQqLogin = require('../services/mengka-qq-login');

function isAdminUser(user) {
  return Boolean(user && (user.role === 'admin' || user.role === 'super_admin'));
}

function canUseMengka(config, user) {
  if (!config || config.enabled !== true) return false;
  if (!String(config.serviceToken || '').trim()) return false;
  if (isAdminUser(user)) return true;
  return config.allowNonAdmin === true;
}

function serializeMengkaConfig(config) {
  const token = String(config?.serviceToken || '').trim();
  return {
    enabled: config?.enabled === true,
    apiBase: String(config?.apiBase || 'http://127.0.0.1:7878').trim(),
    allowNonAdmin: config?.allowNonAdmin === true,
    autoCacheLogin: config?.autoCacheLogin !== false,
    tokenConfigured: Boolean(token),
    tokenMasked: mengkaQqLogin.maskMengkaToken(token),
  };
}

function registerAdminMengkaRoutes({
  app,
  store,
  logger,
  requireAdminToken,
  requireAdminRole,
  mengkaService = mengkaQqLogin,
}) {
  // 管理员查看配置（脱敏返回，绝不回传明文 serviceToken）
  app.get(
    '/api/admin/mengka-config',
    requireAdminToken,
    requireAdminRole,
    (req, res) => {
      try {
        res.json({ ok: true, data: serializeMengkaConfig(store.getMengkaConfig()) });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );

  // 管理员保存配置
  app.post(
    '/api/admin/mengka-config',
    requireAdminToken,
    requireAdminRole,
    (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const current = store.getMengkaConfig();

        const nextEnabled = body.enabled === undefined ? current.enabled : body.enabled === true;
        const nextApiBaseRaw = body.apiBase === undefined ? current.apiBase : body.apiBase;
        const normalizedApiBase = mengkaService.normalizeMengkaApiBase(nextApiBaseRaw);

        const clearToken = body.clearToken === true;
        const typedToken = body.serviceToken === undefined || body.serviceToken === null
          ? ''
          : String(body.serviceToken).trim();
        const effectiveToken = clearToken ? '' : (typedToken || current.serviceToken || '');

        if (nextEnabled && !effectiveToken) {
          return res.status(400).json({
            ok: false,
            error: '启用 Mengka 登录前请先填写服务令牌（Service Token）',
          });
        }

        const saved = store.setMengkaConfig({
          enabled: nextEnabled,
          apiBase: normalizedApiBase,
          serviceToken: typedToken,
          clearToken,
          allowNonAdmin: body.allowNonAdmin === undefined ? current.allowNonAdmin : body.allowNonAdmin === true,
          autoCacheLogin: body.autoCacheLogin === undefined ? current.autoCacheLogin : body.autoCacheLogin !== false,
        });

        if (logger && typeof logger.warn === 'function') {
          logger.warn('更新 Mengka QQ 登录配置', {
            admin: req.currentUser?.username || '',
            enabled: saved.enabled,
            apiBase: saved.apiBase,
            allowNonAdmin: saved.allowNonAdmin,
            autoCacheLogin: saved.autoCacheLogin,
            tokenConfigured: Boolean(saved.serviceToken),
          });
        }

        res.json({ ok: true, data: serializeMengkaConfig(saved) });
      } catch (error) {
        res.status(400).json({ ok: false, error: error.message });
      }
    },
  );

  // 管理员测试 Mengka 连通性（表单未填新 token 时回退已保存的 token）
  app.post(
    '/api/admin/mengka-config/test',
    requireAdminToken,
    requireAdminRole,
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const current = store.getMengkaConfig();
        const testConfig = {
          apiBase: mengkaService.normalizeMengkaApiBase(body.apiBase || current.apiBase),
          serviceToken: String(body.serviceToken || '').trim() || current.serviceToken,
        };
        if (!testConfig.serviceToken) {
          return res.status(400).json({
            ok: false,
            error: '请先填写 Mengka 服务令牌（Service Token）',
          });
        }

        const result = await mengkaService.testMengkaConnection(testConfig);
        res.json({ ok: true, data: result });
      } catch (error) {
        res.status(400).json({ ok: false, error: error.message });
      }
    },
  );

  // 添加/编辑账号弹窗检测 Mengka 入口是否可用（不泄露地址和令牌）
  app.get('/api/mengka/config', requireAdminToken, (req, res) => {
    try {
      const config = store.getMengkaConfig();
      const available = canUseMengka(config, req.currentUser);
      res.json({
        ok: true,
        data: {
          enabled: available,
          autoCacheLogin: config.autoCacheLogin !== false,
        },
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  // 列出 Mengka 实例中支持 QQ 经典农场取码的 QQ 账号（已排除官方机器人）
  app.get('/api/mengka/accounts', requireAdminToken, async (req, res) => {
    try {
      const config = store.getMengkaConfig();
      if (!canUseMengka(config, req.currentUser)) {
        return res.status(403).json({ ok: false, error: 'Mengka QQ 登录未启用或无权使用' });
      }
      const accounts = await mengkaService.listFarmEligibleAccounts(config);
      res.json({ ok: true, data: { accounts } });
    } catch (error) {
      res.status(502).json({ ok: false, error: error.message });
    }
  });

  // 为选中的 Mengka QQ 账号拉取 QQ 经典农场临时登录码
  app.post('/api/mengka/fetch-code', requireAdminToken, async (req, res) => {
    try {
      const config = store.getMengkaConfig();
      if (!canUseMengka(config, req.currentUser)) {
        return res.status(403).json({ ok: false, error: 'Mengka QQ 登录未启用或无权使用' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const selfId = mengkaService.normalizeMengkaSelfId(body.selfId ?? body.self_id);
      const protocolId = mengkaService.parseMengkaProtocolId(body.protocolId ?? body.protocol_id);
      if (!selfId) {
        return res.status(400).json({ ok: false, error: '请选择有效的 QQ 号' });
      }
      if (protocolId === null || mengkaService.OFFICIAL_BOT_PROTOCOL_IDS.has(protocolId)) {
        return res.status(400).json({ ok: false, error: '请选择有效的 QQ 协议实例（不支持官方机器人）' });
      }

      const tryCacheLogin = body.tryCacheLogin === undefined
        ? config.autoCacheLogin !== false
        : body.tryCacheLogin !== false;
      const result = await mengkaService.fetchClassicFarmCode(config, selfId, protocolId, {
        autoCacheLogin: tryCacheLogin,
      });

      res.json({ ok: true, data: result });
    } catch (error) {
      const status = error.httpStatus === 401 ? 502 : 400;
      res.status(status).json({ ok: false, error: error.message });
    }
  });
}

module.exports = {
  canUseMengka,
  serializeMengkaConfig,
  registerAdminMengkaRoutes,
};
