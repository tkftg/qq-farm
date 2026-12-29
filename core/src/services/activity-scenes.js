// 官方 ActivityManager.filterSceneGroups 先过滤组，再独立检查组内活动。
function filterActivityList(reply, scene = 1) {
    function visible(node) {
        const ids = (node?.head || node?.activity)?.game_scene_ids;
        if (!ids) return true;
        return ids.length === 0 ? scene === 1 : ids.includes(0) || ids.includes(scene);
    }
    if (Array.isArray(reply?.groups)) {
        reply.groups = reply.groups.filter(visible).map(group => ({
            ...group, children: (group.children || []).filter(visible),
        }));
    }
    return reply;
}

module.exports = { filterActivityList };
