<template>
  <div class="audio-speaker-management">
    <div class="page-header">
      <h2>音频管理</h2>
      <div class="actions">
        <button class="add-btn" @click="handleAddRow">新增一行</button>
        <button class="save-btn" :disabled="saving || loading" @click="handleSaveAll">
          {{ saving ? '保存中...' : '保存全部' }}
        </button>
      </div>
    </div>

    <div class="table-container" v-if="!loading">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>配音模型</th>
            <th>音色ID</th>
            <th>音色名称</th>
            <th>性别</th>
            <th>年龄</th>
            <th>语言</th>
            <th>特点</th>
            <th>情绪</th>
            <th>描述</th>
            <th>排序</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.local_id">
            <td>{{ row.id || '-' }}</td>
            <td><input v-model.trim="row.resource_id" placeholder="ResourceID" /></td>
            <td><input v-model.trim="row.voice_type" placeholder="VoiceType" /></td>
            <td><input v-model.trim="row.name" placeholder="例如：甜美少女" /></td>
            <td><input v-model.trim="row.gender" placeholder="例如：女" /></td>
            <td><input v-model.trim="row.age" placeholder="例如：青年" /></td>
            <td><input v-model.trim="row.language" placeholder="例如：中文" /></td>
            <td><input v-model.trim="row.features" placeholder="例如：温柔、治愈" /></td>
            <td><input v-model.trim="row.emotions" placeholder="例如：开心、生气" /></td>
            <td><input v-model.trim="row.description" placeholder="可选" /></td>
            <td>
              <input
                type="number"
                :value="row.sort_order"
                @input="row.sort_order = normalizeSortOrder(($event.target as HTMLInputElement).value)"
              />
            </td>
            <td>
              <div class="row-actions">
                <button class="line-btn" @click="handleFillRow(row)" :disabled="fillingRowId === row.local_id">获取</button>
                <button class="line-btn" @click="handleTogglePreview(row)" :disabled="!row.trial_url">
                  {{ previewingRowId === row.local_id ? '暂停' : '试听' }}
                </button>
                <button class="line-btn danger" @click="handleDeleteRow(row)">删除</button>
              </div>
            </td>
          </tr>
          <tr v-if="rows.length === 0">
            <td colspan="12" class="empty">暂无音频数据，请点击“新增一行”开始配置</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="loading" v-else>加载中...</div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import axios from '../../utils/request'

type EmotionOption = {
  label: string;
  value: string;
}

type AudioSpeakerRow = {
  local_id: string;
  id?: number;
  resource_id: string;
  voice_type: string;
  name: string;
  gender: string;
  age: string;
  language: string;
  features: string;
  emotions: string;
  emotion_options: EmotionOption[];
  description: string;
  trial_url: string;
  avatar: string;
  sort_order: number;
}

const rows = ref<AudioSpeakerRow[]>([])
const loading = ref(false)
const saving = ref(false)
const fillingRowId = ref('')
const deletedIds = ref<number[]>([])
const previewingRowId = ref('')
const previewAudio = ref<HTMLAudioElement | null>(null)

const newLocalId = () => `tmp_${Date.now()}_${Math.random().toString(16).slice(2)}`

const normalizeSortOrder = (value: unknown) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(999999, Math.trunc(n)))
}

const normalizeEmotionText = (value: unknown) => {
  if (Array.isArray(value)) {
    return value
      .map(item => String(item || '').trim())
      .filter(Boolean)
      .join('、')
  }
  const text = String(value || '').trim()
  if (!text) return ''
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed = JSON.parse(text)
      if (Array.isArray(parsed)) {
        return parsed
          .map(item => String(item || '').trim())
          .filter(Boolean)
          .join('、')
      }
    } catch {
    }
  }
  return text
    .split(/[、,，/|;；\n]/)
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .join('、')
}

const normalizeEmotionOptions = (value: unknown) => {
  const fromArray = (arr: any[]) => {
    const next = arr.map(item => {
      if (typeof item === 'string') {
        const v = String(item || '').trim()
        return { label: v, value: v }
      }
      const label = String(item?.label ?? item?.Label ?? item?.value ?? item?.Value ?? '').trim()
      const val = String(item?.value ?? item?.Value ?? item?.label ?? item?.Label ?? '').trim()
      return { label, value: val }
    }).filter((item: EmotionOption) => !!item.label && !!item.value)
    const seen = new Set<string>()
    return next.filter(item => {
      if (seen.has(item.value)) return false
      seen.add(item.value)
      return true
    })
  }
  if (Array.isArray(value)) return fromArray(value)
  const text = String(value || '').trim()
  if (!text) return [] as EmotionOption[]
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed = JSON.parse(text)
      if (Array.isArray(parsed)) return fromArray(parsed)
    } catch {
    }
  }
  return normalizeEmotionText(text)
    .split(/[、,，/|;；\n]/)
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .map(item => ({ label: item, value: item }))
}

