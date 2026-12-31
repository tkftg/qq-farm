<script setup lang="ts">
import type {
  RestaurantDishSlotView,
  RestaurantPanelData,
  RestaurantPlacedFurnitureView,
} from '@/stores/restaurant'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'

interface VisualSpritePart {
  image: string
  url: string
  anchor: [number, number]
  cell: [number, number]
  offset: [number, number]
  flipX?: boolean
  layer?: string
}

interface VisualSkinVariant {
  dirs: number[]
  body?: VisualSpritePart
  parts?: VisualSpritePart[]
}

interface VisualSkinEntry {
  footprint: [number, number]
  variants: VisualSkinVariant[]
}

interface RestaurantVisualCatalog {
  version: number
  map: {
    tileWidth: number
    tileHeight: number
    restaurant: { x: number, y: number, cols: number, rows: number }
    zones: Array<{ zoneId: number, flag: number, x: number, y: number, w: number, h: number }>
    zoneNames: Record<string, string>
    assets: Record<string, string>
  }
  furnitures: Record<string, {
    type: string
    placeLayer: number
    width: number
    height: number
    defaultDirection: string
    defaultSkins: string[]
  }>
  skins: Record<string, VisualSkinEntry>
  dishes: Record<string, string>
}

interface HitBox {
  furniture: RestaurantPlacedFurnitureView
  minX: number
  minY: number
  maxX: number
  maxY: number
  centerX: number
  centerY: number
  depth: number
}

const props = defineProps<{
  data: RestaurantPanelData
  operating?: boolean
  previewFurnitures?: RestaurantPlacedFurnitureView[] | null
  previewLabel?: string
}>()

const emit = defineEmits<{
  clean: []
  restock: []
  evict: []
  upgradeFurniture: [instanceId: number, name: string]
  openTab: [tab: 'recipes' | 'staff' | 'build' | 'study']
  exitPreview: []
}>()

// 默认逻辑画布尺寸（与农场画布同级清晰度，支持高分屏缩放）
const CANVAS_W = 1440
const CANVAS_H = 820

// 静态视觉目录与图片缓存（整个会话跨切换复用）
let catalogPromise: Promise<RestaurantVisualCatalog | null> | null = null
const imageCache = new Map<string, HTMLImageElement | null>()
const pendingImages = new Map<string, Promise<HTMLImageElement | null>>()

function loadCatalogOnce(): Promise<RestaurantVisualCatalog | null> {
  if (!catalogPromise) {
    catalogPromise = fetch('/game-config/RestaurantVisualCatalog.json')
      .then(res => (res.ok ? res.json() : null))
      .catch(() => null)
  }
  return catalogPromise
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (!url)
    return Promise.resolve(null)
  if (imageCache.has(url))
    return Promise.resolve(imageCache.get(url) || null)
  const existing = pendingImages.get(url)
  if (existing)
    return existing
  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image()
    img.onload = () => {
      imageCache.set(url, img)
      pendingImages.delete(url)
      resolve(img)
    }
    img.onerror = () => {
      imageCache.set(url, null)
      pendingImages.delete(url)
      resolve(null)
    }
    img.src = url
  })
  pendingImages.set(url, promise)
  return promise
}

const catalog = ref<RestaurantVisualCatalog | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)

const collapsed = ref(false)
const showZones = ref(false)
const showOverlays = ref(true)
const zoom = ref(1)
const panX = ref(0)
const panY = ref(0)
const dragging = ref(false)
let dragStartX = 0
let dragStartY = 0
let dragOrigPanX = 0
let dragOrigPanY = 0
let dragMoved = false

const hoveredInstanceId = ref<number | null>(null)
const selectedFurniture = ref<RestaurantPlacedFurnitureView | null>(null)
const hitBoxes = ref<HitBox[]>([])
let drawSeq = 0

// 官方网格尺寸与当前房间范围（含扩建）
const tileW = computed(() => catalog.value?.map?.tileWidth || 218)
const tileH = computed(() => catalog.value?.map?.tileHeight || 108)

const roomRect = computed(() => {
  const base = catalog.value?.map?.restaurant || { x: 3, y: 3, cols: 12, rows: 12 }
  const baseMaxX = base.x + base.cols - 1
  const baseMaxY = base.y + base.rows - 1
  const rawX = Number(props.data?.expansion?.x) || 0
  const rawY = Number(props.data?.expansion?.y) || 0
  // 官方 Expansion.x / y 是最大网格坐标（未扩建 14/14，扩建 +1 后 15/15）
  const cols = rawX >= baseMaxX
    ? (rawX - base.x + 1)
    : (base.cols + Math.max(0, Math.min(10, rawX)))
  const rows = rawY >= baseMaxY
    ? (rawY - base.y + 1)
    : (base.rows + Math.max(0, Math.min(10, rawY)))
  return {
    x: base.x,
    y: base.y,
    cols: Math.max(base.cols, Math.min(base.cols + 10, cols)),
    rows: Math.max(base.rows, Math.min(base.rows + 10, rows)),
  }
})

const isPreviewMode = computed(() => Array.isArray(props.previewFurnitures) && props.previewFurnitures.length > 0)

const placedFurnitures = computed<RestaurantPlacedFurnitureView[]>(() => {
  if (isPreviewMode.value && props.previewFurnitures)
    return props.previewFurnitures
  return Array.isArray(props.data?.layout?.furnitures) ? props.data.layout!.furnitures : []
})

// 网格 (gx, gy) -> 世界等距坐标（Canvas Y-down）
function gridToWorld(gx: number, gy: number) {
  const halfW = tileW.value / 2
  const halfH = tileH.value / 2
  return {
    wx: (gx - gy) * halfW,
    wy: (gx + gy) * halfH,
  }
}

// 计算当前视口变换（自适应房间 + 扩建尺寸 + 缩放平移）
const viewTransform = computed(() => {
  const r = roomRect.value
  const topCorner = gridToWorld(r.x - 1, r.y - 1)
  const bottomCorner = gridToWorld(r.x + r.cols, r.y + r.rows)
  const leftCorner = gridToWorld(r.x - 1, r.y + r.rows)
  const rightCorner = gridToWorld(r.x + r.cols, r.y - 1)

  const worldMinX = leftCorner.wx - 220
  const worldMaxX = rightCorner.wx + 220
  const worldMinY = topCorner.wy - 430
  const worldMaxY = bottomCorner.wy + 180

  const worldW = Math.max(800, worldMaxX - worldMinX)
  const worldH = Math.max(500, worldMaxY - worldMinY)

  const baseScale = Math.min(CANVAS_W / worldW, CANVAS_H / worldH)
  const scale = baseScale * zoom.value
  const centerX = (worldMinX + worldMaxX) / 2
  const centerY = (worldMinY + worldMaxY) / 2

  const offsetX = CANVAS_W / 2 - centerX * scale + panX.value
  const offsetY = CANVAS_H / 2 - centerY * scale + panY.value

  return { scale, offsetX, offsetY }
})

