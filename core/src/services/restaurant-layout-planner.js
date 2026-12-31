/**
 * 餐厅官方模板重排与按预算自动升档规划引擎（纯函数，无网络副作用）
 *
 * 严格遵循官方配表（RestaurantBuildRules.json）：
 *   - 4 套官方布局模板（1=单桌布局, 2=对桌布局, 3=双桌布局, 4=大桌布局）
 *   - 区域边界与允许家具/朝向（厨房 101 / 大厅 102 / 出餐区 103 / 东北墙 105 / 西北墙 106 / 学艺区 107）
 *   - 重叠规则（桌椅与灶台可叠地毯，墙纸可叠门/墙饰/招牌）
 *   - 仅采购美食金币（ID 1034）商品，严禁自动花费钻石，并严格遵循用户配置的金币上限与保留余额
 */

const { toNum } = require('../utils/utils');
const { getFurnitureName, getZoneName, resolveFurnitureVisualMeta } = require('./restaurant-analyzer');
const BUILD_RULES = require('../gameConfig/RestaurantBuildRules.json');

const RESTAURANT_COIN_ID = 1034;

const FIXED_TYPE_IDS = new Set([3, 4, 5, 6, 7, 11]); // 出餐台、地板、墙纸、门、学艺台、招牌

function listOfficialTemplates() {
    return (Array.isArray(BUILD_RULES.schemes) ? BUILD_RULES.schemes : []).map(s => ({
        id: Number(s.id),
        name: String(s.name || `模板 #${s.id}`),
        slotCount: Array.isArray(s.slots) ? s.slots.length : 0,
    }));
}

function getOfficialTemplate(templateId) {
    const id = Number(templateId) || 2;
    const schemes = Array.isArray(BUILD_RULES.schemes) ? BUILD_RULES.schemes : [];
    return schemes.find(s => Number(s.id) === id) || schemes[0] || { id: 1, name: '单桌布局', slots: [] };
}

function getFurnitureRule(itemId) {
    const id = toNum(itemId);
    const meta = (BUILD_RULES.furnitures && BUILD_RULES.furnitures[String(id)]) || null;
    if (meta) return meta;
    // 按 4 位前缀回退推导家具大类
    const prefix = Math.floor(id / 10000);
    const prefixTypeMap = {
        1801: 1, 1802: 2, 1803: 3, 1804: 4, 1805: 5,
        1806: 6, 1807: 7, 1808: 8, 1809: 9, 1810: 10, 1811: 11,
    };
    const typeId = prefixTypeMap[prefix] || 9;
    return {
        id,
        typeId,
        typeName: '',
        score: 0,
        width: typeId === 1 ? 1 : (typeId === 6 || typeId === 11 ? 2 : 1),
        height: typeId === 1 ? 2 : 1,
        canDrag: !FIXED_TYPE_IDS.has(typeId),
        placeLayer: typeId === 8 ? 5 : (typeId === 10 || typeId === 6 || typeId === 11 ? 3 : 1),
        directionMask: 15,
    };
}

function getSkinRule(skinId) {
    const id = toNum(skinId);
    return (BUILD_RULES.skins && BUILD_RULES.skins[String(id)]) || null;
}

function getShopGoodRule(goodsId) {
    const id = toNum(goodsId);
    return (BUILD_RULES.shopGoods && BUILD_RULES.shopGoods[String(id)]) || null;
}

function getRotatedSpan(width, height, direction) {
    const w = Math.max(1, Number(width) || 1);
    const h = Math.max(1, Number(height) || 1);
    if (direction === 2 || direction === 4) return [h, w];
    return [w, h];
}

function getRoomBounds(expansion = {}, baselinePlaced = []) {
    const base = BUILD_RULES.restaurantBase || { x: 3, y: 3, cols: 12, rows: 12 };
    const startX = Number(base.x) || 3;
    const startY = Number(base.y) || 3;
    const baseCols = Number(base.cols) || 12;
    const baseRows = Number(base.rows) || 12;
    const baseMaxX = startX + baseCols - 1; // 14
    const baseMaxY = startY + baseRows - 1; // 14

    // 官方 Expansion.x / y 是室内区域最大网格坐标（未扩建为 14/14，扩建 +1 后为 15/15），
    // 而非扩建增量；若单测传入小值增量（0..10）则按增量兼容。
    const rawX = toNum(expansion && expansion.x);
    const rawY = toNum(expansion && expansion.y);
    let cols = rawX >= baseMaxX
        ? (rawX - startX + 1)
        : (baseCols + Math.max(0, Math.min(10, rawX)));
    let rows = rawY >= baseMaxY
        ? (rawY - startY + 1)
        : (baseRows + Math.max(0, Math.min(10, rawY)));

    // 若当前布局已含官方墙纸（18050001），以真实墙体最大坐标做二次校准，杜绝越界
    if (Array.isArray(baselinePlaced) && baselinePlaced.length > 0) {
        let wallMaxX = 0;
        let wallMaxY = 0;
        for (const item of baselinePlaced) {
            if (item.itemId !== 18050001 && item.rule?.typeId !== 5) continue;
            if (item.zoneId === 105 && item.positionX > wallMaxX) wallMaxX = item.positionX;
            if (item.zoneId === 106 && item.positionY > wallMaxY) wallMaxY = item.positionY;
        }
        if (wallMaxX >= baseMaxX) cols = wallMaxX - startX + 1;
        if (wallMaxY >= baseMaxY) rows = wallMaxY - startY + 1;
    }

    return {
        x: startX,
        y: startY,
        cols: Math.max(baseCols, Math.min(baseCols + 10, cols)),
        rows: Math.max(baseRows, Math.min(baseRows + 10, rows)),
    };
}

function getZoneIdAtCell(gx, gy, room) {
    const maxX = room.x + room.cols - 1;
    const maxY = room.y + room.rows - 1;
    if (gy === room.y - 1 && gx >= room.x && gx <= maxX) return 105; // 东北墙
    if (gx === room.x - 1 && gy >= room.y && gy <= maxY) return 106; // 西北墙
    if (gx < room.x || gx > maxX || gy < room.y || gy > maxY) return 0;
    if (gx <= room.x + 2 && gy <= room.y + 1) return 107; // 学艺区
    if (gx <= room.x + 2 && gy >= room.y + 2) return 101; // 厨房
    if (gx === room.x + 3) return 103; // 出餐区
    return 102; // 大厅
}