const stringifyEmotionLabels = (options: EmotionOption[]) => {
  return options.map(item => String(item.label || '').trim()).filter(Boolean).join('、')
}

const buildEmotionOptionsForSave = (row: AudioSpeakerRow) => {
  const labels = normalizeEmotionText(row.emotions)
    .split(/[、,，/|;；\n]/)
    .map(item => String(item || '').trim())
    .filter(Boolean)
  const baseOptions = normalizeEmotionOptions(row.emotion_options)
  const labelToOption = new Map<string, EmotionOption>()
  for (const item of baseOptions) {
    if (!item.label || !item.value) continue
    if (!labelToOption.has(item.label)) labelToOption.set(item.label, item)
  }
  return labels.map(label => labelToOption.get(label) || { label, value: label })
}

const normalizeRow = (item: any): AudioSpeakerRow => {
  const emotionOptions = normalizeEmotionOptions(item?.emotion_options || item?.emotions_json || item?.emotions)
  return {
    local_id: newLocalId(),
    id: Number(item?.id || 0) || undefined,
    resource_id: String(item?.resource_id || '').trim(),
    voice_type: String(item?.voice_type || '').trim(),
    name: String(item?.name || '').trim(),
    gender: String(item?.gender || '').trim(),
    age: String(item?.age || '').trim(),
    language: String(item?.language || '').trim(),
    features: String(item?.features || '').trim(),
    emotions: emotionOptions.length > 0 ? stringifyEmotionLabels(emotionOptions) : normalizeEmotionText(item?.emotions || item?.emotions_json),
    emotion_options: emotionOptions,
    description: String(item?.description || '').trim(),
    trial_url: String(item?.trial_url || '').trim(),
    avatar: String(item?.avatar || '').trim(),
    sort_order: normalizeSortOrder(item?.sort_order)
  }
}

const createEmptyRow = (): AudioSpeakerRow => ({
  local_id: newLocalId(),
  resource_id: '',
  voice_type: '',
  name: '',
  gender: '',
  age: '',
  language: '',
  features: '',
  emotions: '',
  emotion_options: [],
  description: '',
  trial_url: '',
  avatar: '',
  sort_order: 0
})

const toPayload = (row: AudioSpeakerRow) => {
  const emotionOptions = buildEmotionOptionsForSave(row)
  return {
    resource_id: String(row.resource_id || '').trim(),
    voice_type: String(row.voice_type || '').trim(),
    name: String(row.name || '').trim(),
    gender: String(row.gender || '').trim(),
    age: String(row.age || '').trim(),
    language: String(row.language || '').trim(),
    features: String(row.features || '').trim(),
    emotions: stringifyEmotionLabels(emotionOptions),
    emotion_options: emotionOptions,
    description: String(row.description || '').trim(),
    trial_url: String(row.trial_url || '').trim(),
    avatar: String(row.avatar || '').trim(),
    sort_order: normalizeSortOrder(row.sort_order)
  }
}

const stopPreview = () => {
  if (previewAudio.value) {
    previewAudio.value.pause()
    previewAudio.value.currentTime = 0
    previewAudio.value = null
  }
  previewingRowId.value = ''
}

const fetchRows = async () => {
  loading.value = true
  try {
    const resp = await axios.get('/api/admin/audio-speakers')
    const items = Array.isArray(resp?.data?.items) ? resp.data.items : []
    rows.value = items.map((item: any) => normalizeRow(item))
    deletedIds.value = []
  } finally {
    loading.value = false
  }
}

const handleAddRow = () => {
  rows.value.unshift(createEmptyRow())
}

const handleDeleteRow = (row: AudioSpeakerRow) => {
  if (previewingRowId.value === row.local_id) stopPreview()
  if (row.id) deletedIds.value.push(row.id)
  rows.value = rows.value.filter(item => item.local_id !== row.local_id)
}