function worldToCanvas(wx: number, wy: number) {
  const { scale, offsetX, offsetY } = viewTransform.value
  return {
    x: wx * scale + offsetX,
    y: wy * scale + offsetY,
  }
}

function gridToPercent(gx: number, gy: number, worldDy = 0) {
  const { wx, wy } = gridToWorld(gx, gy)
  const pt = worldToCanvas(wx, wy + worldDy)
  return {
    left: `${(pt.x / CANVAS_W) * 100}%`,
    top: `${(pt.y / CANVAS_H) * 100}%`,
    visible: pt.x >= -60 && pt.x <= CANVAS_W + 60 && pt.y >= -60 && pt.y <= CANVAS_H + 60,
  }
}

function skinHasImage(skin?: VisualSkinEntry | null): boolean {
  if (!skin?.variants?.length)
    return false
  return skin.variants.some(v =>
    Boolean(v.body?.url) || Boolean(v.parts?.some(p => Boolean(p.url))),
  )
}

function resolveSkinId(f: RestaurantPlacedFurnitureView): string {
  if (f.skinId && skinHasImage(catalog.value?.skins?.[f.skinId]))
    return f.skinId
  const meta = catalog.value?.furnitures?.[String(f.itemId)]
  if (meta?.defaultSkins?.length) {
    const idx = Math.max(0, Math.min((f.level || 1) - 1, meta.defaultSkins.length - 1))
    const preferred = meta.defaultSkins[idx]
    if (preferred && skinHasImage(catalog.value?.skins?.[preferred]))
      return preferred
    for (const sid of meta.defaultSkins) {
      if (sid && skinHasImage(catalog.value?.skins?.[sid]))
        return sid
    }
  }
  const fallback = `${f.itemId}0001`
  return skinHasImage(catalog.value?.skins?.[fallback]) ? fallback : ''
}

function pickSkinVariant(skin: VisualSkinEntry, dir: number): VisualSkinVariant | null {
  if (!skin?.variants?.length)
    return null
  const exact = skin.variants.find(v => Array.isArray(v.dirs) && v.dirs.includes(dir))
  if (exact)
    return exact
  // 若仅区分墙面方向（1/3 东北，2/4 西北）
  const altDir = dir === 3 ? 1 : (dir === 4 ? 2 : (dir === 2 ? 4 : 1))
  const alt = skin.variants.find(v => Array.isArray(v.dirs) && v.dirs.includes(altDir))
  return alt || skin.variants[0] || null
}

// 按官方方向把局部部件 cell [cx, cy] 映射到旋转后的占用格偏移
function resolvePartCellOffset(cell: [number, number], footprint: [number, number], dir: number): [number, number] {
  const [cx, cy] = cell
  const [fw, fh] = footprint
  if (fw <= 1 && fh <= 1)
    return [cx, cy]
  // 1x2 桌椅（cx=0, cy=0 桌 / cy=1 椅）与 2x1 门/地毯/招牌：
  if (dir === 1)
    return [cx, cy]
  if (dir === 4)
    return [cy, cx]
  if (dir === 2)
    return [fh - 1 - cy, cx]
  if (dir === 3)
    return [cx, fh - 1 - cy]
  return [cx, cy]
}

function getRotatedFootprint(f: RestaurantPlacedFurnitureView, skin?: VisualSkinEntry | null): [number, number] {
  const baseW = Number(skin?.footprint?.[0]) || Number(f.width) || 1
  const baseH = Number(skin?.footprint?.[1]) || Number(f.height) || 1
  if (f.direction === 2 || f.direction === 4)
    return [baseH, baseW]
  return [baseW, baseH]
}

