const { bindService, integer, id, keyText, list, flag, itemInfo, rewards } = require('./panel-rpc');
const { getUserState } = require('../utils/network');
const bag = require('./warehouse');
const dog = require('./dog-skill-gifts');
const relics = require('./pet-travel-relics');
const avatarFrameCatalog = new Map(
  require('../gameConfig/AvatarFrame.json').map(entry => [Number(entry.id), entry]),
);

const mail = bindService('gamepb.emailpb.EmailService');
const items = bindService('gamepb.itempb.ItemService');
const dogs = bindService('gamepb.dogpb.DogService');
const collection = bindService('gamepb.collectionpb.CollectionService');
const skins = bindService('gamepb.skinpb.SkinService');
const frames = bindService('gamepb.avatarframepb.AvatarFrameService');

function mailbox(p) {
  return { box_type: integer(p.box, 1, 2), global_scene_id: Number(getUserState()?.globalSceneId) || 1 };
}

async function mailBatch(p, method) {
  const scope = mailbox(p);
  const emailIds = list(p.ids, keyText);
  // 未领附件不能因批量已读或删除丢失。用新列表复核，不能只依赖前端禁用。
  const { emails } = await mail('GetEmailList', scope);
  const current = new Map(emails.map(e => [e.id, e]));
  if (emailIds.some(k => !current.has(k) || (current.get(k).has_reward && !current.get(k).is_read))) {
    throw new Error('邮件已变化或还有未领取附件，请先刷新、领取');
  }
  const result = await mail(method, { ...scope, email_ids: emailIds });
  return { remaining: result.undeleted_email_ids || [] };
}

async function lock(p) {
  const uids = list(p.uids);
  const result = await items(flag(p.locked) ? 'LockItems' : 'UnlockItems', { uids });
  bag.invalidatePanelBagCache();
  return { failures: result.failures };
}

const category = relics.CATEGORY_BLUE_LAND;

async function collectionView(p) {
  const friend = p.gid ? id(p.gid) : '';
  const res = friend
    ? await collection('GetFriendCollections', { categories: [category], friend_gid: friend })
    : await collection('GetCollections', { categories: [category] });
  const detail = (res.friend_collections || res.details).find(x => x.category === category);
  const catalog = relics.buildRelicsView({ collectionsReply: { details: detail ? [detail] : [] } });
  const wishes = detail?.wished || [];
  const entries = new Map((detail?.collections || []).map(x => [String(x.collection_id), x]));
  const cards = catalog.series.flatMap(s => s.items.map(it => {
    const key = String(it.collectionId);
    const entry = entries.get(key);
    entries.delete(key);
    return { id: key, name: it.name, series: s.name, stars: entry?.star_level || 0, count: Number(entry?.own_count || 0),
      wished: wishes.some(w => w.collection_id === key), owned: !!entry };
  }));
  for (const [key, entry] of entries) {
    cards.push({ id: key, ...itemInfo(key), stars: entry.star_level, count: Number(entry.own_count),
      wished: wishes.some(w => w.collection_id === key), owned: true });
  }
  return { cards, likes: detail?.collection_like_count || 0, score: detail?.current_score || 0 };
}

// c28a6 环境效果类型 1，仅当前生效的套装支持自动、白天和夜晚。
async function activeEnvironment(equipped) {
  const effect = equipped.active_set_effects.find(e => e.is_active && Number(e.effect_type) === 1 && Number(e.set_id) > 0);
  if (!effect || !equipped.skins.length) return null;
  const { effect_type_params: params } = await skins('GetSkinEffectTypeParams');
  // protobufjs 的 int64 map 键可能为 8 字节 little-endian 字符串。
  const mode = Number((params['1'] || params[`\x01${'\0'.repeat(7)}`])?.param1_int || 1);
  return [1, 2, 3].includes(mode) ? { setId: String(effect.set_id), mode } : null;
}

async function dress() {
  const [owned, equipped] = await Promise.all([skins('SkinsOwned'), skins('SkinsEquipped')]);
  return {
    skins: owned.skins.map(x => ({ ...x, ...itemInfo(x.id), equipped: equipped.skins.some(y => y.id === x.id) })),
    parts: owned.parts.map(x => ({ ...x, ...itemInfo(x.id), equipped: equipped.skins.some(s => s.part_ids.includes(x.id)) })),
    effects: equipped.active_set_effects,
    environment: await activeEnvironment(equipped).catch(() => null),
  };
}

