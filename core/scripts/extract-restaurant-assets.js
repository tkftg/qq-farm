#!/usr/bin/env node

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const BASE64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const HEX = '0123456789abcdef';
const CACHE_MARKER = 'usr/gamecaches/';
const FARM_APP_IDS = ['1112386029', 'wx5306c5978fdb76e4'];
const RST_CONFIG_XOR_KEY = Buffer.from('NQF_SHANGXIANDAMAI_#2026_SECURE', 'utf8');

const coreRoot = path.resolve(__dirname, '..');
const defaultOutputDir = path.join(coreRoot, 'src', 'gameConfig', 'restaurant_images');
const defaultCatalogPath = path.join(coreRoot, 'src', 'gameConfig', 'RestaurantVisualCatalog.json');

const MAP_ASSET_TARGETS = [
    { bundlePath: 'map/backgrounds/initial_background_small', outRel: 'map/initial_background_small.png', key: 'background' },
    { bundlePath: 'map/deco/ceiling/wall_top_0001', outRel: 'map/wall_top_0001.png', key: 'wallTop' },
    { bundlePath: 'map/deco/baseboard/xia_mubian', outRel: 'map/xia_mubian.png', key: 'baseboardBottom' },
    { bundlePath: 'map/deco/baseboard/shang_mubian', outRel: 'map/shang_mubian.png', key: 'baseboardTop' },
    { bundlePath: 'map/deco/baseboard/deco_0010', outRel: 'map/deco_0010.png', key: 'baseboardDeco' },
    { bundlePath: 'map/deco/baseboard/baseboard_end_cap', outRel: 'map/baseboard_end_cap.png', key: 'baseboardCap' },
    { bundlePath: 'map/furnitureShadow/1x1', outRel: 'map/shadow_1x1.png', key: 'shadow1x1' },
    { bundlePath: 'map/furnitureShadow/diban', outRel: 'map/shadow_diban.png', key: 'shadowFloor' },
    { bundlePath: 'map/furnitureShadow/qiangmian', outRel: 'map/shadow_qiangmian.png', key: 'shadowWall' },
    { bundlePath: 'map/furnitureShadow/plate_shadow', outRel: 'map/shadow_plate.png', key: 'shadowPlate' },
    { bundlePath: 'map/propView/textures/RSTMessageBoardProp', outRel: 'map/message_board.png', key: 'messageBoard' },
    { bundlePath: 'map/doorMask/door_hole', outRel: 'map/door_hole.png', key: 'doorHole' },
];

function parseArgs(argv) {
    const args = {
        cacheRoot: [],
        output: defaultOutputDir,
        catalog: defaultCatalogPath,
        downloadMissing: false,
        allSkins: false,
        allDishes: false,
        dishMaxLevel: 25,
        help: false,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const value = argv[i];
        if (value === '--cache-root') {
            args.cacheRoot.push(...String(argv[++i] || '').split(',').filter(Boolean).map(p => path.resolve(p)));
        } else if (value === '--output') {
            args.output = path.resolve(argv[++i]);
        } else if (value === '--catalog') {
            args.catalog = path.resolve(argv[++i]);
        } else if (value === '--download-missing') {
            args.downloadMissing = true;
        } else if (value === '--all-skins') {
            args.allSkins = true;
        } else if (value === '--all-dishes') {
            args.allDishes = true;
        } else if (value === '--dish-max-level') {
            args.dishMaxLevel = Math.max(0, Number(argv[++i]) || 0);
        } else if (value === '--help' || value === '-h') {
            args.help = true;
        } else {
            throw new Error(`未知参数：${value}`);
        }
    }
    return args;
}

function usage() {
    return [
        '从本机 QQ / 微信小游戏缓存导出餐厅官方 2.5D 预览贴图与视觉目录（只读缓存，不修改缓存）。',
        '',
        '用法：',
        '  npm run extract:restaurant-assets',
        '  npm run extract:restaurant-assets -- --download-missing',
        '',
        '选项：',
        '  --download-missing     从官方 CDN 补齐本地尚未缓存的默认家具皮肤与菜品贴图',
        '  --all-skins            连同全部 146 套主题家具皮肤一起导出（默认导出 80 套默认皮肤 + 已缓存皮肤）',
        '  --all-dishes           导出全部 450 道菜品贴图（默认导出已缓存菜品 + 餐厅等级 <= 25 级菜品）',
        '  --dish-max-level <N>   配合 --download-missing 使用，导出解锁等级 <= N 的菜品贴图（默认 25）',
        '  --cache-root <目录>    显式指定 gamecaches 目录，逗号分隔（默认自动探测 QQ 与微信）',
        '  --output <目录>        修改图片输出目录',
        '  --catalog <文件>       修改视觉目录 JSON 输出路径',
    ].join('\n');
}