function drawIsoDiamond(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  spanX = 1,
  spanY = 1,
  fillStyle?: string,
  strokeStyle?: string,
  lineWidth = 2,
) {
  const pTop = gridToWorld(gx - 0.5, gy - 0.5)
  const pRight = gridToWorld(gx - 0.5 + spanX, gy - 0.5)
  const pBottom = gridToWorld(gx - 0.5 + spanX, gy - 0.5 + spanY)
  const pLeft = gridToWorld(gx - 0.5, gy - 0.5 + spanY)
  ctx.beginPath()
  ctx.moveTo(pTop.wx, pTop.wy)
  ctx.lineTo(pRight.wx, pRight.wy)
  ctx.lineTo(pBottom.wx, pBottom.wy)
  ctx.lineTo(pLeft.wx, pLeft.wy)
  ctx.closePath()
  if (fillStyle) {
    ctx.fillStyle = fillStyle
    ctx.fill()
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
}

function drawCocosSprite(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  gx: number,
  gy: number,
  anchor: [number, number],
  offset: [number, number],
  flipX = false,
): { minX: number, minY: number, maxX: number, maxY: number } {
  const { wx, wy } = gridToWorld(gx, gy)
  const ax = anchor[0] ?? 0.5
  const ay = anchor[1] ?? 0.5
  const ox = offset[0] ?? 0
  const oy = offset[1] ?? 0
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  const cx = wx + ox
  const cy = wy - oy

  ctx.save()
  ctx.translate(cx, cy)
  if (flipX)
    ctx.scale(-1, 1)
  ctx.drawImage(img, -ax * w, -(1 - ay) * h, w, h)
  ctx.restore()

  const left = flipX ? cx - (1 - ax) * w : cx - ax * w
  const top = cy - (1 - ay) * h
  return { minX: left, minY: top, maxX: left + w, maxY: top + h }
}

const FALLBACK_COLORS: Record<string, { top: string, left: string, right: string }> = {
  桌椅: { top: '#f59e0b', left: '#d97706', right: '#b45309' },
  灶台: { top: '#ef4444', left: '#dc2626', right: '#991b1b' },
  出餐台: { top: '#10b981', left: '#059669', right: '#047857' },
  学艺台: { top: '#6366f1', left: '#4f46e5', right: '#3730a3' },
  地毯: { top: '#ec4899', left: '#db2777', right: '#be185d' },
  摆件: { top: '#14b8a6', left: '#0d9488', right: '#0f766e' },
  门: { top: '#8b5cf6', left: '#7c3aed', right: '#5b21b6' },
  墙饰: { top: '#38bdf8', left: '#0284c7', right: '#0369a1' },
  招牌: { top: '#f97316', left: '#ea580c', right: '#c2410c' },
}

function drawFallbackIsoBlock(
  ctx: CanvasRenderingContext2D,
  f: RestaurantPlacedFurnitureView,
  spanX: number,
  spanY: number,
): { minX: number, minY: number, maxX: number, maxY: number } {
  const palette = FALLBACK_COLORS[f.furnitureType || ''] || { top: '#94a3b8', left: '#64748b', right: '#475569' }
  const isFlat = f.placeLayer === 5 || f.furnitureType === '地毯'
  const heightPx = isFlat ? 8 : (f.placeLayer === 3 ? 110 : 72)

  const pTop = gridToWorld(f.positionX - 0.44, f.positionY - 0.44)
  const pRight = gridToWorld(f.positionX - 0.44 + spanX * 0.88, f.positionY - 0.44)
  const pBottom = gridToWorld(f.positionX - 0.44 + spanX * 0.88, f.positionY - 0.44 + spanY * 0.88)
  const pLeft = gridToWorld(f.positionX - 0.44, f.positionY - 0.44 + spanY * 0.88)

  // 左前侧面
  ctx.beginPath()
  ctx.moveTo(pLeft.wx, pLeft.wy)
  ctx.lineTo(pBottom.wx, pBottom.wy)
  ctx.lineTo(pBottom.wx, pBottom.wy - heightPx)
  ctx.lineTo(pLeft.wx, pLeft.wy - heightPx)
  ctx.closePath()
  ctx.fillStyle = palette.left
  ctx.fill()

  // 右前侧面
  ctx.beginPath()
  ctx.moveTo(pBottom.wx, pBottom.wy)
  ctx.lineTo(pRight.wx, pRight.wy)
  ctx.lineTo(pRight.wx, pRight.wy - heightPx)
  ctx.lineTo(pBottom.wx, pBottom.wy - heightPx)
  ctx.closePath()
  ctx.fillStyle = palette.right
  ctx.fill()

  // 顶面
  ctx.beginPath()
  ctx.moveTo(pTop.wx, pTop.wy - heightPx)
  ctx.lineTo(pRight.wx, pRight.wy - heightPx)
  ctx.lineTo(pBottom.wx, pBottom.wy - heightPx)
  ctx.lineTo(pLeft.wx, pLeft.wy - heightPx)
  ctx.closePath()
  ctx.fillStyle = palette.top
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'
  ctx.lineWidth = 2
  ctx.stroke()

  // 简洁标签
  const labelX = (pTop.wx + pBottom.wx) / 2
  const labelY = (pTop.wy + pBottom.wy) / 2 - heightPx
  ctx.save()
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'
  ctx.fillText((f.name || f.furnitureType || '家具').slice(0, 4), labelX, labelY)
  ctx.restore()

  return {
    minX: Math.min(pLeft.wx, pTop.wx),
    minY: pTop.wy - heightPx - 12,
    maxX: Math.max(pRight.wx, pBottom.wx),
    maxY: pBottom.wy,
  }
}

function getZoneCellTint(gx: number, gy: number): string {
  const r = roomRect.value
  if (gx >= r.x && gx < r.x + 3 && gy >= r.y && gy < r.y + 2)
    return 'rgba(99, 102, 241, 0.24)' // 学艺区
  if (gx >= r.x && gx < r.x + 3 && gy >= r.y + 2)
    return 'rgba(249, 115, 22, 0.20)' // 厨房
  if (gx === r.x + 3)
    return 'rgba(234, 179, 8, 0.24)' // 出餐区
  return 'rgba(16, 185, 129, 0.12)' // 大厅
}

async function drawScene() {
  if (collapsed.value)
    return
  await nextTick()
  const canvas = canvasRef.value
  if (!canvas)
    return
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return

  const currentSeq = ++drawSeq
  const cat = catalog.value
  const r = roomRect.value
  const furnitures = placedFurnitures.value

  // 预收集需要加载的官方贴图 URL
  const urlsToLoad = new Set<string>()
  const assets = cat?.map?.assets || {}
  if (assets.background)
    urlsToLoad.add(assets.background)
  if (assets.shadow1x1)
    urlsToLoad.add(assets.shadow1x1)
  if (assets.wallTop)
    urlsToLoad.add(assets.wallTop)
  if (assets.baseboardBottom)
    urlsToLoad.add(assets.baseboardBottom)
  if (assets.baseboardTop)
    urlsToLoad.add(assets.baseboardTop)

  // 默认地板与墙纸皮肤（若玩家已装扮自定义地板/墙纸皮肤则优先使用）
  const customFloor = furnitures.find(f => f.placeLayer === 4 || f.itemId === 18040001)
  const customWall = furnitures.find(f => f.placeLayer === 2 || f.itemId === 18050001)
  const floorSkinId = (customFloor && resolveSkinId(customFloor)) || '180400010001'
  const wallSkinId = (customWall && resolveSkinId(customWall)) || '180500010001'
  const floorSkin = cat?.skins?.[floorSkinId] || cat?.skins?.['180400010001']
  const wallSkin = cat?.skins?.[wallSkinId] || cat?.skins?.['180500010001']
  const floorPart = floorSkin?.variants?.[0]?.body || null
  const wallPartNE = wallSkin?.variants?.find(v => v.dirs.includes(1))?.body || wallSkin?.variants?.[0]?.body || null
  const wallPartNW = wallSkin?.variants?.find(v => v.dirs.includes(2))?.body || wallPartNE
  if (floorPart?.url)
    urlsToLoad.add(floorPart.url)
  if (wallPartNE?.url)
    urlsToLoad.add(wallPartNE.url)
  if (wallPartNW?.url)
    urlsToLoad.add(wallPartNW.url)

  // 检查玩家是否放置了自定义地板/墙纸覆盖，并收集全部已摆家具贴图
  const resolvedList = furnitures.map((f) => {
    const sid = resolveSkinId(f)
    const skin = sid ? (cat?.skins?.[sid] || null) : null
    const variant = skin ? pickSkinVariant(skin, f.direction || 1) : null
    if (variant?.body?.url)
      urlsToLoad.add(variant.body.url)
    for (const p of variant?.parts || []) {
      if (p.url)
        urlsToLoad.add(p.url)
    }
    return { furniture: f, skinId: sid, skin, variant }
  })

  await Promise.all([...urlsToLoad].map(url => loadImage(url)))
  if (currentSeq !== drawSeq)
    return

  // 开始渲染
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H)

  // 温暖背景底色
  const bgGrad = ctx.createLinearGradient(0, 0, 0, CANVAS_H)
  bgGrad.addColorStop(0, '#dff1e5')
  bgGrad.addColorStop(0.5, '#cde6d2')
  bgGrad.addColorStop(1, '#b8d8be')
  ctx.fillStyle = bgGrad
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

  const { scale, offsetX, offsetY } = viewTransform.value
  ctx.save()
  ctx.translate(offsetX, offsetY)
  ctx.scale(scale, scale)

  // 0. 官方外景背景图（按 RSTRestaurantMap 官方锚点对齐）
  const bgImg = assets.background ? imageCache.get(assets.background) : null
  if (bgImg) {
    ctx.drawImage(bgImg, -2500, -1700, 5000, 5000)
  }

  // 1. 室内地板外框厚度底托（营造立体台基）
  const baseThickness = 36
  const pFTop = gridToWorld(r.x - 0.5, r.y - 0.5)
  const pFRight = gridToWorld(r.x + r.cols - 0.5, r.y - 0.5)
  const pFBottom = gridToWorld(r.x + r.cols - 0.5, r.y + r.rows - 0.5)
  const pFLeft = gridToWorld(r.x - 0.5, r.y + r.rows - 0.5)

  // 台基左前边
  ctx.beginPath()
  ctx.moveTo(pFLeft.wx, pFLeft.wy)
  ctx.lineTo(pFBottom.wx, pFBottom.wy)
  ctx.lineTo(pFBottom.wx, pFBottom.wy + baseThickness)
  ctx.lineTo(pFLeft.wx, pFLeft.wy + baseThickness)
  ctx.closePath()
  ctx.fillStyle = '#8b684c'
  ctx.fill()

  // 台基右前边
  ctx.beginPath()
  ctx.moveTo(pFBottom.wx, pFBottom.wy)
  ctx.lineTo(pFRight.wx, pFRight.wy)
  ctx.lineTo(pFRight.wx, pFRight.wy + baseThickness)
  ctx.lineTo(pFBottom.wx, pFBottom.wy + baseThickness)
  ctx.closePath()
  ctx.fillStyle = '#705139'
  ctx.fill()

  // 2. 地板砖（官方 floor_0001.png 或兜底格纹）
  const floorImg = floorPart?.url ? imageCache.get(floorPart.url) : null
  for (let gx = r.x; gx < r.x + r.cols; gx += 1) {
    for (let gy = r.y; gy < r.y + r.rows; gy += 1) {
      if (floorImg && floorPart) {
        drawCocosSprite(ctx, floorImg, gx, gy, floorPart.anchor, floorPart.offset, false)
      }
      else {
        const alt = (gx + gy) % 2 === 0 ? '#f3e3c6' : '#ebd7b5'
        drawIsoDiamond(ctx, gx, gy, 1, 1, alt, 'rgba(139, 104, 76, 0.16)', 1.5)
      }
      if (showZones.value) {
        drawIsoDiamond(ctx, gx, gy, 1, 1, getZoneCellTint(gx, gy), 'rgba(255,255,255,0.28)', 1.5)
      }
    }
  }

  // 区域轮廓与中文水印（仅开启「区域网格」时显示）
  if (showZones.value) {
    const zoneLabels = [
      { text: '学艺区', gx: r.x + 1, gy: r.y + 0.5, color: '#4338ca' },
      { text: '厨房', gx: r.x + 1, gy: r.y + Math.min(6, r.rows - 2), color: '#c2410c' },
      { text: '出餐区', gx: r.x + 3, gy: r.y + Math.floor(r.rows / 2), color: '#a16207' },
      { text: '大厅', gx: r.x + Math.floor((r.cols + 4) / 2), gy: r.y + Math.floor(r.rows / 2), color: '#047857' },
    ]
    ctx.save()
    ctx.font = 'bold 42px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const zl of zoneLabels) {
      const p = gridToWorld(zl.gx, zl.gy)
      ctx.fillStyle = 'rgba(255,255,255,0.75)'
      ctx.fillText(zl.text, p.wx + 2, p.wy + 2)
      ctx.fillStyle = zl.color
      ctx.fillText(zl.text, p.wx, p.wy)
    }
    ctx.restore()
  }

  // 3. 东北墙 (y = r.y - 1) & 西北墙 (x = r.x - 1)
  const wallImgNE = wallPartNE?.url ? imageCache.get(wallPartNE.url) : null
  const wallImgNW = wallPartNW?.url ? imageCache.get(wallPartNW.url) : null

  for (let gx = r.x; gx < r.x + r.cols; gx += 1) {
    if (wallImgNE && wallPartNE) {
      drawCocosSprite(ctx, wallImgNE, gx, r.y - 1, wallPartNE.anchor, wallPartNE.offset, !!wallPartNE.flipX)
    }
  }
  for (let gy = r.y; gy < r.y + r.rows; gy += 1) {
    if (wallImgNW && wallPartNW) {
      drawCocosSprite(ctx, wallImgNW, r.x - 1, gy, wallPartNW.anchor, wallPartNW.offset, !!wallPartNW.flipX)
    }
  }

  // 墙角顶部封口线（柔和衔接东北墙与西北墙）
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(pFTop.wx, pFTop.wy - 350)
  ctx.lineTo(pFRight.wx, pFRight.wy - 350)
  ctx.moveTo(pFTop.wx, pFTop.wy - 350)
  ctx.lineTo(pFLeft.wx, pFLeft.wy - 350)
  ctx.strokeStyle = 'rgba(120, 88, 60, 0.35)'
  ctx.lineWidth = 6
  ctx.stroke()
  ctx.restore()

  // 4. 分层绘制已摆放家具（跳过基础地板/墙纸，先墙饰/门 -> 地毯 -> 立面家具）
  const nextHitBoxes: HitBox[] = []
  const shadow1x1Img = assets.shadow1x1 ? imageCache.get(assets.shadow1x1) : null

  const wallMounted = resolvedList.filter(item =>
    item.furniture.placeLayer === 3 || item.furniture.zoneId === 105 || item.furniture.zoneId === 106,
  ).filter(item => item.furniture.placeLayer !== 2 && item.furniture.placeLayer !== 4)

  const rugs = resolvedList.filter(item => item.furniture.placeLayer === 5)

  const standing = resolvedList.filter(item =>
    item.furniture.placeLayer !== 2
    && item.furniture.placeLayer !== 3
    && item.furniture.placeLayer !== 4
    && item.furniture.placeLayer !== 5
    && item.furniture.zoneId !== 105
    && item.furniture.zoneId !== 106,
  )

  const renderGroup = (
    group: typeof resolvedList,
    withShadow: boolean,
  ) => {
    const sorted = [...group].sort((a, b) => {
      const [aw, ah] = getRotatedFootprint(a.furniture, a.skin)
      const [bw, bh] = getRotatedFootprint(b.furniture, b.skin)
      const depthA = a.furniture.positionX + a.furniture.positionY + (aw + ah - 2) * 0.5
      const depthB = b.furniture.positionX + b.furniture.positionY + (bw + bh - 2) * 0.5
      if (depthA !== depthB)
        return depthA - depthB
      return a.furniture.positionX - b.furniture.positionX
    })

    for (const entry of sorted) {
      const { furniture: f, skin, variant } = entry
      const [spanX, spanY] = getRotatedFootprint(f, skin)
      const isSelected = selectedFurniture.value?.instanceId === f.instanceId
      const isHovered = hoveredInstanceId.value === f.instanceId

      // 选中/悬停/待购规划底座高亮
      if (isSelected || isHovered || f.isPlannedPurchase) {
        drawIsoDiamond(
          ctx,
          f.positionX,
          f.positionY,
          spanX,
          spanY,
          isSelected
            ? 'rgba(59, 130, 246, 0.28)'
            : (f.isPlannedPurchase ? 'rgba(16, 185, 129, 0.30)' : 'rgba(245, 158, 11, 0.22)'),
          isSelected ? '#2563eb' : (f.isPlannedPurchase ? '#059669' : '#f59e0b'),
          4,
        )
      }

      // 柔和地面投影
      if (withShadow && shadow1x1Img) {
        ctx.save()
        ctx.globalAlpha = 0.45
        for (let dx = 0; dx < spanX; dx += 1) {
          for (let dy = 0; dy < spanY; dy += 1) {
            drawCocosSprite(ctx, shadow1x1Img, f.positionX + dx, f.positionY + dy, [0.5, 0.5], [0, 0], false)
          }
        }
        ctx.restore()
      }

      let bounds: { minX: number, minY: number, maxX: number, maxY: number } | null = null
      const mergeBounds = (b: { minX: number, minY: number, maxX: number, maxY: number }) => {
        if (!bounds) {
          bounds = { ...b }
        }
        else {
          bounds.minX = Math.min(bounds.minX, b.minX)
          bounds.minY = Math.min(bounds.minY, b.minY)
          bounds.maxX = Math.max(bounds.maxX, b.maxX)
          bounds.maxY = Math.max(bounds.maxY, b.maxY)
        }
      }

      const rawFootprint: [number, number] = skin?.footprint || [f.width || 1, f.height || 1]
      const drawPart = (part: VisualSpritePart) => {
        const img = part.url ? imageCache.get(part.url) : null
        if (!img)
          return false
        const [oxCell, oyCell] = resolvePartCellOffset(part.cell || [0, 0], rawFootprint, f.direction || 1)
        const b = drawCocosSprite(
          ctx,
          img,
          f.positionX + oxCell,
          f.positionY + oyCell,
          part.anchor || [0.5, 0.5],
          part.offset || [0, 0],
          !!part.flipX,
        )
        mergeBounds(b)
        return true
      }

      let drewAny = false
      if (variant) {
        const backParts = (variant.parts || []).filter(p => p.layer !== 'front')
        const frontParts = (variant.parts || []).filter(p => p.layer === 'front')
        for (const p of backParts) {
          if (drawPart(p))
            drewAny = true
        }
        if (variant.body && drawPart(variant.body))
          drewAny = true
        for (const p of frontParts) {
          if (drawPart(p))
            drewAny = true
        }
      }

      if (!drewAny) {
        mergeBounds(drawFallbackIsoBlock(ctx, f, spanX, spanY))
      }

      if (bounds) {
        const b: { minX: number, minY: number, maxX: number, maxY: number } = bounds
        const tl = worldToCanvas(b.minX, b.minY)
        const br = worldToCanvas(b.maxX, b.maxY)
        nextHitBoxes.push({
          furniture: f,
          minX: tl.x,
          minY: tl.y,
          maxX: br.x,
          maxY: br.y,
          centerX: (tl.x + br.x) / 2,
          centerY: (tl.y + br.y) / 2,
          depth: f.positionX + f.positionY + (spanX + spanY - 2) * 0.5,
        })
      }
    }
  }

  renderGroup(wallMounted, false)
  renderGroup(rugs, false)
  renderGroup(standing, true)

  ctx.restore()
  hitBoxes.value = nextHitBoxes
}

