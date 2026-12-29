const { bindService, integer, rewards } = require('./panel-rpc');

const illustrated = bindService('gamepb.illustratedpb.IllustratedService');
const travel = bindService('gamepb.travelpb.TravelService');
const interact = bindService('gamepb.interactpb.InteractService');

// PC QQ TravelConfigHelper.LEVEL_BONUS_INFO，万分比，零值不展示。
const bonuses = [
  ['duration_reduce', '游历时长', -1],
  ['fatigue_reduce', '疲劳时间', -1],
  ['base_exp_bonus', '游历基础经验', 1],
  ['letter_prob_bonus', '宠物来信概率', 1],
  ['hidden_rate_bonus', '进入隐藏地点概率', 1],
  ['food_cost_reduce', '食物金币价格', -1],
];

module.exports = {
  async travelLevelBonus() {
    const { bonus } = await travel('GetTravelLevelBonus');
    return bonuses.filter(([field]) => Number(bonus?.[field]) > 0)
      .map(([field, title, sign]) => ({ title, percent: sign * Number(bonus[field]) / 100 }));
  },
  async illustratedLevels(p) {
    const result = await illustrated('GetIllustratedLevelListV2', { type: integer(p.type, 1, 2) });
    return result.levels.map(row => ({
      level: row.level, required: row.point_condition, claimed: row.claimed, claimable: row.can_claim,
      rewards: rewards(row.rewards),
      effects: row.buff_effects.map(b => ({ effectType: Number(b.attr_id), value: Number(b.attr_value) })),
    }));
  },
  async illustratedRead(p) {
    const fruit = integer(p.fruitId);
    const reply = await illustrated('ClearNewUnlockedFruitsV2', { fruit_ids: [fruit] });
    if (!reply.cleared_fruit_ids.includes(fruit)) throw new Error('未确认已读，请刷新图鉴');
    return { fruit };
  },
  async visitorInfo(p) {
    const scope = { global_scene_id: integer(p.scene, 1, 3) };
    if (scope.global_scene_id !== 1 && !require('./scene-state').canPlay(require('../utils/network').getUserState?.(), scope.global_scene_id)) {
      throw new Error('该场景未解锁或已关闭');
    }
    const info = await interact('GetInteractInfo', scope);
    const details = info.need_popup ? await interact('GetInteractSummary', scope).catch(() => null) : null;
    return { unread: info.has_unread, lastRead: info.last_read_time, summary: details?.summary || null };
  },
  async previewCloseDead(p) {
    return require('./close-friend').previewDeadLands(integer(p.gid, 1, Number.MAX_SAFE_INTEGER));
  },
  async clearCloseDead(p) {
    return require('./close-friend').clearDeadLands(integer(p.gid, 1, Number.MAX_SAFE_INTEGER), p.ticket);
  },
};
