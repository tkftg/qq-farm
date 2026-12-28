<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import ToolPanel from './ToolPanel.vue'
import { itemText, usePanel, when } from './usePanel'

const panel = usePanel()
const { data, load, request, change, run } = panel
const tabs = { estate: '区域与设施', city: '主城商店', rank: '动物体重榜' }
const tab = ref<keyof typeof tabs>('estate')
const animals = ref<{ label: string, value: string }[]>([])
const animal = ref('')
const x = ref(0)
const y = ref(0)
const rotation = ref(0)
const amount = ref(1)
const detail = ref<any>()
const speed = computed(() => data.value?.speed || data.value?.city?.speed_up)
const cells = computed(() => data.value?.cells || [])
const startX = computed(() => Math.min(...cells.value.map((c: any) => c.x)))
const startY = computed(() => Math.min(...cells.value.map((c: any) => c.y)))
const regions = computed(() => data.value?.regions?.filter((r: any) => r.status >= 3) || [])
const status = ['未知', '空地', '已占用', '未相邻', '材料不足', '未开放', '可解锁', '解锁中', '待确认']
const sale = ['未开放', '购买', '等级不足', '已达上限', '余额不足']
async function refresh() {
  detail.value = null
  amount.value = 1
  if (tab.value === 'rank' && !animal.value) {
    await load('animals', {}, true)
    if (!Array.isArray(data.value))
      return
    animals.value = data.value.map(a => ({ label: a.name, value: a.id }))
    animal.value = animals.value[0]?.value || ''
    if (!animal.value)
      return
  }
  await load(tab.value, tab.value === 'rank' ? { id: animal.value } : {}, true)
}
function position(f: any, moving: boolean) {
  const params = { id: moving ? f.instance_id : f.inst_id, x: x.value, y: y.value, rotation: rotation.value }
  change(`将 ${f.name} ${moving ? '移动' : '摆放'}到 (${x.value}, ${y.value})，方向 ${rotation.value}？`, moving ? 'move' : 'place', params, refresh)
}
function accelerate(target: { id?: string, region?: number }) {
  const item = speed.value.item_id
  const itemLabel = speed.value.item_name || `加速道具 #${item}`
  change(`使用 ${itemLabel} × ${amount.value}，最多加速 ${amount.value * speed.value.secs_per_item} 秒？`, 'speedUp', { ...target, item, count: amount.value }, refresh)
}
function inspect(id: string) {
  run(async () => {
    detail.value = { ...await request('building', { id }), id }
  })
}
onMounted(refresh)
</script>