// ─── 动态叠加层锚点计算（出餐菜品、员工、偷师者、垃圾/社交道具） ───
const dishOverlays = computed(() => {
  const slots: RestaurantDishSlotView[] = [
    ...(props.data?.dishSlots?.main || []),
    ...(props.data?.dishSlots?.side || []),
  ].filter(s => s.unlocked)

  if (!slots.length)
    return []

  const counters = placedFurnitures.value
    .filter(f => f.zoneId === 103 || f.itemId === 18030001 || f.furnitureType === '出餐台')
    .sort((a, b) => a.positionY - b.positionY)

  const r = roomRect.value
  return slots.map((slot, idx) => {
    const counter = counters[idx]
    const gx = counter ? counter.positionX : (r.x + 3)
    const gy = counter ? counter.positionY : (r.y + 1 + idx * 2)
    const pos = gridToPercent(gx, gy, -125)
    return { slot, ...pos }
  })
})

const staffOverlays = computed(() => {
  const staffs = props.data?.staffs || []
  if (!staffs.length)
    return []
  const r = roomRect.value
  const stoves = placedFurnitures.value.filter(f => f.itemId === 18020001 || f.furnitureType === '灶台')
  const tables = placedFurnitures.value.filter(f => f.itemId === 18010001 || f.furnitureType === '桌椅')
  const doors = placedFurnitures.value.filter(f => f.itemId === 18060001 || f.furnitureType === '门')

  let cookIdx = 0
  let waiterIdx = 0
  let guardIdx = 0

  return staffs.map((member) => {
    let gx = r.x + 5
    let gy = r.y + 4
    if (member.job === 1) {
      const stove = stoves[cookIdx % Math.max(1, stoves.length)]
      gx = stove ? stove.positionX + 0.6 : r.x + 1
      gy = stove ? stove.positionY : r.y + 3 + cookIdx * 2
      cookIdx += 1
    }
    else if (member.job === 3) {
      const door = doors[0]
      gx = door ? door.positionX + 0.5 : r.x + 5
      gy = door ? door.positionY + 1.5 : r.y + 1 + guardIdx
      guardIdx += 1
    }
    else {
      const table = tables[waiterIdx % Math.max(1, tables.length)]
      gx = table ? table.positionX + 0.8 : r.x + 6 + (waiterIdx % 3) * 2
      gy = table ? table.positionY + 0.5 : r.y + 4 + waiterIdx * 2
      waiterIdx += 1
    }
    const pos = gridToPercent(gx, gy, -150)
    return { member, ...pos }
  })
})