function defaultCacheSearchRoots() {
    const home = os.homedir();
    const roots = [];
    if (process.platform === 'darwin') {
        roots.push(path.join(home, 'Library/Containers/com.tencent.qqexminiprogram/Data/Library/Application Support/QQEX/miniapp/fs'));
        roots.push(path.join(home, 'Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/users'));
        roots.push(path.join(home, 'Library/Containers/com.tencent.xinWeChat/Data/.wxapplet'));
    }
    if (process.platform === 'win32') {
        if (process.env.APPDATA) roots.push(path.join(process.env.APPDATA, 'Tencent', 'xwechat', 'radium', 'users'));
        roots.push(path.join(home, 'Documents', 'xwechat_files'));
        roots.push(path.join(home, 'Documents', 'WeChat Files', 'Applet'));
    }
    return roots.filter(root => fs.existsSync(root));
}

function findCacheRoots(dir, depth = 0, found = []) {
    if (depth > 8) return found;
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return found;
    }
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = path.join(dir, entry.name);
        if (entry.name === 'gamecaches') {
            if (FARM_APP_IDS.some(appid => full.includes(appid)) && fs.existsSync(path.join(full, 'cacheList.json'))) {
                found.push(full);
            }
            continue;
        }
        findCacheRoots(full, depth + 1, found);
    }
    return found;
}

function getGameCacheRoots(args) {
    if (args.cacheRoot.length) {
        return args.cacheRoot.filter(root => fs.existsSync(path.join(root, 'cacheList.json')));
    }
    return defaultCacheSearchRoots().flatMap(root => findCacheRoots(root));
}

function resolveCacheFile(cacheRoot, value) {
    const text = String(value || '').replace(/\\/g, '/');
    const index = text.indexOf(CACHE_MARKER);
    if (index < 0) return null;
    return path.join(cacheRoot, text.slice(index + CACHE_MARKER.length));
}

function loadCacheEntries(cacheRoots) {
    const byUrl = new Map();
    for (const cacheRoot of cacheRoots) {
        let cacheList;
        try {
            cacheList = JSON.parse(fs.readFileSync(path.join(cacheRoot, 'cacheList.json'), 'utf8'));
        } catch {
            console.warn(`跳过无法读取的缓存清单：${cacheRoot}`);
            continue;
        }
        for (const [url, metadata] of Object.entries(cacheList.files || {})) {
            const localPath = resolveCacheFile(cacheRoot, metadata && metadata.url);
            if (!localPath || !fs.existsSync(localPath)) continue;
            const lastTime = Number(metadata && metadata.lastTime) || 0;
            const existing = byUrl.get(url);
            if (!existing || lastTime > existing.lastTime) {
                byUrl.set(url, { url, localPath, lastTime });
            }
        }
    }
    return byUrl;
}

function decodeUuid(value) {
    const compact = String(value || '').split('@')[0];
    if (compact.length !== 22) return compact;
    let result = compact.slice(0, 2);
    for (let i = 2; i < 22; i += 2) {
        const left = BASE64_KEYS.indexOf(compact[i]);
        const right = BASE64_KEYS.indexOf(compact[i + 1]);
        result += HEX[left >> 2];
        result += HEX[((left & 3) << 2) | (right >> 4)];
        result += HEX[right & 15];
    }
    return `${result.slice(0, 8)}-${result.slice(8, 12)}-${result.slice(12, 16)}-${result.slice(16, 20)}-${result.slice(20)}`;
}

function buildVersionMap(config, kind) {
    const map = new Map();
    const arr = (config && config.versions && config.versions[kind]) || [];
    for (let i = 0; i < arr.length; i += 2) {
        map.set(arr[i], arr[i + 1]);
    }
    return map;
}

function findLatestBundle(cacheByUrl, bundleName) {
    const re = new RegExp(`/remote/${bundleName}/config\\.[^.]+\\.json$`, 'i');
    let best = null;
    for (const entry of cacheByUrl.values()) {
        if (!re.test(entry.url)) continue;
        if (!best || entry.lastTime > best.lastTime) best = entry;
    }
    if (!best) return null;
    const config = JSON.parse(fs.readFileSync(best.localPath, 'utf8'));
    const baseUrl = best.url.replace(/config\.[^/]+\.json$/i, '');
    const importVersions = buildVersionMap(config, 'import');
    const nativeVersions = buildVersionMap(config, 'native');
    const pathsByType = new Map();
    for (const [idxStr, val] of Object.entries(config.paths || {})) {
        const idx = Number(idxStr);
        const resPath = val && val[0];
        const typeName = config.types && config.types[val && val[1]];
        if (!resPath || !typeName) continue;
        pathsByType.set(`${typeName}:${resPath}`, {
            idx,
            path: resPath,
            type: typeName,
            uuid: decodeUuid(config.uuids && config.uuids[idx]),
            importHash: importVersions.get(idx) || '',
            nativeHash: nativeVersions.get(idx) || '',
        });
    }
    return {
        name: bundleName,
        configUrl: best.url,
        baseUrl,
        config,
        pathsByType,
    };
}

