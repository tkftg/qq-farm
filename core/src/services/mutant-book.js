/**
 * 变异图鉴服务（gamepb.mutantpb.MutantService）
 *
 * - 汇总官方 19 种变异效果（MutantEffect.json）并结合自家当前已种植地块实时标注已触发的变异
 * - 调用 ReadMutantBook 清理变异图鉴红点（与官方 MutantManager.reqReadMutant 一致，不调用未启用的 GetSystemOpenInfo）
 */

const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');
const { getAllMutantEffects } = require('../config/gameConfig');
const { getOwnPlantedLandsSnapshot } = require('./planted-exp-efficiency');
const { createModuleLogger } = require('./logger');

const MUTANT_SERVICE = 'gamepb.mutantpb.MutantService';
const logger = createModuleLogger('mutant-book');

function countActiveMutationsOnFarm() {
    const counts = new Map();
    const lands = typeof getOwnPlantedLandsSnapshot === 'function' ? getOwnPlantedLandsSnapshot() : [];
    for (const land of Array.isArray(lands) ? lands : []) {
        if (!land || !land.unlocked || !land.plant) continue;
        if (toNum(land.master_land_id) > 0 && toNum(land.master_land_id) !== toNum(land.id)) continue;
        for (const mid of Array.isArray(land.plant.mutant_config_ids) ? land.plant.mutant_config_ids : []) {
            const id = toNum(mid);
            if (id > 0) counts.set(id, (counts.get(id) || 0) + 1);
        }
    }
    return counts;
}

async function getMutantBookOverview() {
    if (!isConnected()) throw new Error('账号未连接，无法查询变异图鉴');

    const activeMap = countActiveMutationsOnFarm();
    const allEffects = getAllMutantEffects()
        .filter(e => !e?.hide_ui)
        .map((e) => {
            const id = toNum(e.id);
            return {
                id,
                name: String(e.name || e.effect_name || `变异#${id}`),
                tag: String(e.tag || '无'),
                icon: String(e.icon || ''),
                actions: String(e.actions || ''),
                description: String(e.description || e.tips || ''),
                tips: String(e.tips || ''),
                fruitName: e.fruit_name ? String(e.fruit_name) : '',
                activityId: toNum(e.activity_id),
                activeLandCount: activeMap.get(id) || 0,
            };
        })
        .sort((a, b) => b.activeLandCount - a.activeLandCount || a.id - b.id);

    return {
        openTips: '',
        openRewards: [],
        totalCount: allEffects.length,
        activeTypeCount: allEffects.filter(e => e.activeLandCount > 0).length,
        effects: allEffects,
        updatedAt: Date.now(),
    };
}

async function markMutantBookRead(bookType = 0) {
    if (!isConnected()) throw new Error('账号未连接');
    const payload = toNum(bookType) > 0 ? { book_type: toNum(bookType) } : {};
    const req = types.MutantReadMutantBookRequest.encode(
        types.MutantReadMutantBookRequest.create(payload),
    ).finish();
    const { body } = await sendMsgAsync(MUTANT_SERVICE, 'ReadMutantBook', req);
    const reply = types.MutantReadMutantBookReply.decode(body);
    logger.info('已清理变异图鉴红点', { bookType: toNum(bookType) || 0, code: toNum(reply?.code) });
    return {
        ok: true,
        code: toNum(reply?.code),
        message: '已标记变异图鉴为已读（红点已清理）',
    };
}

module.exports = {
    getMutantBookOverview,
    markMutantBookRead,
};