const learnerOverlays = computed(() => {
  const learners = props.data?.learners || []
  if (!learners.length)
    return []
  const r = roomRect.value
  const studyDesks = placedFurnitures.value.filter(f => f.itemId === 18070001 || f.furnitureType === '学艺台')
  const evictableIds = new Set((props.data?.study?.evictableLearners || []).map(l => l.dispatchId))

  return learners.map((learner, idx) => {
    const desk = studyDesks[idx % Math.max(1, studyDesks.length)]
    const gx = desk ? desk.positionX : r.x + 1 + (idx % 2)
    const gy = desk ? desk.positionY : r.y + Math.floor(idx / 2)
    const pos = gridToPercent(gx, gy, -145)
    return {
      learner,
      evictable: evictableIds.has(learner.dispatchId),
      ...pos,
    }
  })
})

const cleanableOverlays = computed(() => {
  const r = roomRect.value
  const items: Array<{ key: string, kind: 'trash' | 'social', label: string, left: string, top: string, visible: boolean }> = []
  const trashes = props.data?.social?.trashes || []
  const socialItems = props.data?.social?.socialItems || []

  trashes.forEach((t, idx) => {
    // 协议中垃圾不带坐标，稳定分布在大厅空位便于点击清理
    const gx = r.x + 5 + ((t.trashId + idx * 3) % Math.max(4, r.cols - 6))
    const gy = r.y + 2 + ((t.trashId * 2 + idx * 2) % Math.max(4, r.rows - 4))
    const pos = gridToPercent(gx, gy, -40)
    items.push({
      key: `trash-${t.trashId}`,
      kind: 'trash',
      label: '垃圾',
      ...pos,
    })
  })

  socialItems.forEach((s, idx) => {
    const gx = s.x >= r.x && s.x < r.x + r.cols ? s.x : (r.x + 6 + (idx * 2) % 4)
    const gy = s.y >= r.y && s.y < r.y + r.rows ? s.y : (r.y + 3 + (idx * 2) % 4)
    const pos = gridToPercent(gx, gy, -55)
    items.push({
      key: `social-${s.instanceId}`,
      kind: 'social',
      label: s.name || '社交道具',
      ...pos,
    })
  })

  return items
})

