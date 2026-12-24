/**
 * 变异图鉴服务（gamepb.mutantpb.MutantService）
 *
 * - 调用 GetSystemOpenInfo 查询系统开放文案与奖励
 * - 汇总官方 19 种变异效果（MutantEffect.json）并结合自家当前已种植地块实时标注已触发的变异
 * - 调用 ReadMutantBook 清理变异图鉴红点
 */

const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');
const { getAllMutantEffects, getItemById, getItemImageById } = require('../config/gameConfig');
const { getOwnPlantedLandsSnapshot } = require('./planted-exp-efficiency');
const { createModuleLogger } = require('./logger');

const MUTANT_SERVICE = 'gamepb.mutantpb.MutantService';
const logger = createModuleLogger('mutant-book');

function normalizeReward(raw) {
    const id = toNum(raw?.id);
    const count = toNum(raw?.count);
    const meta = getItemById(id);
    return {
        id,
        count,
        name: meta?.name || `物品#${id}`,
        image: getItemImageById(id) || '',
    };
}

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
    let openTips = '';
    let openRewards = [];
    try {
        const req = types.MutantGetSystemOpenInfoRequest.encode(
            types.MutantGetSystemOpenInfoRequest.create({}),
        ).finish();
        const { body } = await sendMsgAsync(MUTANT_SERVICE, 'GetSystemOpenInfo', req);
        const reply = types.MutantGetSystemOpenInfoReply.decode(body);
        openTips = String(reply?.tips || '');
        openRewards = (Array.isArray(reply?.reward) ? reply.reward : []).map(normalizeReward);
    } catch {
        // 部分账号可能已过引导阶段不返回开屏文案，保留静态图鉴浏览
    }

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
        openTips,
        openRewards,
        totalCount: allEffects.length,
        activeTypeCount: allEffects.filter(e => e.activeLandCount > 0).length,
        effects: allEffects,
        updatedAt: Date.now(),
    };
}

async function markMutantBookRead(bookType = 0) {
    if (!isConnected()) throw new Error('账号未连接');
    const req = types.MutantReadMutantBookRequest.encode(
        types.MutantReadMutantBookRequest.create({ book_type: toNum(bookType) || 0 }),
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