function isTypeAllowedInZone(typeId, zoneId, direction) {
    const zoneRule = BUILD_RULES.zones && BUILD_RULES.zones[String(zoneId)];
    if (!zoneRule) return false;
    if (!Array.isArray(zoneRule.allowedTypeIds) || !zoneRule.allowedTypeIds.includes(typeId)) return false;
    const dirBit = 1 << ((Number(direction) || 1) - 1);
    if ((zoneRule.allowedDirectionMask & dirBit) === 0) return false;
    return true;
}

class OccupancyBoard {
    constructor(room) {
        this.room = room;
        this.floorCells = new Set();
        this.rugCells = new Set();
        this.wallCells = new Set();
        this.blockedFloorCells = new Set();
    }

    cellKey(x, y) {
        return `${x},${y}`;
    }

    reserveDoorClearance(doorX, doorY, spanX) {
        // 保持门正前方入口通道畅通，避免堵门导致寻路校验失败
        for (let dx = 0; dx < spanX; dx += 1) {
            this.blockedFloorCells.add(this.cellKey(doorX + dx, doorY + 1));
            this.blockedFloorCells.add(this.cellKey(doorX + dx, doorY + 2));
            this.blockedFloorCells.add(this.cellKey(doorX + dx, doorY + 3));
        }
        // 保持门前与出餐通道 (x = room.x + 4) 的横向联通通道畅通
        const aisleX = this.room.x + 4;
        const fromX = Math.min(aisleX, doorX);
        const toX = Math.max(aisleX, doorX + spanX - 1);
        for (let x = fromX; x <= toX; x += 1) {
            this.blockedFloorCells.add(this.cellKey(x, doorY + 2));
        }
    }

    reserveServiceAisles() {
        const maxY = this.room.y + this.room.rows - 1;
        // 厨房厨师操作通道 (x = 4, y >= 5)：确保每台灶台 (x=5) 左侧交互位畅通
        const kitchenAisleX = this.room.x + 1;
        for (let y = this.room.y + 2; y <= maxY; y += 1) {
            this.blockedFloorCells.add(this.cellKey(kitchenAisleX, y));
        }
        // 大厅出餐服务员主通道 (x = 7, y >= 3)：确保所有出餐台 (x=6) 右侧畅通
        const hallAisleX = this.room.x + 4;
        for (let y = this.room.y; y <= maxY; y += 1) {
            this.blockedFloorCells.add(this.cellKey(hallAisleX, y));
        }
    }

    getLayerSet(typeId) {
        if (typeId === 8) return this.rugCells;
        if (typeId === 6 || typeId === 10 || typeId === 11) return this.wallCells;
        return this.floorCells;
    }

    canPlace(rule, x, y, direction, { respectDoorClearance = true } = {}) {
        const dirBit = 1 << ((Number(direction) || 1) - 1);
        if (rule.directionMask && (rule.directionMask & dirBit) === 0) return false;

        const [spanX, spanY] = getRotatedSpan(rule.width, rule.height, direction);
        const layerSet = this.getLayerSet(rule.typeId);
        let anchorZoneId = 0;

        for (let dx = 0; dx < spanX; dx += 1) {
            for (let dy = 0; dy < spanY; dy += 1) {
                const cx = x + dx;
                const cy = y + dy;
                const zoneId = getZoneIdAtCell(cx, cy, this.room);
                if (!zoneId) return false;
                if (!isTypeAllowedInZone(rule.typeId, zoneId, direction)) return false;
                if (dx === 0 && dy === 0) anchorZoneId = zoneId;
                else if (zoneId !== anchorZoneId && rule.typeId !== 8) return false;

                const key = this.cellKey(cx, cy);
                if (layerSet.has(key)) return false;
                // 桌椅/灶台按官方模板位摆放，摆件则严禁堵住门前及厨师/服务员通道
                if (respectDoorClearance && layerSet === this.floorCells && this.blockedFloorCells.has(key)) {
                    if (rule.typeId === 9 || rule.typeId === 1 || rule.typeId === 2) return false;
                }
            }
        }
        return anchorZoneId > 0 ? anchorZoneId : false;
    }

    markOccupied(rule, x, y, direction) {
        const [spanX, spanY] = getRotatedSpan(rule.width, rule.height, direction);
        const layerSet = this.getLayerSet(rule.typeId);
        for (let dx = 0; dx < spanX; dx += 1) {
            for (let dy = 0; dy < spanY; dy += 1) {
                layerSet.add(this.cellKey(x + dx, y + dy));
            }
        }
        if (rule.typeId === 6) {
            this.reserveDoorClearance(x, y, spanX);
        }
    }
}