function downloadUrlToFile(url, targetPath) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.tmp`;
    const res = spawnSync('curl', ['-L', '--fail', '--silent', '--show-error', '--max-time', '20', '--output', tmpPath, url], {
        encoding: 'utf8',
    });
    if (res.status === 0 && fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
        fs.renameSync(tmpPath, targetPath);
        return true;
    }
    try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    return false;
}

function readBundleImportJson(bundle, cacheByUrl, typeName, resPath, downloadMissing, tempDir) {
    const info = bundle && bundle.pathsByType.get(`${typeName}:${resPath}`);
    if (!info || !info.uuid || !info.importHash) return null;
    const url = `${bundle.baseUrl}import/${info.uuid.slice(0, 2)}/${info.uuid}.${info.importHash}.json`;
    const cached = cacheByUrl.get(url);
    if (cached) {
        return JSON.parse(fs.readFileSync(cached.localPath, 'utf8'));
    }
    if (!downloadMissing) return null;
    const tmpFile = path.join(tempDir, `${info.uuid}.json`);
    if (!downloadUrlToFile(url, tmpFile)) return null;
    return JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
}

function decodeRstTextTable(bundle, cacheByUrl, resPath, downloadMissing, tempDir) {
    const rawJson = readBundleImportJson(bundle, cacheByUrl, 'cc.TextAsset', resPath, downloadMissing, tempDir);
    const b64 = rawJson && rawJson[5] && rawJson[5][0] && rawJson[5][0][2];
    if (typeof b64 !== 'string' || !b64) return null;
    const raw = Buffer.from(b64, 'base64');
    const out = Buffer.alloc(raw.length);
    for (let i = 0; i < raw.length; i += 1) {
        out[i] = raw[i] ^ RST_CONFIG_XOR_KEY[i % RST_CONFIG_XOR_KEY.length];
    }
    return JSON.parse(out.toString('utf8'));
}

function exportBundlePng(bundle, cacheByUrl, resPath, outPath, downloadMissing) {
    const info = bundle && bundle.pathsByType.get(`cc.ImageAsset:${resPath}`);
    if (!info || !info.uuid || !info.nativeHash) return { ok: false, source: 'not_in_manifest' };
    const url = `${bundle.baseUrl}native/${info.uuid.slice(0, 2)}/${info.uuid}.${info.nativeHash}.png`;
    const cached = cacheByUrl.get(url);
    if (cached) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.copyFileSync(cached.localPath, outPath);
        return { ok: true, source: 'cache' };
    }
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
        return { ok: true, source: 'existing' };
    }
    if (downloadMissing) {
        if (downloadUrlToFile(url, outPath)) {
            return { ok: true, source: 'cdn' };
        }
        return { ok: false, source: 'cdn_failed' };
    }
    return { ok: false, source: 'missing_local' };
}

function parseMapZones(zonesStr) {
    const result = [];
    for (const seg of String(zonesStr || '').split(';').map(s => s.trim()).filter(Boolean)) {
        const parts = seg.split(':').map(Number);
        if (parts.length < 6 || parts.some(n => !Number.isFinite(n))) continue;
        result.push({
            zoneId: parts[0],
            flag: parts[1],
            x: parts[2],
            y: parts[3],
            w: parts[4],
            h: parts[5],
        });
    }
    return result;
}

function parseDishUnlockLevel(cond) {
    const m = /餐厅等级[:：]\s*(\d+)/.exec(String(cond || ''));
    return m ? Number(m[1]) : 1;
}

function compactVariantPart(part, skinId, skinImageUrls) {
    if (!part || !part.image) return null;
    const url = skinImageUrls.get(`${skinId}/${part.image}`) || '';
    const out = {
        image: part.image,
        url,
        anchor: Array.isArray(part.anchor) ? part.anchor.map(n => Number(n.toFixed(4))) : [0.5, 0.5],
        cell: Array.isArray(part.cell) ? part.cell : [0, 0],
        offset: Array.isArray(part.offset) ? part.offset : [0, 0],
    };
    if (part.flipX) out.flipX = true;
    if (part.layer) out.layer = part.layer;
    return out;
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        console.log(usage());
        return;
    }

    const cacheRoots = getGameCacheRoots(args);
    if (!cacheRoots.length) {
        throw new Error('未找到 QQ/微信农场 gamecaches 目录，请先在 PC 微信或 QQ 中打开一次餐厅，或使用 --cache-root 指定路径');
    }
    console.log(`检测到缓存目录：${cacheRoots.length} 个`);
    const cacheByUrl = loadCacheEntries(cacheRoots);

    const rstBundle = findLatestBundle(cacheByUrl, 'rstRes');
    const furnBundle = findLatestBundle(cacheByUrl, 'furniture');
    const foodBundle = findLatestBundle(cacheByUrl, 'food');
    if (!rstBundle || !furnBundle) {
        throw new Error('缓存中缺少 rstRes 或 furniture Bundle 清单，请先在客户端进入一次餐厅界面');
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-rst-extract-'));
    const stats = { map: { cache: 0, cdn: 0, existing: 0, miss: 0 }, skin: { cache: 0, cdn: 0, existing: 0, miss: 0 }, dish: { cache: 0, cdn: 0, existing: 0, miss: 0 } };
    const recordStat = (bucket, res) => {
        if (res.ok) stats[bucket][res.source] = (stats[bucket][res.source] || 0) + 1;
        else stats[bucket].miss += 1;
    };

    try {
        // 1. 解析官方核心配置表
        const mapTable = decodeRstTextTable(rstBundle, cacheByUrl, 'rstconfig/RSTRestaurantMap', args.downloadMissing, tempDir) || [];
        const zoneTable = decodeRstTextTable(rstBundle, cacheByUrl, 'rstconfig/RSTRestaurantZone', args.downloadMissing, tempDir) || [];
        const furnTable = decodeRstTextTable(rstBundle, cacheByUrl, 'rstconfig/RSTRestaurantFurniture', args.downloadMissing, tempDir) || [];
        const dishTable = decodeRstTextTable(rstBundle, cacheByUrl, 'rstconfig/RSTRestaurantDish', args.downloadMissing, tempDir) || [];
        const skinCatalogRaw = readBundleImportJson(rstBundle, cacheByUrl, 'cc.JsonAsset', 'config/RSTFurnitureSkinCatalog', args.downloadMissing, tempDir);
        const skinCatalog = (skinCatalogRaw && skinCatalogRaw[5] && skinCatalogRaw[5][0] && skinCatalogRaw[5][0][2]) || { skins: {} };

        // 2. 导出地图与装饰基础贴图
        const mapAssets = {};
        for (const item of MAP_ASSET_TARGETS) {
            const outPath = path.join(args.output, item.outRel);
            const res = exportBundlePng(rstBundle, cacheByUrl, item.bundlePath, outPath, args.downloadMissing);
            recordStat('map', res);
            if (res.ok) {
                mapAssets[item.key] = `/game-config/restaurant_images/${item.outRel.split(path.sep).join('/')}`;
            }
        }

        // 3. 确定要导出的家具皮肤集合（默认 80 套默认皮肤 + 本地已缓存皮肤；--all-skins 则导出全量 146 套）
        const defaultSkinIds = new Set();
        const furnituresMeta = {};
        for (const f of furnTable) {
            const id = Number(f.id);
            if (!id) continue;
            const defaultSkins = String(f.default_skins || '')
                .split(';')
                .map(s => s.trim())
                .filter(Boolean);
            for (const sid of defaultSkins) defaultSkinIds.add(sid);
            furnituresMeta[String(id)] = {
                type: String(f.furniture_type || ''),
                placeLayer: Number(f.place_layer) || 1,
                width: Number(f.grid_size && f.grid_size.width) || 1,
                height: Number(f.grid_size && f.grid_size.height) || 1,
                defaultDirection: String(f.default_direction || ''),
                defaultSkins,
            };
        }

        const skinImageUrls = new Map();
        const skinsMeta = {};
        for (const [skinId, rawSkin] of Object.entries(skinCatalog.skins || {})) {
            const basePath = String(rawSkin.basePath || `skin/${skinId}`);
            const imageNames = new Set();
            for (const v of Array.isArray(rawSkin.variants) ? rawSkin.variants : []) {
                if (v && v.body && v.body.image) imageNames.add(v.body.image);
                for (const p of Array.isArray(v && v.parts) ? v.parts : []) {
                    if (p && p.image) imageNames.add(p.image);
                }
            }
            const shouldDownload = args.downloadMissing && (args.allSkins || defaultSkinIds.has(skinId));
            for (const imgName of imageNames) {
                const bundlePath = `${basePath}/${imgName}`;
                const outRel = path.posix.join('skin', skinId, `${imgName}.png`);
                const outPath = path.join(args.output, outRel);
                const res = exportBundlePng(furnBundle, cacheByUrl, bundlePath, outPath, shouldDownload);
                if (res.ok || shouldDownload) recordStat('skin', res);
                if (res.ok) {
                    skinImageUrls.set(`${skinId}/${imgName}`, `/game-config/restaurant_images/${outRel}`);
                }
            }

            const variants = (Array.isArray(rawSkin.variants) ? rawSkin.variants : []).map(v => {
                const item = {
                    dirs: Array.isArray(v.dirs) ? v.dirs.map(Number) : [1],
                };
                const body = compactVariantPart(v.body, skinId, skinImageUrls);
                if (body) item.body = body;
                const parts = (Array.isArray(v.parts) ? v.parts : [])
                    .map(p => compactVariantPart(p, skinId, skinImageUrls))
                    .filter(Boolean);
                if (parts.length) item.parts = parts;
                return item;
            });

            skinsMeta[skinId] = {
                footprint: Array.isArray(rawSkin.footprint) ? rawSkin.footprint.map(Number) : [1, 1],
                variants,
            };
        }

        // 4. 导出菜品图标（优先导出所有本地已缓存菜品 + 解锁等级 <= dishMaxLevel 或 --all-dishes）
        const dishesMeta = {};
        if (foodBundle) {
            for (const d of dishTable) {
                const dishId = Number(d.dish_id);
                const icon = String(d.icon || '').trim();
                if (!dishId || !icon) continue;
                const bundlePath = `texure/${icon}`;
                const safeFile = `${icon.replace(/[^\w/-]+/g, '_')}.png`;
                const outRel = path.posix.join('dish', safeFile);
                const outPath = path.join(args.output, outRel);
                const unlockLevel = parseDishUnlockLevel(d.cond);
                const shouldDownload = args.downloadMissing && (args.allDishes || unlockLevel <= args.dishMaxLevel);
                const res = exportBundlePng(foodBundle, cacheByUrl, bundlePath, outPath, shouldDownload);
                if (res.ok || shouldDownload) recordStat('dish', res);
                if (res.ok) {
                    dishesMeta[String(dishId)] = `/game-config/restaurant_images/${outRel}`;
                }
            }
        }

        // 5. 生成紧凑版 RestaurantVisualCatalog.json
        const mapCfg = mapTable[0] || {};
        const visualCatalog = {
            version: 1,
            generatedAt: new Date().toISOString(),
            map: {
                tileWidth: Number(mapCfg.grid && mapCfg.grid.tile_width) || 218,
                tileHeight: Number(mapCfg.grid && mapCfg.grid.tile_height) || 108,
                restaurant: {
                    x: Number(mapCfg.restaurant && mapCfg.restaurant.x) || 3,
                    y: Number(mapCfg.restaurant && mapCfg.restaurant.y) || 3,
                    cols: Number(mapCfg.restaurant && mapCfg.restaurant.cols) || 12,
                    rows: Number(mapCfg.restaurant && mapCfg.restaurant.rows) || 12,
                },
                zones: parseMapZones(mapCfg.zones),
                zoneNames: Object.fromEntries(zoneTable.map(z => [String(z.id), String(z.name || '')])),
                assets: mapAssets,
            },
            furnitures: furnituresMeta,
            skins: skinsMeta,
            dishes: dishesMeta,
        };

        fs.mkdirSync(path.dirname(args.catalog), { recursive: true });
        fs.writeFileSync(args.catalog, `${JSON.stringify(visualCatalog, null, 2)}\n`, 'utf8');

        console.log('餐厅官方视觉资源导出完成：');
        console.log(`  地图/基础装饰: cache=${stats.map.cache}, cdn=${stats.map.cdn}, existing=${stats.map.existing}, miss=${stats.map.miss}`);
        console.log(`  家具皮肤贴图:  cache=${stats.skin.cache}, cdn=${stats.skin.cdn}, existing=${stats.skin.existing}, miss=${stats.skin.miss}`);
        console.log(`  菜品贴图图标:  cache=${stats.dish.cache}, cdn=${stats.dish.cdn}, existing=${stats.dish.existing}, miss=${stats.dish.miss}`);
        console.log(`  视觉目录输出:  ${args.catalog}`);
    } finally {
        try {
            fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {}
    }
}

try {
    main();
} catch (error) {
    console.error((error && error.stack) || error);
    process.exitCode = 1;
}