// ─── 画布交互（点击家具选中 / 滚轮与拖拽缩放平移） ───
function getCanvasCoordsFromEvent(ev: PointerEvent) {
  const canvas = canvasRef.value
  if (!canvas)
    return { x: 0, y: 0 }
  const rect = canvas.getBoundingClientRect()
  return {
    x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_W,
    y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_H,
  }
}

function hitTestFurniture(cx: number, cy: number): RestaurantPlacedFurnitureView | null {
  // 逆序命中（靠前的家具优先被点中）
  for (let i = hitBoxes.value.length - 1; i >= 0; i -= 1) {
    const box = hitBoxes.value[i]
    if (box && cx >= box.minX && cx <= box.maxX && cy >= box.minY && cy <= box.maxY)
      return box.furniture
  }
  return null
}

function handlePointerDown(ev: PointerEvent) {
  if (ev.button !== 0)
    return
  dragging.value = true
  dragMoved = false
  dragStartX = ev.clientX
  dragStartY = ev.clientY
  dragOrigPanX = panX.value
  dragOrigPanY = panY.value
}

function handlePointerMove(ev: PointerEvent) {
  if (dragging.value) {
    const dx = ev.clientX - dragStartX
    const dy = ev.clientY - dragStartY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4)
      dragMoved = true
    if (dragMoved) {
      const rect = canvasRef.value?.getBoundingClientRect()
      const ratioX = CANVAS_W / Math.max(1, rect?.width || CANVAS_W)
      const ratioY = CANVAS_H / Math.max(1, rect?.height || CANVAS_H)
      panX.value = Math.max(-700, Math.min(700, dragOrigPanX + dx * ratioX))
      panY.value = Math.max(-500, Math.min(500, dragOrigPanY + dy * ratioY))
    }
    return
  }

  const { x, y } = getCanvasCoordsFromEvent(ev)
  const hit = hitTestFurniture(x, y)
  const nextId = hit ? hit.instanceId : null
  if (nextId !== hoveredInstanceId.value)
    hoveredInstanceId.value = nextId
}

function handlePointerUp(ev: PointerEvent) {
  const wasMoved = dragMoved
  dragging.value = false
  dragMoved = false
  if (wasMoved)
    return

  const { x, y } = getCanvasCoordsFromEvent(ev)
  const hit = hitTestFurniture(x, y)
  if (hit) {
    selectedFurniture.value = selectedFurniture.value?.instanceId === hit.instanceId ? null : hit
  }
  else {
    selectedFurniture.value = null
  }
}

function handlePointerLeave() {
  dragging.value = false
  hoveredInstanceId.value = null
}