function buildFallbackCandidatesForType(typeId, room) {
    const candidates = [];
    const maxX = room.x + room.cols - 1;
    const maxY = room.y + room.rows - 1;

    if (typeId === 1) {
        // 大厅桌椅兜底位（优先跳过 x=7 出餐过道）
        for (let x = room.x + 5; x <= maxX; x += 2) {
            for (let y = room.y + 2; y <= maxY; y += 2) {
                candidates.push({ x, y, direction: 2 });
                candidates.push({ x, y, direction: 1 });
            }
        }
        for (let x = room.x + 4; x <= maxX; x += 1) {
            for (let y = room.y; y <= maxY; y += 1) {
                candidates.push({ x, y, direction: 1 });
                candidates.push({ x, y, direction: 2 });
            }
        }
    } else if (typeId === 2) {
        // 厨房灶台兜底位（优先沿 x=5 靠近出餐台，其次 x=3 靠墙）
        for (let y = room.y + 2; y <= maxY; y += 1) {
            candidates.push({ x: room.x + 2, y, direction: 1 });
        }
        for (let y = room.y + 2; y <= maxY; y += 1) {
            candidates.push({ x: room.x, y, direction: 1 });
            candidates.push({ x: room.x + 1, y, direction: 1 });
        }
    } else if (typeId === 10) {
        // 东北墙 (y=2, dir=1) + 西北墙 (x=2, dir=2)
        for (let x = room.x; x <= maxX; x += 1) {
            candidates.push({ x, y: room.y - 1, direction: 1 });
        }
        for (let y = room.y; y <= maxY; y += 1) {
            candidates.push({ x: room.x - 1, y, direction: 2 });
        }
    } else if (typeId === 8) {
        // 地毯：先铺大厅，再铺厨房和学艺区（允许与桌椅/灶台重叠）
        for (let y = room.y; y <= maxY; y += 1) {
            for (let x = room.x + 4; x <= maxX; x += 1) {
                candidates.push({ x, y, direction: 1 });
                candidates.push({ x, y, direction: 4 });
            }
        }
        for (let y = room.y + 2; y <= maxY; y += 1) {
            for (let x = room.x; x <= room.x + 2; x += 1) {
                candidates.push({ x, y, direction: 1 });
                candidates.push({ x, y, direction: 4 });
            }
        }
        for (let y = room.y; y <= room.y + 1; y += 1) {
            for (let x = room.x; x <= room.x + 2; x += 1) {
                candidates.push({ x, y, direction: 1 });
                candidates.push({ x, y, direction: 4 });
            }
        }
    } else if (typeId === 9) {
        // 摆件：仅沿墙边、外围边缘与厨房靠背墙 (x=3) 整齐摆放，绝不塞满大厅中间过道
        // 1) 大厅东北内墙边 (y=3, x=8..maxX) 与西南外底边 (y=maxY, x=8..maxX)
        for (let x = room.x + 5; x <= maxX; x += 1) {
            candidates.push({ x, y: room.y, direction: 1 });
            candidates.push({ x, y: maxY, direction: 1 });
        }
        // 2) 大厅东南外侧边 (x=maxX, y=3..maxY)
        for (let y = room.y; y <= maxY; y += 1) {
            candidates.push({ x: maxX, y, direction: 4 });
            candidates.push({ x: maxX, y, direction: 1 });
        }
        // 3) 厨房西北靠墙边 (x=3, y=5..maxY)
        for (let y = room.y + 2; y <= maxY; y += 1) {
            candidates.push({ x: room.x, y, direction: 4 });
            candidates.push({ x: room.x, y, direction: 1 });
        }
        // 4) 大厅次外圈靠边空位 (y=4 避开门前过道，x=maxX-1 仅在不占桌椅时)
        for (let x = room.x + 5; x <= maxX - 1; x += 1) {
            candidates.push({ x, y: room.y + 1, direction: 1 });
        }
    }

    return candidates;
}

function findPlacementSlot(board, rule, templateSlotsByType, fallbackCache) {
    const primary = templateSlotsByType.get(rule.typeId) || [];
    for (const slot of primary) {
        const zoneId = board.canPlace(rule, slot.x, slot.y, slot.direction);
        if (zoneId) return { zoneId, x: slot.x, y: slot.y, direction: slot.direction, fromTemplate: true };
    }
    if (!fallbackCache.has(rule.typeId)) {
        fallbackCache.set(rule.typeId, buildFallbackCandidatesForType(rule.typeId, board.room));
    }
    for (const slot of fallbackCache.get(rule.typeId)) {
        const zoneId = board.canPlace(rule, slot.x, slot.y, slot.direction);
        if (zoneId) return { zoneId, x: slot.x, y: slot.y, direction: slot.direction, fromTemplate: false };
    }
    return null;
}

function normalizeRawFurniture(f, placed) {
    const itemId = toNum(f && (f.item_id ?? f.itemId));
    const instanceId = toNum(f && (f.instance_id ?? f.instanceId));
    const level = Math.max(1, toNum(f && f.level) || 1);
    const placement = (f && f.placement) || {};
    const zoneId = toNum(placement.zone_id ?? f.zoneId);
    const positionX = toNum(placement.position_x ?? f.positionX);
    const positionY = toNum(placement.position_y ?? f.positionY);
    const direction = toNum(placement.direction ?? f.direction) || 1;
    const rawSkinId = toNum((f && f.skin && f.skin.skin_id) ?? f.skinId);
    const rule = getFurnitureRule(itemId);
    return {
        instanceId,
        itemId,
        level,
        placed,
        zoneId,
        positionX,
        positionY,
        direction,
        rawSkinId,
        rule,
        score: Number(rule.score) || 0,
    };
}

function toPreviewFurnitureView(entry, isVirtualPurchase = false) {
    const visual = resolveFurnitureVisualMeta(entry.itemId, entry.level || 1, entry.rawSkinId || 0);
    return {
        instanceId: entry.instanceId,
        itemId: entry.itemId,
        name: getFurnitureName(entry.itemId),
        level: entry.level || 1,
        placed: true,
        zoneId: entry.zoneId,
        zoneName: getZoneName(entry.zoneId),
        positionX: entry.positionX,
        positionY: entry.positionY,
        direction: entry.direction || 1,
        skinId: visual.skinId,
        furnitureType: visual.furnitureType || entry.rule.typeName,
        placeLayer: visual.placeLayer || entry.rule.placeLayer,
        width: visual.width || entry.rule.width,
        height: visual.height || entry.rule.height,
        isPlannedPurchase: isVirtualPurchase,
        buffs: [],
    };
}

/**
 * 对齐官方 diffLayoutChange(nextPlacedList, baselineMap) 构造 LayoutChange。
 */