module.exports = {
  mailList: p => mail('GetEmailList', mailbox(p)),
  async mailRead(p) {
    const { email } = await mail('ReadEmail', { ...mailbox(p), email_id: keyText(p.id) });
    if (!email) throw new Error('邮件已失效');
    return { ...email, rewards: rewards(email.rewards) };
  },
  async mailClaim(p) {
    const result = await mail('BatchClaimEmail', { ...mailbox(p), email_ids: list(p.ids, keyText) });
    bag.invalidatePanelBagCache();
    return { items: rewards(result.items), remaining: result.unclaimed_email_ids };
  },
  mailMark: p => mailBatch(p, 'BatchReadEmail'),
  mailDelete: p => mailBatch(p, 'BatchDeleteEmail'),
  async inventory() {
    const entries = bag.getBagItems(await bag.getBagForPanel());
    return { items: entries.filter(i => Number(i.count) > 0 && Number(i.id) > 0).map(i => ({
      id: String(i.id), uid: String(i.uid || 0), count: Number(i.count), locked: !!i.is_locked, ...itemInfo(i.id),
    })) };
  },
  lock,
  async preview(p) {
    const data = await items('GetRandomPackInfo', { item_id: id(p.id) });
    return data.groups.map(group => group.items.map(it => ({ ...it, ...itemInfo(it.item_id) })));
  },
  async dogList() {
    const info = await dogs('GetDogInfo');
    return {
      ...info,
      foods: (info.foods || []).map(x => ({ ...x, ...itemInfo(x.id) })),
      dogs: (info.dogs || []).map(d => ({
        ...d,
        available_skins: (d.available_skins || []).map(s => ({ ...s, ...itemInfo(s.id) })),
      })),
    };
  },
  async dogSkin(p) {
    const skin = p.skin === '0' ? '0' : id(p.skin);
    const result = await dogs('EquipDogSkin', { id: skin, dog_id: id(p.dog), ...(skin === '0' ? { skin_type: 1 } : {}) });
    dog.invalidatePanelDogInfoCache();
    return result;
  },
  async dogViewed(p) {
    if (p.skin) await dogs('MarkDogSkinViewed', { id: id(p.skin) });
    else await dogs('ViewDog', { dog_id: id(p.dog) });
    dog.invalidatePanelDogInfoCache();
    return {};
  },
  collectionView,
  async wish(p) {
    const res = await collection(flag(p.cancel) ? 'CancelCollectionWish' : 'ToggleCollectionWish', {
      category, collection_id: id(p.id),
    });
    relics.invalidateRelicsCache();
    return res;
  },
  collectionDetails: p => p.gid
    ? collection('GetFriendCollectionDetail', { category, item_id: id(p.id), friend_gid: id(p.gid) })
    : collection('GetCollectionDetail', { category, item_id: id(p.id) }),
  likeCollection: p => collection('LikeCollection', { category, item_id: id(p.id), friend_gid: id(p.gid) }),
  dress,
  equipSkin: p => skins('Equip', { id: id(p.id), skin_type: id(p.type) }),
  equipSet: p => skins('EquipSkinSet', { skin_ids: list(p.ids) }),
  equipPart: p => skins('EquipSkinPart', { ids: [id(p.id)], operate: flag(p.remove) ? 2 : 1 }),
  async setEnvironment(p) {
    const mode = integer(p.mode, 1, 3);
    const active = await activeEnvironment(await skins('SkinsEquipped'));
    if (!active || active.setId !== id(p.setId)) throw new Error('生效套装已变化，请刷新');
    return skins('SetSkinSetEffect', { set_id: '0', effect_type: '1', enabled: true, type_id: '1',
      params: { param1_int: String(mode) } });
  },
  setEffect: p => skins('SetSkinSetEffect', { set_id: id(p.id), effect_type: id(p.effect), enabled: flag(p.enabled), type_id: 0 }),
  async friendDress(p) {
    const data = await skins('GetFriendSkinsOwned', { friend_id: id(p.gid) });
    return data.skins.filter(x => x.skin).map(x => ({ ...itemInfo(x.skin.id), id: x.skin.id, since: x.active_time }));
  },
  skinSeen: p => skins('MarkAsViewed', { ids: list(p.ids) }),
  async frameList() {
    // 官方 AvatarFrameManager 仅调用 AvatarFramesOwned({ type: 1 })，佩戴态取自登录/推送的 equip_avatar_frames
    const owned = await frames('AvatarFramesOwned', { type: 1 });
    const state = getUserState();
    const equippedList = (Array.isArray(state?.equipAvatarFrames) ? state.equipAvatarFrames : [])
      .filter(x => Number(x?.id) > 0 && Number(x?.id) !== 101 && (Number(x?.type || 1) === 1 && Number(x?.id) < 401000))
      .sort((a, b) => (Number(b?.priority) || 0) - (Number(a?.priority) || 0));
    const currentId = equippedList.length ? String(equippedList[0].id) : '';
    const previousId = currentId || '101';
    return (owned.avatar_frames || [])
      .filter(frame => Number(frame.id) > 0 && Number(frame.id) !== 101)
      .map((frame) => {
        const meta = avatarFrameCatalog.get(Number(frame.id));
        const base = itemInfo(frame.id);
        return {
          ...frame,
          ...base,
          name: meta?.name || base.name,
          previous: previousId,
          equipped: currentId !== '' && String(frame.id) === currentId,
        };
      });
  },
  async frameEquip(p) {
    let reply;
    if (flag(p.remove)) reply = await frames('Unequip', { id: id(p.id) });
    else if (p.previous) reply = await frames('UpdateEquip', { current_id: id(p.previous), new_id: id(p.id) });
    else reply = await frames('Equip', { id: id(p.id) });
    const state = getUserState();
    if (state && Array.isArray(reply?.equip_avatar_frames)) {
      state.equipAvatarFrames = reply.equip_avatar_frames;
    }
    return reply;
  },
  frameSeen: p => frames('MarkAsViewed', { ids: list(p.ids) }),
};
