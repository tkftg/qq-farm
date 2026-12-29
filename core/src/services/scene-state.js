// PC QQ GlobalSceneStatus：状态图优先于兼容用的 unlocked_scenes。
const PLAYABLE = [1, 2];
const TOGGLEABLE = [1, 2, 3];

function canPlay(state, scene) {
    const status = Number(state?.sceneStatuses?.[scene]);
    if (status) return PLAYABLE.includes(status);
    const ids = state?.unlockedSceneIds;
    // 老服没有状态表，无法确认时保留原有按需读取策略。
    return !ids?.length || ids.includes(scene);
}

function applySceneInfo(state, info) {
    state.sceneStatuses = { ...info.scene_statuses };
    state.unlockedSceneIds = (info.unlocked_scenes || []).map(Number);
    state.defaultSceneId = Number(info.default_global_scene_id) || 1;
    if ([1, 2, 3].includes(Number(info.active_global_scene_id))) {
        state.globalSceneId = Number(info.active_global_scene_id);
    }
    if (canPlay(state, 2)) state.ranchSceneBlockedAt = 0;
}

function sceneSnapshot(reply, scene) {
    const data = [null, reply.farm_scene_ext_data, reply.big_farm_scene_ext_data, reply.restaurant_scene_ext_data][scene];
    if (Number(reply.global_scene_id) !== scene || !data?.length) throw new Error('游戏场景登录回包不完整');
    return data;
}

function updateRestaurantLevel(state, basic) {
    for (const [key, field] of [['restaurantLevel', 'restaurant_level'], ['restaurantExp', 'restaurant_exp'], ['maxRestaurantLevel', 'max_restaurant_level']]) {
        if (Object.hasOwn(basic, field)) state[key] = Number(basic[field]);
    }
}

module.exports = { PLAYABLE, TOGGLEABLE, applySceneInfo, canPlay, sceneSnapshot, updateRestaurantLevel };