function buildLayoutChange(baselineList, nextPlacedList) {
    const baselineById = new Map();
    for (const item of baselineList) {
        if (item.instanceId > 0) baselineById.set(item.instanceId, item);
    }

    const added = [];
    const updated = [];
    const keptIds = new Set();

    const toProtoPlaced = (item) => {
        const obj = {
            instance_id: item.instanceId,
            item_id: item.itemId,
            placement: {
                zone_id: item.zoneId,
                position_x: item.positionX,
                position_y: item.positionY,
                direction: item.direction || 1,
            },
        };
        if (item.rawSkinId > 0) {
            obj.skin = { skin_id: item.rawSkinId };
        }
        return obj;
    };

    for (const next of nextPlacedList) {
        if (next.instanceId <= 0) continue;
        keptIds.add(next.instanceId);
        const prev = baselineById.get(next.instanceId);
        if (!prev) {
            added.push(toProtoPlaced(next));
            continue;
        }
        const changed = prev.itemId !== next.itemId
            || prev.zoneId !== next.zoneId
            || prev.positionX !== next.positionX
            || prev.positionY !== next.positionY
            || (prev.direction || 1) !== (next.direction || 1)
            || (prev.rawSkinId || 0) !== (next.rawSkinId || 0);
        if (changed) {
            updated.push(toProtoPlaced(next));
        }
    }

    const removed_instance_ids = [];
    for (const prev of baselineList) {
        if (prev.instanceId > 0 && !keptIds.has(prev.instanceId)) {
            removed_instance_ids.push(prev.instanceId);
        }
    }

    return {
        added,
        updated,
        removed_instance_ids,
        covers: [],
    };
}

function resolveTargetDecorScore(score, rewardsReply, options = {}) {
    const currentScore = toNum(score && score.total_score);
    const currentLevel = toNum(score && score.decor_level);
    const explicitScore = toNum(options.targetScore);
    if (explicitScore > 0) {
        return {
            currentScore,
            currentLevel,
            targetDecorLevel: toNum(options.targetDecorLevel) || currentLevel + 1,
            targetScore: explicitScore,
        };
    }

    const levels = Array.isArray(rewardsReply && rewardsReply.levels)
        ? rewardsReply.levels
            .map(lv => ({ level: toNum(lv.level), requiredScore: toNum(lv.required_score) }))
            .filter(lv => lv.level > 0 && lv.requiredScore > 0)
            .sort((a, b) => a.level - b.level)
        : [];

    const requestedLevel = toNum(options.targetDecorLevel);
    if (requestedLevel > 0) {
        const hit = levels.find(lv => lv.level === requestedLevel);
        if (hit) {
            return { currentScore, currentLevel, targetDecorLevel: hit.level, targetScore: hit.requiredScore };
        }
    }

    const nextFromScore = toNum(score && score.next_decor_level_score);
    if (nextFromScore > currentScore) {
        return { currentScore, currentLevel, targetDecorLevel: currentLevel + 1, targetScore: nextFromScore };
    }

    const nextReward = levels.find(lv => lv.level > currentLevel && lv.requiredScore > currentScore)
        || levels.find(lv => lv.requiredScore > currentScore);
    if (nextReward) {
        return { currentScore, currentLevel, targetDecorLevel: nextReward.level, targetScore: nextReward.requiredScore };
    }

    return {
        currentScore,
        currentLevel,
        targetDecorLevel: currentLevel,
        targetScore: Math.max(currentScore, nextFromScore),
    };
}

/**
 * 规划官方模板重排 + 按配置上限自动升档方案。
 */