function adjustZoom(delta: number) {
  zoom.value = Number(Math.max(0.75, Math.min(2.0, zoom.value + delta)).toFixed(2))
}

function resetCamera() {
  zoom.value = 1
  panX.value = 0
  panY.value = 0
}

function handleKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape')
    selectedFurniture.value = null
}

watch(
  [() => props.data, () => props.previewFurnitures, catalog, collapsed, showZones, zoom, panX, panY, hoveredInstanceId, selectedFurniture],
  () => {
    drawScene()
  },
  { deep: true, flush: 'post' },
)

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  catalog.value = await loadCatalogOnce()
  await drawScene()
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="panel-frame overflow-hidden">
    <!-- 顶部实景控制栏 -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-2.5">
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="inline-flex items-center gap-1.5 text-sm text-[var(--theme-text)] font-semibold">
          <span class="i-carbon-store text-[var(--theme-primary)]" />
          餐厅 2.5D 实景预览
        </span>
        <span class="rounded-full bg-emerald-500/12 px-2 py-0.5 text-emerald-700 font-medium tabular-nums dark:text-emerald-300">
          {{ roomRect.cols }}×{{ roomRect.rows }} 格
        </span>
        <span class="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent-ink)] tabular-nums">
          家具 {{ placedFurnitures.length }} 件
        </span>
        <span v-if="data.layout?.name" class="text-[var(--muted-text)]">
          方案：{{ data.layout.name }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        <button
          type="button"
          class="min-h-9 rounded-lg px-2.5 py-1.5 font-medium transition-colors"
          :class="showZones
            ? 'bg-[var(--theme-primary)] text-white shadow-sm'
            : 'bg-[var(--glass-inset)] text-[var(--text-secondary)] hover:text-[var(--theme-text)]'"
          :aria-pressed="showZones"
          @click="showZones = !showZones"
        >
          区域网格
        </button>
        <button
          type="button"
          class="min-h-9 rounded-lg px-2.5 py-1.5 font-medium transition-colors"
          :class="showOverlays
            ? 'bg-[var(--theme-primary)] text-white shadow-sm'
            : 'bg-[var(--glass-inset)] text-[var(--text-secondary)] hover:text-[var(--theme-text)]'"
          :aria-pressed="showOverlays"
          @click="showOverlays = !showOverlays"
        >
          状态气泡
        </button>
        <div class="flex items-center overflow-hidden border border-[var(--surface-border)] rounded-lg bg-[var(--glass-inset)]">
          <button
            type="button"
            class="min-h-9 px-2.5 py-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--theme-text)]"
            title="缩小画布"
            aria-label="缩小画布"
            @click="adjustZoom(-0.2)"
          >
            -
          </button>
          <button
            type="button"
            class="min-h-9 border-x border-[var(--surface-border)] px-2.5 py-1.5 text-[var(--theme-text)] font-medium tabular-nums transition-colors hover:bg-[var(--accent-soft)]"
            title="重置视角"
            aria-label="重置画布视角"
            @click="resetCamera"
          >
            {{ Math.round(zoom * 100) }}%
          </button>
          <button
            type="button"
            class="min-h-9 px-2.5 py-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--theme-text)]"
            title="放大画布"
            aria-label="放大画布"
            @click="adjustZoom(0.2)"
          >
            +
          </button>
        </div>
        <button
          type="button"
          class="min-h-9 rounded-lg bg-[var(--glass-inset)] px-2.5 py-1.5 text-[var(--text-secondary)] font-medium transition-colors hover:text-[var(--theme-text)]"
          @click="collapsed = !collapsed"
        >
          {{ collapsed ? '展开画面' : '收起' }}
        </button>
      </div>
    </div>

    <!-- 2.5D 画布与交互叠加层 -->
    <div v-if="!collapsed" class="relative">
      <div class="restaurant-stage relative select-none overflow-hidden bg-[#cce5d1] dark:bg-[#1f3128]">
        <canvas
          ref="canvasRef"
          :width="CANVAS_W"
          :height="CANVAS_H"
          class="block h-auto w-full"
          :class="dragging ? 'cursor-grabbing' : (hoveredInstanceId ? 'cursor-pointer' : 'cursor-grab')"
          @pointerdown="handlePointerDown"
          @pointermove="handlePointerMove"
          @pointerup="handlePointerUp"
          @pointerleave="handlePointerLeave"
        />

        <!-- 方案预演横幅（仅预演模式显示） -->
        <div
          v-if="isPreviewMode"
          class="absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2 border border-amber-300 rounded-lg bg-amber-50/95 px-3 py-1.5 text-xs text-amber-900 shadow-md"
        >
          <span class="font-semibold">正在预览新方案：{{ previewLabel || '官方模板重排' }}</span>
          <span class="text-[11px] text-emerald-700">（绿色高亮底框 = 待购新家具）</span>
          <button
            type="button"
            class="rounded bg-amber-200/90 px-2 py-0.5 text-[11px] text-amber-900 font-medium hover:bg-amber-300"
            @click="emit('exitPreview')"
          >
            关闭预览
          </button>
        </div>

        <!-- 实时营业气泡层 -->
        <div v-if="showOverlays && !isPreviewMode" class="pointer-events-none absolute inset-0 overflow-hidden">
          <!-- 1. 出餐台菜品库存气泡 -->
          <button
            v-for="item in dishOverlays"
            v-show="item.visible"
            :key="`dish-${item.slot.slotType}-${item.slot.slotId}`"
            type="button"
            class="pointer-events-auto absolute flex items-center gap-1.5 border rounded-full px-2 py-0.5 text-[11px] shadow-md transition-transform hover:scale-105"
            :class="item.slot.soldOut
              ? 'border-rose-400 bg-rose-50/95 text-rose-700'
              : (item.slot.lowStock
                ? 'border-amber-400 bg-amber-50/95 text-amber-800'
                : 'border-white/90 bg-white/95 text-gray-800')"
            :style="{ left: item.left, top: item.top, transform: 'translate(-50%, -50%)' }"
            :title="`${item.slot.dishName || '未上架'} (${item.slot.remaining}/${item.slot.capacity})，点击补菜或管理菜谱`"
            @click.stop="item.slot.soldOut || item.slot.lowStock ? emit('restock') : emit('openTab', 'recipes')"
          >
            <img
              v-if="item.slot.dishImage"
              :src="item.slot.dishImage"
              :alt="item.slot.dishName || '菜品'"
              class="h-6 w-6 rounded-full object-contain"
            >
            <span v-else class="i-carbon-restaurant text-amber-500" />
            <div class="text-left leading-tight">
              <div class="max-w-[76px] truncate font-semibold">
                {{ item.slot.dishName || '未上架' }}
              </div>
              <div class="flex items-center gap-1 text-[10px] tabular-nums">
                <span v-if="item.slot.soldOut" class="text-rose-600 font-bold">售罄</span>
                <span v-else>{{ item.slot.remaining }}/{{ item.slot.capacity }}</span>
              </div>
            </div>
          </button>

          <!-- 2. 在岗员工气泡 -->
          <button
            v-for="item in staffOverlays"
            v-show="item.visible"
            :key="`staff-${item.member.staffId}-${item.member.employmentId}`"
            type="button"
            class="pointer-events-auto absolute flex items-center gap-1 border border-sky-300/90 rounded-full bg-sky-50/95 px-2 py-0.5 text-[11px] text-sky-900 shadow-sm transition-transform hover:scale-105"
            :style="{ left: item.left, top: item.top, transform: 'translate(-50%, -50%)' }"
            @click.stop="emit('openTab', 'staff')"
          >
            <span class="i-carbon-user-avatar-filled text-sky-600" />
            <span class="font-medium">{{ item.member.jobLabel }}</span>
            <span class="max-w-[60px] truncate text-sky-700">{{ item.member.name }}</span>
          </button>

          <!-- 3. 来访学艺 / 偷师气泡 -->
          <button
            v-for="item in learnerOverlays"
            v-show="item.visible"
            :key="`learner-${item.learner.dispatchId}`"
            type="button"
            class="pointer-events-auto absolute flex items-center gap-1 border rounded-full px-2 py-0.5 text-[11px] shadow-md transition-transform hover:scale-105"
            :class="item.evictable
              ? 'border-orange-400 bg-orange-50/95 text-orange-800'
              : 'border-indigo-300 bg-indigo-50/95 text-indigo-800'"
            :style="{ left: item.left, top: item.top, transform: 'translate(-50%, -50%)' }"
            :title="item.evictable ? '点击立即驱逐偷师者并收学费' : '正在保护期内学艺，点击查看学艺页'"
            @click.stop="item.evictable ? emit('evict') : emit('openTab', 'study')"
          >
            <span class="i-carbon-education" />
            <span class="max-w-[68px] truncate font-medium">{{ item.learner.name }}</span>
            <span v-if="item.evictable" class="rounded bg-orange-600 px-1 text-[10px] text-white">驱逐</span>
          </button>

          <!-- 4. 地上待清理垃圾与社交道具（直接点击清理） -->
          <button
            v-for="item in cleanableOverlays"
            v-show="item.visible"
            :key="item.key"
            type="button"
            class="pointer-events-auto absolute flex items-center gap-1 border border-rose-400 rounded-full bg-rose-50/95 px-2.5 py-1 text-[11px] text-rose-700 font-semibold shadow-md transition-transform hover:scale-105"
            :style="{ left: item.left, top: item.top, transform: 'translate(-50%, -50%)' }"
            title="点击立即清理"
            @click.stop="emit('clean')"
          >
            <span :class="item.kind === 'trash' ? 'i-carbon-trash-can' : 'i-carbon-gift'" />
            <span>{{ item.label }} · 点此清理</span>
          </button>
        </div>

        <!-- 左下角操作提示条 -->
        <div class="pointer-events-none absolute bottom-2 left-2 rounded-lg bg-black/65 px-2.5 py-1 text-[11px] text-white/95">
          拖拽平移 · 点击任意家具查看详情/升级 · 点击垃圾或售罄菜品直接处理
        </div>

        <!-- 尚未拉取到家具布局时的温和提示 -->
        <div
          v-if="!placedFurnitures.length"
          class="pointer-events-none absolute right-3 top-3 rounded-lg bg-amber-900/85 px-2.5 py-1 text-[11px] text-amber-100"
        >
          当前布局暂无家具坐标数据（点击右上角「刷新」重新拉取）
        </div>
      </div>

      <!-- 选中家具详情浮层（桌面右下悬浮，移动端顺排在画布下方避免遮挡） -->
      <div
        v-if="selectedFurniture"
        class="ui-subtle-panel m-3 p-3.5 text-xs sm:glass-panel sm:absolute sm:bottom-3 sm:right-3 sm:z-20 sm:m-0 sm:w-72"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-sm text-[var(--theme-text)] font-semibold">
              {{ selectedFurniture.name || `家具 #${selectedFurniture.itemId}` }}
            </div>
            <div class="mt-0.5 text-[var(--muted-text)] tabular-nums">
              Lv.{{ selectedFurniture.level || 1 }} · {{ selectedFurniture.zoneName || `区域 #${selectedFurniture.zoneId}` }} · ({{ selectedFurniture.positionX }}, {{ selectedFurniture.positionY }})
            </div>
          </div>
          <button
            type="button"
            class="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-[var(--muted-text)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--theme-text)]"
            aria-label="关闭家具详情"
            @click="selectedFurniture = null"
          >
            <span class="i-carbon-close text-base" />
          </button>
        </div>

        <div v-if="selectedFurniture.buffs && selectedFurniture.buffs.length" class="mt-2.5 border-t border-[var(--surface-border)] pt-2 space-y-1">
          <div
            v-for="(buff, idx) in selectedFurniture.buffs"
            :key="idx"
            class="flex items-center justify-between text-emerald-700 dark:text-emerald-300"
          >
            <span>{{ buff.typeLabel }}</span>
            <span class="font-medium tabular-nums">+{{ buff.effectValue }}</span>
          </div>
        </div>

        <div class="mt-3 flex items-center gap-2">
          <BaseButton
            v-if="selectedFurniture.instanceId > 0"
            size="sm"
            variant="primary"
            class="flex-1"
            :loading="operating"
            @click="emit('upgradeFurniture', selectedFurniture.instanceId, selectedFurniture.name || '家具')"
          >
            升级家具
          </BaseButton>
          <BaseButton
            size="sm"
            variant="secondary"
            @click="emit('openTab', 'build')"
          >
            装修页
          </BaseButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.restaurant-stage {
  aspect-ratio: 1440 / 820;
  max-height: 540px;
  width: 100%;
}
</style>
