<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { usePanel, when } from './usePanel'

const panel = usePanel()
const { data, load, change } = panel
const frames = ref(false)
const set = ref<Record<string, string>>({})
const rows = computed<any[]>(() => (frames.value ? data.value : data.value?.skins) || [])
const ids = computed(() => Object.values(set.value))
function refresh() {
  set.value = {}
  return load(frames.value ? 'frameList' : 'dress', {}, true)
}
function toggle(row: any) {
  if (set.value[row.skin_type] === row.id)
    delete set.value[row.skin_type]
  else set.value[row.skin_type] = row.id
}
onMounted(refresh)
</script>

<template>
  <ToolPanel :panel="panel" title="装扮" @refresh="refresh">
    <div class="tool-actions">
      <button v-for="(name, i) in ['农场皮肤', '头像框']" :key="name" class="tool-btn" :aria-pressed="frames === !!i" @click="frames = !!i; refresh()">
        {{ name }}
      </button>
      <button v-if="!frames" class="tool-btn" :disabled="!ids.length" @click="change(`一键穿戴选中的 ${ids.length} 件皮肤？`, 'equipSet', { ids }, refresh)">
        穿戴组合 · {{ ids.length }}
      </button>
    </div>
    <template v-if="data">
      <p v-if="!frames" class="tool-note">
        同部位选一件加入组合。已拥有 {{ data.parts.length }} 个部件。
      </p>
      <div v-if="!frames && data.effects.length" class="tool-actions">
        <button v-for="effect in data.effects" :key="`${effect.set_id}-${effect.effect_type}`" class="tool-btn" :aria-pressed="effect.is_active" :disabled="!Number(effect.set_id)" @click="change('切换套装效果？', 'setEffect', { id: effect.set_id, effect: effect.effect_type, enabled: !effect.is_active }, refresh)">
          套装 #{{ effect.set_id }} · 效果 {{ effect.effect_type }} {{ effect.is_active ? '已开启' : '已关闭' }}
        </button>
      </div>
      <div v-if="!frames && data.environment" class="tool-actions">
        <span>农场环境</span>
        <button v-for="(name, i) in ['自动', '白天', '夜晚']" :key="name" class="tool-btn" :aria-pressed="data.environment.mode === i + 1" :disabled="data.environment.mode === i + 1" @click="change(`将农场环境切换为${name}？`, 'setEnvironment', { setId: data.environment.setId, mode: i + 1 }, refresh)">
          {{ name }}
        </button>
      </div>
      <details v-if="!frames && data.parts.length">
        <summary class="cursor-pointer">
          装饰部件 · {{ data.parts.length }}
        </summary>
        <div class="tool-grid mt-4">
          <div v-for="part in data.parts" :key="part.id" class="tool-row">
            {{ part.name }}
            <button class="tool-btn" @click="change('确认更换装饰部件？', 'equipPart', { id: part.id, remove: part.equipped }, refresh)">
              {{ part.equipped ? '卸下' : '穿戴' }}
            </button>
          </div>
        </div>
      </details>
      <div class="tool-grid">
        <div v-for="x in rows" :key="x.id" class="tool-row">
          <img v-if="x.image" :src="x.image" alt="" class="h-12 w-12 object-contain">
          <div>
            <strong>{{ x.name }}</strong> {{ x.equipped ? ' · 使用中' : '' }}
            <p class="tool-note">
              类型 {{ x.skin_type ?? x.type }} · {{ Number(x.expire_time) > 0 ? `${when(x.expire_time)} 到期` : '长期' }}
            </p>
          </div>
          <div class="tool-actions">
            <button v-if="frames" class="tool-btn" @click="change(`${x.equipped ? '卸下' : '佩戴'} ${x.name}？`, 'frameEquip', { id: x.id, remove: x.equipped, previous: x.previous }, refresh)">
              {{ x.equipped ? '卸下' : '佩戴' }}
            </button>
            <template v-else>
              <button class="tool-btn" :disabled="x.equipped" @click="change(`穿戴 ${x.name}？`, 'equipSkin', { id: x.id, type: x.skin_type }, refresh)">
                穿戴
              </button>
              <button class="tool-btn" :aria-pressed="set[x.skin_type] === x.id" @click="toggle(x)">
                {{ set[x.skin_type] === x.id ? '移出组合' : '加入组合' }}
              </button>
            </template>
            <button v-if="x.is_new" class="tool-btn" @click="change('标为已查看？', frames ? 'frameSeen' : 'skinSeen', { ids: [x.id] }, refresh)">
              已查看
            </button>
          </div>
        </div>
      </div>
      <p v-if="!rows.length" class="tool-empty">
        暂无可用装扮
      </p>
    </template>
  </ToolPanel>
</template>