function planRestaurantDecorUpgrade({
    restaurant,
    inventoryReply = null,
    rewardsReply = null,
    availableCoin = 0,
    options = {},
}) {
    const score = (restaurant && restaurant.score) || {};
    const layout = (restaurant && restaurant.layout) || {};
    const expansion = (restaurant && restaurant.expansion) || {};
    const template = getOfficialTemplate(options.templateId || 2);

    const maxCoinSpend = Math.max(0, toNum(options.maxCoinSpend));
    const reserveCoin = Math.max(0, toNum(options.reserveCoin));
    const buySkins = options.buySkins !== false;
    const buyFurnitures = options.buyFurnitures !== false;

    const targetInfo = resolveTargetDecorScore(score, rewardsReply, options);
    const baselinePlaced = (Array.isArray(layout.furnitures) ? layout.furnitures : [])
        .map(f => normalizeRawFurniture(f, true))
        .filter(f => f.instanceId > 0 || f.itemId > 0);
    const room = getRoomBounds(expansion, baselinePlaced);
    const inventoryList = (Array.isArray(inventoryReply && inventoryReply.furnitures) ? inventoryReply.furnitures : [])
        .map(f => normalizeRawFurniture(f, false))
        .filter(f => f.instanceId > 0);

    // 1. 建立官方模板槽位索引与占用网格（预留厨师/出餐主通道，防止摆件堵路）
    const board = new OccupancyBoard(room);
    board.reserveServiceAisles();
    const templateSlotsByType = new Map();
    for (const slot of Array.isArray(template.slots) ? template.slots : []) {
        if (!templateSlotsByType.has(slot.typeId)) templateSlotsByType.set(slot.typeId, []);
        templateSlotsByType.get(slot.typeId).push(slot);
    }
    const fallbackCache = new Map();

    const nextPlacedOwned = [];
    const unplacedOwned = [];

    // 2. 固定基础设施原位保留（出餐台/地板/墙纸/门/学艺台/招牌）
    const movableOwned = [];
    for (const item of baselinePlaced) {
        if (!item.rule.canDrag || FIXED_TYPE_IDS.has(item.rule.typeId)) {
            nextPlacedOwned.push({ ...item });
            if (item.rule.typeId !== 4 && item.rule.typeId !== 5) {
                board.markOccupied(item.rule, item.positionX, item.positionY, item.direction || 1);
            }
        } else {
            movableOwned.push(item);
        }
    }

    // 合并库存中的可摆放家具一起参与官方模板整齐排布
    for (const item of inventoryList) {
        if (item.rule.canDrag && !FIXED_TYPE_IDS.has(item.rule.typeId)) {
            movableOwned.push(item);
        }
    }

    // 按放置优先级排序：先核心桌椅(1)和灶台(2)，再墙饰(10)，再摆件(9)，最后地毯(8)；
    // 同类家具优先按「单格装扮分密度」与总分从高到低排，避免 1 分小摆件挤占高分家具位置
    const TYPE_ORDER = { 1: 1, 2: 2, 10: 3, 9: 4, 8: 5 };
    const scoreDensity = (item) => {
        const cells = Math.max(1, (item.rule.width || 1) * (item.rule.height || 1));
        return (item.score || 0) / cells;
    };
    movableOwned.sort((a, b) => {
        const oa = TYPE_ORDER[a.rule.typeId] || 9;
        const ob = TYPE_ORDER[b.rule.typeId] || 9;
        if (oa !== ob) return oa - ob;
        if (b.level !== a.level) return b.level - a.level;
        const da = scoreDensity(a);
        const db = scoreDensity(b);
        if (Math.abs(db - da) > 1e-6) return db - da;
        if (b.score !== a.score) return b.score - a.score;
        if (a.placed !== b.placed) return a.placed ? -1 : 1;
        return a.instanceId - b.instanceId;
    });

    let addedFromInventoryCount = 0;
    let inventoryScoreGain = 0;
    let removedScoreLoss = 0;

    for (const item of movableOwned) {
        const slot = findPlacementSlot(board, item.rule, templateSlotsByType, fallbackCache);
        if (slot) {
            board.markOccupied(item.rule, slot.x, slot.y, slot.direction);
            nextPlacedOwned.push({
                ...item,
                zoneId: slot.zoneId,
                positionX: slot.x,
                positionY: slot.y,
                direction: slot.direction,
            });
            if (!item.placed) {
                addedFromInventoryCount += 1;
                inventoryScoreGain += item.score;
            }
        } else if (item.placed) {
            // 如果房间实在摆不下原已摆的家具，先尝试保留原位（仅当不冲突），否则才收回
            const keepZone = board.canPlace(item.rule, item.positionX, item.positionY, item.direction || 1, { respectDoorClearance: false });
            if (keepZone) {
                board.markOccupied(item.rule, item.positionX, item.positionY, item.direction || 1);
                nextPlacedOwned.push({ ...item, zoneId: keepZone });
            } else {
                unplacedOwned.push(item);
                removedScoreLoss += item.score;
            }
        } else {
            unplacedOwned.push(item);
        }
    }

    // 3. 测算放完所有已有家具后的分差，并在金币上限内按性价比挑选待购商品
    const scoreAfterOwned = Math.max(0, targetInfo.currentScore + inventoryScoreGain - removedScoreLoss);
    let remainingGap = Math.max(0, targetInfo.targetScore - scoreAfterOwned);

    const safeBalance = Math.max(0, toNum(availableCoin));
    const spendableByReserve = Math.max(0, safeBalance - reserveCoin);
    const usableCoin = maxCoinSpend > 0 ? Math.min(spendableByReserve, maxCoinSpend) : spendableByReserve;
    let remainingBudget = usableCoin;

    const purchaseCandidates = [];
    const limitByType = (inventoryReply && inventoryReply.limit_by_furniture_type) || {};
    const ownedByType = (inventoryReply && inventoryReply.owned_by_furniture_type) || {};
    const remainingQuotaByType = new Map();
    for (const [k, lim] of Object.entries(limitByType)) {
        const typeKey = String(k);
        const owned = toNum(ownedByType[typeKey]);
        remainingQuotaByType.set(typeKey, Math.max(0, toNum(lim) - owned));
    }

    const placedFurnitureIds = new Set(nextPlacedOwned.map(item => item.itemId));
    const pushGoodsCandidates = (rawList, kind) => {
        for (const g of Array.isArray(rawList) ? rawList : []) {
            const goodsId = toNum(g && g.id);
            const itemId = toNum(g && g.item_id);
            if (goodsId <= 0 || itemId <= 0) continue;
            if (!(g && g.unlocked)) continue;
            if (kind === 'skin' && g && g.owned) continue;

            // 严格校验货币：必须是美食金币 (1034)，绝不误花钻石
            const shopMeta = getShopGoodRule(goodsId);
            if (shopMeta && shopMeta.priceId !== RESTAURANT_COIN_ID) continue;

            const boughtNum = toNum(g && g.bought_num);
            const limitCount = toNum(g && g.limit_count);
            const remainBuy = limitCount > 0 ? Math.max(0, limitCount - boughtNum) : 99;
            if (remainBuy <= 0) continue;

            const price = toNum(g && g.price);
            const discountPrice = toNum(g && g.discount_price);
            const unitPrice = discountPrice > 0 && discountPrice < price ? discountPrice : price;
            if (unitPrice <= 0) continue;

            let scorePerUnit = 0;
            let rule = null;
            let skinMeta = null;
            if (kind === 'skin') {
                skinMeta = getSkinRule(itemId);
                if (!skinMeta || skinMeta.disabled) continue;
                // 皮肤通过 SaveLayout 装备到对应家具（或 covers 地板）触发官方购买；无对应家具则跳过
                if (skinMeta.furnitureId !== 18040001 && !placedFurnitureIds.has(skinMeta.furnitureId)) continue;
                scorePerUnit = Number(skinMeta.score) || 0;
            } else {
                rule = getFurnitureRule(itemId);
                if (!rule.canDrag || FIXED_TYPE_IDS.has(rule.typeId)) continue;
                scorePerUnit = Number(rule.score) || 0;
            }
            if (scorePerUnit <= 0) continue;

            const cells = kind === 'skin' ? 0 : Math.max(1, (rule.width || 1) * (rule.height || 1));
            const density = kind === 'skin' ? 999 : (scorePerUnit / cells);
            const rawName = getFurnitureName(itemId);
            const displayName = rawName && !rawName.startsWith('家具 #')
                ? rawName
                : (kind === 'skin' ? `皮肤 #${itemId}` : rawName);

            purchaseCandidates.push({
                goodsId,
                itemId,
                kind,
                name: displayName,
                unitPrice,
                scorePerUnit,
                cells,
                density,
                ratio: scorePerUnit / unitPrice,
                // 0占位皮肤无面积损耗；占地家具结合单格分值密度加权，避免大量抢购 1 分杂物占满房间
                effectiveScore: kind === 'skin'
                    ? (scorePerUnit / unitPrice) * 1.35
                    : (scorePerUnit / unitPrice) * Math.min(1.2, Math.max(0.12, density / 10)),
                remainBuy: kind === 'skin' ? 1 : remainBuy,
                rule,
            });
        }
    };

    if (buyFurnitures) pushGoodsCandidates(inventoryReply && inventoryReply.furniture_goods, 'furniture');
    if (buySkins) pushGoodsCandidates(inventoryReply && inventoryReply.skin_goods, 'skin');

    // 按综合性价比（兼顾每金币分值与单格面积效率）降序，同档按单价更低优先
    purchaseCandidates.sort((a, b) => {
        if (Math.abs(b.effectiveScore - a.effectiveScore) > 1e-9) return b.effectiveScore - a.effectiveScore;
        if (Math.abs(b.ratio - a.ratio) > 1e-9) return b.ratio - a.ratio;
        if (a.unitPrice !== b.unitPrice) return a.unitPrice - b.unitPrice;
        return b.scorePerUnit - a.scorePerUnit;
    });

    const purchasePlanMap = new Map();
    const plannedVirtualFurnitures = [];
    let purchaseScoreGain = 0;
    let replaceScoreLoss = 0;
    let totalCoinCost = 0;
    let virtualIdSeq = -1;

    const recordPurchase = (cand, netGain, replacedName = '') => {
        cand.remainBuy -= 1;
        remainingBudget -= cand.unitPrice;
        totalCoinCost += cand.unitPrice;
        purchaseScoreGain += netGain;
        remainingGap = Math.max(0, remainingGap - netGain);

        const existing = purchasePlanMap.get(cand.goodsId);
        if (existing) {
            existing.count += 1;
            existing.totalPrice += cand.unitPrice;
            existing.totalScoreGain += netGain;
            if (replacedName) existing.replaceCount = (existing.replaceCount || 0) + 1;
        } else {
            purchasePlanMap.set(cand.goodsId, {
                goodsId: cand.goodsId,
                itemId: cand.itemId,
                kind: cand.kind,
                name: cand.name,
                count: 1,
                unitPrice: cand.unitPrice,
                totalPrice: cand.unitPrice,
                scorePerUnit: cand.scorePerUnit,
                totalScoreGain: netGain,
                replaceCount: replacedName ? 1 : 0,
            });
        }
    };

    // 阶段 A：优先购买 0 占位皮肤，及能直接放进空位的高性价比家具
    if (remainingGap > 0 && remainingBudget > 0) {
        let progressed = true;
        while (progressed) {
            if (remainingGap <= 0 || remainingBudget <= 0) break;
            progressed = false;
            for (const cand of purchaseCandidates) {
                if (remainingGap <= 0) break;
                if (cand.remainBuy <= 0) continue;
                if (cand.unitPrice > remainingBudget) continue;

                if (cand.kind === 'furniture') {
                    const typeKey = String(cand.rule.typeId);
                    if (remainingQuotaByType.has(typeKey) && remainingQuotaByType.get(typeKey) <= 0) {
                        continue;
                    }
                    const slot = findPlacementSlot(board, cand.rule, templateSlotsByType, fallbackCache);
                    if (!slot) continue;

                    board.markOccupied(cand.rule, slot.x, slot.y, slot.direction);
                    if (remainingQuotaByType.has(typeKey)) {
                        remainingQuotaByType.set(typeKey, remainingQuotaByType.get(typeKey) - 1);
                    }
                    plannedVirtualFurnitures.push({
                        instanceId: virtualIdSeq--,
                        itemId: cand.itemId,
                        level: 1,
                        placed: false,
                        zoneId: slot.zoneId,
                        positionX: slot.x,
                        positionY: slot.y,
                        direction: slot.direction,
                        rawSkinId: 0,
                        rule: cand.rule,
                        score: cand.scorePerUnit,
                    });
                }

                recordPurchase(cand, cand.scorePerUnit);
                progressed = true;
                break;
            }
        }
    }

    // 阶段 B（房间已满时买新换旧）：用更高分密度的新家具（如 7分/格）顶替已摆放的低密度旧家具（如 5分/格、3分/格、1分/格）
    const REPLACEABLE_TYPE_IDS = new Set([8, 9, 10]); // 地毯、摆件、墙饰（绝不替换桌椅、灶台与固定设施）
    // 计算 cand 是否可严丝合缝地整块平铺替换 victim 占用的矩形区域（支持 1换1 或 3x2 低分地毯换 3张 2x1 高分地毯）
    const computeTilingSubSlots = (victim, candRule) => {
        const [vw, vh] = getRotatedSpan(victim.rule.width, victim.rule.height, victim.direction || 1);
        for (const dir of [victim.direction || 1, 1, 4, 2, 3]) {
            const dirBit = 1 << (dir - 1);
            if (candRule.directionMask && (candRule.directionMask & dirBit) === 0) continue;
            const [cw, ch] = getRotatedSpan(candRule.width, candRule.height, dir);
            if (vw % cw !== 0 || vh % ch !== 0) continue;
            const nx = vw / cw;
            const ny = vh / ch;
            const slots = [];
            let allAllowed = true;
            for (let ix = 0; ix < nx && allAllowed; ix += 1) {
                for (let iy = 0; iy < ny && allAllowed; iy += 1) {
                    const sx = victim.positionX + ix * cw;
                    const sy = victim.positionY + iy * ch;
                    const z = getZoneIdAtCell(sx, sy, room);
                    if (!z || !isTypeAllowedInZone(candRule.typeId, z, dir)) {
                        allAllowed = false;
                        break;
                    }
                    slots.push({ zoneId: z, x: sx, y: sy, direction: dir });
                }
            }
            if (allAllowed && slots.length > 0) return slots;
        }
        return null;
    };

    const findBestReplacement = (budgetLimit, poolOwned, cands, quotas) => {
        let best = null;
        for (let idx = 0; idx < poolOwned.length; idx += 1) {
            const victim = poolOwned[idx];
            if (!victim || victim.replacedByUpgrade) continue;
            if (!REPLACEABLE_TYPE_IDS.has(victim.rule.typeId)) continue;
            for (const cand of cands) {
                if (cand.kind !== 'furniture' || cand.remainBuy <= 0) continue;
                if (cand.rule.typeId !== victim.rule.typeId) continue;
                const subSlots = computeTilingSubSlots(victim, cand.rule);
                if (!subSlots) continue;
                const needCount = subSlots.length;
                if (cand.remainBuy < needCount) continue;
                const totalPrice = cand.unitPrice * needCount;
                if (totalPrice > budgetLimit) continue;
                const typeKey = String(cand.rule.typeId);
                if (quotas.has(typeKey) && quotas.get(typeKey) < needCount) continue;
                const netGain = cand.scorePerUnit * needCount - victim.score;
                if (netGain <= 0) continue;
                const netRatio = netGain / totalPrice;
                if (!best || netRatio > best.netRatio + 1e-9
                    || (Math.abs(netRatio - best.netRatio) <= 1e-9 && netGain > best.netGain)) {
                    best = { victimIdx: idx, victim, cand, subSlots, needCount, totalPrice, netGain, netRatio };
                }
            }
        }
        return best;
    };

    if (buyFurnitures && remainingGap > 0 && remainingBudget > 0) {
        let replaced = true;
        while (replaced) {
            if (remainingGap <= 0 || remainingBudget <= 0) break;
            const hit = findBestReplacement(remainingBudget, nextPlacedOwned, purchaseCandidates, remainingQuotaByType);
            if (!hit) {
                replaced = false;
                break;
            }
            const { victim, cand, subSlots, needCount, netGain } = hit;
            victim.replacedByUpgrade = true;
            replaceScoreLoss += victim.score;
            const typeKey = String(cand.rule.typeId);
            if (remainingQuotaByType.has(typeKey)) {
                remainingQuotaByType.set(typeKey, remainingQuotaByType.get(typeKey) - needCount);
            }
            for (const sl of subSlots) {
                plannedVirtualFurnitures.push({
                    instanceId: virtualIdSeq--,
                    itemId: cand.itemId,
                    level: 1,
                    placed: false,
                    zoneId: sl.zoneId,
                    positionX: sl.x,
                    positionY: sl.y,
                    direction: sl.direction,
                    rawSkinId: 0,
                    rule: cand.rule,
                    score: cand.scorePerUnit,
                });
            }
            for (let k = 0; k < needCount; k += 1) {
                const gainShare = k === 0 ? netGain : 0;
                recordPurchase(cand, gainShare, getFurnitureName(victim.itemId));
            }
        }
    }

    // 测算：若当前金币不足以达标，估算「按当前面积和已解锁商品，还需再攒多少美食金币才能达标」
    let estimatedExtraCoinNeeded = 0;
    let canReachWithMoreCoins = remainingGap <= 0;
    let maxAchievableScoreAtCurrentLevel = scoreAfterOwned + purchaseScoreGain;

    if (remainingGap > 0) {
        let simGap = remainingGap;
        let simMaxGain = 0;
        const simCands = purchaseCandidates.map(c => ({ ...c }));
        const simQuotas = new Map(remainingQuotaByType);
        const simOwned = nextPlacedOwned.map(item => ({ ...item }));

        // 1) 无限金币下先买完所有剩余 0 占位皮肤
        for (const cand of simCands) {
            if (cand.kind !== 'skin' || cand.remainBuy <= 0) continue;
            simMaxGain += cand.scorePerUnit;
            if (simGap > 0) {
                estimatedExtraCoinNeeded += cand.unitPrice;
                simGap = Math.max(0, simGap - cand.scorePerUnit);
            }
            cand.remainBuy -= 1;
        }

        // 2) 无限金币下再按净性价比模拟买新换旧，测算剩余可提升上限与所需金币
        if (buyFurnitures) {
            while (true) {
                const hit = findBestReplacement(Infinity, simOwned, simCands, simQuotas);
                if (!hit) break;
                hit.victim.replacedByUpgrade = true;
                hit.cand.remainBuy -= hit.needCount;
                const typeKey = String(hit.cand.rule.typeId);
                if (simQuotas.has(typeKey)) simQuotas.set(typeKey, simQuotas.get(typeKey) - hit.needCount);
                simMaxGain += hit.netGain;
                if (simGap > 0) {
                    estimatedExtraCoinNeeded += hit.totalPrice;
                    simGap = Math.max(0, simGap - hit.netGain);
                }
            }
        }

        maxAchievableScoreAtCurrentLevel = scoreAfterOwned + purchaseScoreGain + simMaxGain;
        canReachWithMoreCoins = simGap <= 0;
    }

    const activeOwnedForPreview = nextPlacedOwned.filter(item => !item.replacedByUpgrade);
    const purchasePlan = [...purchasePlanMap.values()];
    const ownedLayoutChange = buildLayoutChange(baselinePlaced, nextPlacedOwned);

    // 4. 构造官方 SaveLayout 原子变更批次（腾讯官方餐厅家具/皮肤商店 9/10 不支持 ShopService.BuyGoods，
    //    而是通过 LayoutChange 一次性提交：新购家具 instance_id=0 进 added，旧换新家具进 removed_instance_ids，
    //    新购家具皮肤写入对应家具 updated.skin，新购地板皮肤写入 covers，由 SaveLayout 原子扣费并生效）
    const floorCellIdSet = new Set();
    for (const c of Array.isArray(layout.covers) ? layout.covers : []) {
        for (const cid of Array.isArray(c && (c.cell_ids || c.cellIds)) ? (c.cell_ids || c.cellIds) : []) {
            floorCellIdSet.add(toNum(cid));
        }
    }
    if (floorCellIdSet.size === 0) {
        for (let y = 0; y < room.rows; y += 1) {
            for (let x = 0; x < room.cols; x += 1) {
                floorCellIdSet.add(y * 10000 + x);
            }
        }
    }
    const allFloorCellIds = [...floorCellIdSet].sort((a, b) => a - b);

    const wave0Owned = activeOwnedForPreview.map(item => ({ ...item }));
    const usedForSkinInWave0 = new Set();
    let wave0FloorSkinId = 0;
    const overflowSkins = [];

    for (const p of purchasePlan) {
        if (p.kind !== 'skin') continue;
        const skinMeta = getSkinRule(p.itemId);
        if (!skinMeta) continue;
        if (skinMeta.furnitureId === 18040001) {
            if (!wave0FloorSkinId) {
                wave0FloorSkinId = p.itemId;
            } else {
                overflowSkins.push({ kind: 'floor', skinId: p.itemId });
            }
            continue;
        }
        const targetInst = wave0Owned.find(
            item => item.itemId === skinMeta.furnitureId && !usedForSkinInWave0.has(item.instanceId),
        );
        if (targetInst) {
            targetInst.rawSkinId = p.itemId;
            usedForSkinInWave0.add(targetInst.instanceId);
        } else {
            overflowSkins.push({ kind: 'furniture', furnitureId: skinMeta.furnitureId, skinId: p.itemId });
        }
    }

    const fullLayoutChange = buildLayoutChange(baselinePlaced, wave0Owned);
    for (const vf of plannedVirtualFurnitures) {
        fullLayoutChange.added.push({
            instance_id: 0,
            item_id: vf.itemId,
            placement: {
                zone_id: vf.zoneId,
                position_x: vf.positionX,
                position_y: vf.positionY,
                direction: vf.direction || 1,
            },
        });
    }
    if (wave0FloorSkinId > 0 && allFloorCellIds.length > 0) {
        fullLayoutChange.covers.push({
            item_id: wave0FloorSkinId,
            cell_ids: allFloorCellIds,
        });
    }

    const hasChangeInBatch = (batch) => (
        batch.added.length > 0
        || batch.updated.length > 0
        || batch.removed_instance_ids.length > 0
        || batch.covers.length > 0
    );

    const layoutChangeBatches = [];
    if (hasChangeInBatch(fullLayoutChange)) {
        layoutChangeBatches.push(fullLayoutChange);
    }

    // 若同一种单实例家具（如地板/门/招牌）一次性买了多款新皮肤，拆成后续轻量化波次依次装备购买
    let pendingOverflow = overflowSkins.slice();
    while (pendingOverflow.length > 0) {
        const nextRemaining = [];
        const batch = { added: [], updated: [], removed_instance_ids: [], covers: [] };
        let batchHasFloor = false;
        const batchUsedInstIds = new Set();
        for (const sk of pendingOverflow) {
            if (sk.kind === 'floor') {
                if (!batchHasFloor && allFloorCellIds.length > 0) {
                    batch.covers.push({ item_id: sk.skinId, cell_ids: allFloorCellIds });
                    batchHasFloor = true;
                } else {
                    nextRemaining.push(sk);
                }
            } else {
                const inst = wave0Owned.find(
                    item => item.itemId === sk.furnitureId && !batchUsedInstIds.has(item.instanceId),
                );
                if (inst) {
                    batchUsedInstIds.add(inst.instanceId);
                    batch.updated.push({
                        instance_id: inst.instanceId,
                        item_id: inst.itemId,
                        placement: {
                            zone_id: inst.zoneId,
                            position_x: inst.positionX,
                            position_y: inst.positionY,
                            direction: inst.direction || 1,
                        },
                        skin: { skin_id: sk.skinId },
                    });
                } else {
                    nextRemaining.push(sk);
                }
            }
        }
        if (hasChangeInBatch(batch)) {
            layoutChangeBatches.push(batch);
        }
        if (nextRemaining.length >= pendingOverflow.length) break;
        pendingOverflow = nextRemaining;
    }

    const projectedScore = scoreAfterOwned + purchaseScoreGain;
    const targetReached = targetInfo.targetScore <= 0 || projectedScore >= targetInfo.targetScore;
    const hasLayoutDelta = hasChangeInBatch(fullLayoutChange) || layoutChangeBatches.length > 0;

    const previewFurnitures = [
        ...wave0Owned.map(item => toPreviewFurnitureView(item, false)),
        ...plannedVirtualFurnitures.map(item => toPreviewFurnitureView(item, true)),
    ];

    return {
        layoutId: toNum(layout.layout_id) || 1,
        template: {
            id: template.id,
            name: template.name,
        },
        availableTemplates: listOfficialTemplates(),
        budget: {
            availableCoin: safeBalance,
            reserveCoin,
            maxCoinSpend,
            usableCoin,
            totalCoinCost,
            remainingCoinAfter: Math.max(0, safeBalance - totalCoinCost),
            estimatedExtraCoinNeeded,
            estimatedTotalCoinForTarget: totalCoinCost + estimatedExtraCoinNeeded,
            canReachWithMoreCoins,
            maxAchievableScoreAtCurrentLevel,
        },
        summary: {
            currentLevel: targetInfo.currentLevel,
            targetDecorLevel: targetInfo.targetDecorLevel,
            currentScore: targetInfo.currentScore,
            targetScore: targetInfo.targetScore,
            gapBefore: Math.max(0, targetInfo.targetScore - targetInfo.currentScore),
            inventoryScoreGain,
            purchaseScoreGain,
            replaceCount: purchasePlan.reduce((sum, p) => sum + (p.replaceCount || 0), 0),
            replaceScoreLoss,
            projectedScore,
            remainingGap: Math.max(0, targetInfo.targetScore - projectedScore),
            targetReached,
            placedCount: previewFurnitures.length,
            addedFromInventoryCount,
            movedCount: ownedLayoutChange.updated.length,
            removedCount: fullLayoutChange.removed_instance_ids.length,
            buyCount: purchasePlan.reduce((sum, p) => sum + p.count, 0),
            hasLayoutDelta,
            canApply: hasLayoutDelta || purchasePlan.length > 0,
        },
        purchasePlan,
        ownedLayoutChange,
        fullLayoutChange,
        layoutChangeBatches,
        previewFurnitures,
        unplacedOwnedCount: unplacedOwned.length,
    };
}

module.exports = {
    RESTAURANT_COIN_ID,
    listOfficialTemplates,
    getOfficialTemplate,
    getFurnitureRule,
    getSkinRule,
    getShopGoodRule,
    getRoomBounds,
    getZoneIdAtCell,
    buildLayoutChange,
    planRestaurantDecorUpgrade,
};