<template>
  <ToolPanel :panel="panel" title="牧场家园" hint="点击地图选择目标坐标。摆放结果由游戏校验设施占地、相邻区域与方向。" @refresh="refresh">
    <div class="tool-actions">
      <button v-for="(title, key) in tabs" :key="key" class="tool-btn" :aria-pressed="tab === key" @click="tab = key; refresh()">
        {{ title }}
      </button>
      <BaseSelect v-if="tab === 'rank' && animals.length" :model-value="animal" :options="animals" class="w-44" @update:model-value="animal = String($event); refresh()" />
    </div>
    <div v-if="speed && Number(speed.item_id)" class="tool-row">
      <span>{{ speed.item_name || `加速道具 #${speed.item_id}` }} · 剩余 {{ speed.own_count }} 个 · 每个 {{ speed.secs_per_item }} 秒</span>
      <label>用量 <input v-model.number="amount" type="number" min="1" :max="speed.own_count"></label>
    </div>
    <template v-if="data && !Array.isArray(data)">
      <template v-if="tab === 'estate'">
        <p>区域 {{ data.used }} / {{ data.quota }} · {{ data.width }} × {{ data.height }} 格</p>
        <div v-if="cells.length" class="overflow-auto rounded-xl bg-blue-500/5 p-4">
          <div class="grid mx-auto w-max gap-1">
            <button
              v-for="c in cells" :key="`${c.x}-${c.y}`" class="cell" :style="{ gridColumn: c.x - startX + 1, gridRow: c.y - startY + 1 }"
              :title="`(${c.x}, ${c.y}) · ${status[c.status]}`" :aria-pressed="x === c.x && y === c.y" :data-state="c.status" @click="x = c.x; y = c.y"
            >
              {{ c.region || '·' }}
            </button>
          </div>
        </div>
        <div class="tool-actions">
          <label>横坐标 <input v-model.number="x" type="number" min="0"></label>
          <label>纵坐标 <input v-model.number="y" type="number" min="0"></label>
          <label>方向 <input v-model.number="rotation" type="number" min="0" max="3"></label>
          <span class="tool-note">数字为区域编号，绿色为空地，蓝色为已占用。</span>
        </div>
        <h4>已摆放 · {{ data.facilities.length }}</h4>
        <div class="tool-grid">
          <div v-for="f in data.facilities" :key="f.instance_id" class="tool-row">
            <div>
              <strong>{{ f.name }} · Lv.{{ f.level }}</strong>
              <p class="tool-note">
                位置 ({{ f.position_x }}, {{ f.position_y }}) · {{ f.width }} × {{ f.height }} · 方向 {{ f.rotation }}
              </p>
              <p v-if="detail?.id === f.instance_id">
                容量 {{ detail.capacity }} · 升级消耗 {{ itemText(detail.cost) || '无' }}
              </p>
              <p v-if="f.upgrade_end_time">
                升级至 {{ when(f.upgrade_end_time) }}
              </p>
            </div>
            <div class="tool-actions">
              <button class="tool-btn" @click="inspect(f.instance_id)">
                详情
              </button>
              <button class="tool-btn" @click="position(f, true)">
                移动
              </button>
              <button class="tool-btn danger" @click="change(`确认拆除位于 (${f.position_x}, ${f.position_y}) 的 ${f.name}？`, 'remove', { id: f.instance_id }, refresh)">
                拆除
              </button>
            </div>
          </div>
        </div>
        <h4>建筑仓库 · {{ data.inventory.length }}</h4>
        <div class="tool-grid">
          <div v-for="f in data.inventory" :key="f.inst_id" class="tool-row">
            <span>{{ f.name }} · Lv.{{ f.level }}</span>
            <button v-if="f.is_new" class="tool-btn" @click="change('标为已查看？', 'knownBuildings', { ids: [f.inst_id] }, refresh)">
              已查看
            </button>
            <button class="tool-btn" @click="position(f, false)">
              摆放
            </button>
          </div>
        </div>
        <h4 v-if="regions.length">
          区域扩建
        </h4>
        <div class="tool-grid">
          <div v-for="r in regions" :key="r.id" class="tool-row">
            <div>
              区域 {{ r.id }} · {{ status[r.status] }}
              <p class="tool-note">
                {{ r.end ? when(r.end) : itemText(r.cost) }} {{ r.seconds ? `${r.seconds} 秒` : '' }}
              </p>
            </div>
            <button v-if="r.status === 6" class="tool-btn" @click="change(`解锁区域 ${r.id}？消耗 ${itemText(r.cost) || '无'}`, 'unlockRegion', { region: r.id, quote: r.quote }, refresh)">
              解锁
            </button>
            <button v-if="r.status === 7 && speed" class="tool-btn" :disabled="!(amount > 0 && amount <= Number(speed.own_count))" @click="accelerate({ region: r.id })">
              加速
            </button>
            <button v-if="r.status === 8" class="tool-btn" @click="change('确认完成解锁？', 'completeRegion', { region: r.id }, refresh)">
              完成解锁
            </button>
          </div>
        </div>
      </template>
      <template v-if="tab === 'city'">
        <div v-if="data.city" class="tool-row">
          <div>
            <strong>{{ data.city.name }} · Lv.{{ data.city.level }}</strong><p class="tool-note">
              区域上限 {{ data.city.region_open_quota }} · 升级消耗 {{ itemText(data.city.upgrade_cost) || '无' }}
            </p>
          </div>
          <button v-if="data.city.upgrade?.end_time * 1000 > Date.now() && speed" class="tool-btn" :disabled="!(amount > 0 && amount <= Number(speed.own_count))" @click="accelerate({ id: data.city.upgrade.inst_id })">
            加速主城升级
          </button>
        </div>
        <div v-for="f in data.upgrading" :key="f.id" class="tool-row">
          {{ f.name }} · {{ when(f.end) }}
          <button class="tool-btn" :disabled="!speed || !(amount > 0 && amount <= Number(speed.own_count))" @click="accelerate({ id: f.id })">
            加速建筑升级
          </button>
        </div>
        <div class="tool-grid">
          <div v-for="g in data.goods" :key="g.goods_id" class="tool-row">
            <div>
              <strong>{{ g.name || `#${g.facility_id}` }}</strong> · {{ g.built_count }} / {{ g.max_count || '不限' }}
              <p class="tool-note">
                主城 Lv.{{ g.main_city_level }} · {{ itemText(g.cost) || '免费' }}
              </p>
            </div>
            <button v-if="g.is_new" class="tool-btn" @click="change('标为已查看？', 'knownGoods', { ids: [g.goods_id] }, refresh)">
              已查看
            </button>
            <button class="tool-btn" :disabled="g.state !== 1" @click="change(`购买 ${g.name}？消耗 ${itemText(g.cost) || '无'}`, 'buyBuilding', { id: g.goods_id, quote: g.quote }, refresh)">
              {{ sale[g.state] || '未开放' }}
            </button>
          </div>
        </div>
        <p v-if="!data.goods.length" class="tool-empty">
          暂无可售建筑
        </p>
      </template>
      <template v-if="tab === 'rank'">
        <p v-if="!data.groups.length" class="tool-empty">
          暂无排名
        </p>
        <div v-for="g in data.groups" :key="g.animal_id" class="space-y-2">
          <h4>{{ g.name }}</h4>
          <p v-if="!g.items.length" class="tool-empty">
            暂无排名
          </p>
          <div v-for="row in g.items" :key="`${row.rank}-${row.player?.gid}`" class="tool-row">
            <span>#{{ row.rank }} · {{ row.player?.name || '匿名玩家' }} {{ row.is_self ? '（我）' : '' }}</span>
            <strong>{{ (row.weight_x10 / 10).toFixed(1) }} kg</strong>
          </div>
        </div>
      </template>
    </template>
  </ToolPanel>
</template>

<style scoped>
.cell {
  border-radius: 6px;
  width: 28px;
  height: 28px;
  font-size: 12px;
  background: color-mix(in srgb, currentColor 8%, transparent);
}
.cell[data-state='1'] {
  background: rgb(16 185 129 / 25%);
}
.cell[data-state='2'] {
  background: rgb(37 99 235 / 25%);
}
.cell[aria-pressed='true'],
.cell:hover {
  outline: 2px solid #2563eb;
}
</style>