const handleFillRow = async (row: AudioSpeakerRow) => {
  const resourceId = String(row.resource_id || '').trim()
  const voiceType = String(row.voice_type || '').trim()
  if (!resourceId || !voiceType) {
    alert('请先填写配音模型和音色ID')
    return
  }
  fillingRowId.value = row.local_id
  try {
    const resp = await axios.post('/api/admin/audio-speakers/fill-from-listspeakers', {
      resource_id: resourceId,
      voice_type: voiceType
    })
    const item = resp?.data?.item || {}
    row.name = String(item?.name || row.name || '').trim()
    row.gender = String(item?.gender || row.gender || '').trim()
    row.age = String(item?.age || row.age || '').trim()
    row.language = String(item?.language || row.language || '').trim()
    row.features = String(item?.features || row.features || '').trim()
    row.emotion_options = normalizeEmotionOptions(item?.emotion_options || item?.emotions_json || item?.emotions || row.emotion_options)
    row.emotions = row.emotion_options.length > 0 ? stringifyEmotionLabels(row.emotion_options) : normalizeEmotionText(row.emotions)
    row.description = String(item?.description || row.description || '').trim()
    row.trial_url = String(item?.trial_url || row.trial_url || '').trim()
    row.avatar = String(item?.avatar || row.avatar || '').trim()
    const mappingIssues = Array.isArray(resp?.data?.mapping_issues) ? resp.data.mapping_issues : []
    if (mappingIssues.length > 0) alert(`已回填，但有告警：${mappingIssues.join('；')}`)
  } catch (error: any) {
    const msg = String(error?.response?.data?.error || error?.message || '').trim()
    alert(msg || '获取音色信息失败')
  } finally {
    fillingRowId.value = ''
  }
}

const handleTogglePreview = async (row: AudioSpeakerRow) => {
  const trialUrl = String(row.trial_url || '').trim()
  if (!trialUrl) {
    alert('当前行暂无试听链接')
    return
  }
  if (previewingRowId.value === row.local_id) {
    stopPreview()
    return
  }
  stopPreview()
  const audio = new Audio(trialUrl)
  previewAudio.value = audio
  previewingRowId.value = row.local_id
  audio.onended = () => {
    if (previewingRowId.value === row.local_id) stopPreview()
  }
  audio.onerror = () => {
    if (previewingRowId.value === row.local_id) stopPreview()
    alert('试听播放失败，请检查试听URL是否可访问')
  }
  try {
    await audio.play()
  } catch {
    stopPreview()
    alert('浏览器阻止自动播放，请手动重试')
  }
}

const handleSaveAll = async () => {
  if (saving.value) return
  saving.value = true
  try {
    const deleteIds = Array.from(new Set(deletedIds.value.filter(id => Number.isFinite(id) && id > 0)))
    for (const id of deleteIds) {
      await axios.delete(`/api/admin/audio-speakers/${id}`)
    }

    for (const row of rows.value) {
      const payload = toPayload(row)
      if (row.id) {
        await axios.put(`/api/admin/audio-speakers/${row.id}`, payload)
      } else {
        await axios.post('/api/admin/audio-speakers', payload)
      }
    }
    await fetchRows()
    alert('保存成功')
  } catch (error: any) {
    const msg = String(error?.response?.data?.error || error?.message || '').trim()
    alert(msg || '保存失败，请检查字段后重试')
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  fetchRows().catch(error => {
    console.error('Fetch audio speaker rows failed:', error)
    loading.value = false
  })
})

onBeforeUnmount(() => {
  stopPreview()
})
</script>

<style scoped lang="scss">
.audio-speaker-management {
  .page-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 20px;

    h2 {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
    }

    .actions {
      display: flex;
      gap: 10px;
    }

    .add-btn,
    .save-btn {
      border: none;
      color: #fff;
      border-radius: 6px;
      padding: 8px 14px;
      cursor: pointer;
      font-weight: 500;
    }

    .add-btn {
      background: #606266;
    }

    .save-btn {
      background: #1890ff;
    }

    .save-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
  }

  .table-container {
    background: #fff;
    border-radius: 10px;
    padding: 14px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    min-width: 1500px;
  }

  th,
  td {
    border-bottom: 1px solid #f0f0f0;
    padding: 10px 8px;
    font-size: 13px;
    text-align: left;
    vertical-align: top;
  }

  th {
    background: #fafafa;
    color: #666;
    font-weight: 600;
  }

  input {
    width: 100%;
    border: 1px solid #dcdfe6;
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 13px;
    outline: none;
  }

  .row-actions {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .line-btn {
    border: 1px solid #dcdfe6;
    background: #fff;
    color: #333;
    border-radius: 4px;
    padding: 4px 8px;
    cursor: pointer;
    white-space: nowrap;
  }

  .line-btn:disabled {
    cursor: not-allowed;
    color: #999;
  }

  .line-btn.danger {
    color: #f56c6c;
    border-color: #fbc4c4;
  }

  .empty {
    text-align: center;
    color: #999;
    padding: 30px 0;
  }

  .loading {
    color: #666;
    padding: 16px 0;
  }
}
</style>
