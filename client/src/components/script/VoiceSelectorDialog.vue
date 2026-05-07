<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="920px"
    class="voice-selector-dialog"
    :close-on-click-modal="false"
    @update:model-value="handleVisibleChange"
    @closed="emit('closed')"
  >
    <div class="voice-selector-body">
      <div class="voice-tabs">
        <span
          class="tab-item"
          :class="{ active: voiceTab === 'all' }"
          @click="voiceTab = 'all'"
        >所有音色</span>
        <span
          class="tab-item"
          :class="{ active: voiceTab === 'fav' }"
          @click="voiceTab = 'fav'"
        >收藏音色</span>
      </div>

      <div class="voice-filter-row">
        <div class="filter-item">
          <span class="filter-label">性别</span>
          <el-select v-model="voiceFilters.gender" size="small">
            <el-option
              v-for="item in genderOptions"
              :key="item"
              :label="item"
              :value="item"
            />
          </el-select>
        </div>
        <div class="filter-item">
          <span class="filter-label">年龄</span>
          <el-select v-model="voiceFilters.age" size="small">
            <el-option
              v-for="item in ageOptions"
              :key="item"
              :label="item"
              :value="item"
            />
          </el-select>
        </div>
        <div class="filter-item">
          <span class="filter-label">语言</span>
          <el-select v-model="voiceFilters.language" size="small">
            <el-option
              v-for="item in languageOptions"
              :key="item"
              :label="item"
              :value="item"
            />
          </el-select>
        </div>
        <div class="filter-item">
          <span class="filter-label">特点</span>
          <el-select v-model="voiceFilters.feature" size="small">
            <el-option
              v-for="item in featureOptions"
              :key="item"
              :label="item"
              :value="item"
            />
          </el-select>
        </div>
      </div>

      <div v-if="loading" class="voice-state">音色列表加载中...</div>
      <div v-else-if="loadError" class="voice-state error">
        <span>{{ loadError }}</span>
        <el-button size="small" type="primary" text @click="emit('refresh')">重试</el-button>
      </div>
      <div v-else-if="filteredVoices.length === 0" class="voice-state">
        {{ voiceTab === 'fav' ? '暂无收藏音色' : '暂无符合筛选条件的音色' }}
      </div>
      <div v-else class="voice-grid">
        <div
          v-for="voice in filteredVoices"
          :key="voice.id"
          class="voice-card"
          :class="{ active: selectedVoiceId === voice.id }"
          @click="emit('select', voice.id)"
        >
          <div class="voice-avatar">
            <el-image :src="voice.avatar || defaultVoiceAvatar" fit="cover" />
            <div
              class="play-overlay"
              :class="{ disabled: !!requestingVoiceId, requesting: requestingVoiceId === voice.id }"
              @click.stop="handlePreviewToggle(voice)"
            >
              <el-icon :class="{ 'is-loading': requestingVoiceId === voice.id }">
                <component :is="resolvePreviewIcon(voice.id)" />
              </el-icon>
            </div>
          </div>
          <div class="voice-info">
            <div class="voice-header">
              <span class="voice-name">{{ voice.name }}</span>
              <el-button
                size="small"
                text
                :disabled="!voice.trialUrl || !!requestingVoiceId"
                class="preview-action"
                @click.stop="handlePreviewToggle(voice)"
              >
                {{ requestingVoiceId === voice.id ? '请求中' : (previewingVoiceId === voice.id ? '暂停' : '试听') }}
              </el-button>
            </div>
            <div class="voice-tags">{{ voice.tags || '-' }}</div>
            <div class="voice-description">{{ voice.description || '-' }}</div>
            <div v-if="!voice.trialUrl" class="voice-unavailable">暂无试听</div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <span class="dialog-footer">
        <el-button class="cancel-btn" @click="emit('update:modelValue', false)">取消</el-button>
        <el-button type="primary" class="confirm-btn" @click="emit('confirm', selectedVoiceId)">选择音色</el-button>
      </span>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Loading, VideoPause, VideoPlay } from '@element-plus/icons-vue'

type VoiceItem = {
  id: string
  name: string
  avatar: string
  gender: string
  age: string
  language: string
  categories: string[]
  tags: string
  description: string
  trialUrl: string
}

const props = defineProps<{
  modelValue: boolean
  title?: string
  voices: VoiceItem[]
  loading: boolean
  loadError: string
  selectedVoiceId: string
  previewingVoiceId: string | null
  requestingVoiceId: string | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'refresh'): void
  (e: 'select', voiceId: string): void
  (e: 'toggle-preview', voice: VoiceItem): void
  (e: 'confirm', voiceId: string): void
  (e: 'closed'): void
}>()

const defaultVoiceAvatar = 'https://placehold.co/100x100/18181b/FFF?text=Voice'
const voiceTab = ref('all')
const voiceFilters = ref({
  gender: '全部',
  age: '全部',
  language: '全部',
  feature: '全部'
})

const uniqueOptionList = (list: string[]) => ['全部', ...Array.from(new Set(list.filter(v => String(v || '').trim())))]
const genderOptions = computed(() => uniqueOptionList(props.voices.map(v => v.gender)))
const ageOptions = computed(() => uniqueOptionList(props.voices.map(v => v.age)))
const languageOptions = computed(() => uniqueOptionList(props.voices.map(v => v.language)))
const featureOptions = computed(() => uniqueOptionList(props.voices.flatMap(v => v.categories)))

const filteredVoices = computed(() => {
  const base = voiceTab.value === 'fav' ? [] : props.voices
  return base.filter(voice => {
    const genderMatched = voiceFilters.value.gender === '全部' || voice.gender === voiceFilters.value.gender
    const ageMatched = voiceFilters.value.age === '全部' || voice.age === voiceFilters.value.age
    const languageMatched = voiceFilters.value.language === '全部' || voice.language === voiceFilters.value.language
    const featureMatched = voiceFilters.value.feature === '全部' || voice.categories.includes(voiceFilters.value.feature)
    return genderMatched && ageMatched && languageMatched && featureMatched
  })
})

const resolvePreviewIcon = (voiceId: string) => {
  if (props.requestingVoiceId === voiceId) return Loading
  return props.previewingVoiceId === voiceId ? VideoPause : VideoPlay
}

const handlePreviewToggle = (voice: VoiceItem) => {
  if (props.requestingVoiceId) return
  emit('toggle-preview', voice)
}

const resetFilters = () => {
  voiceTab.value = 'all'
  voiceFilters.value = { gender: '全部', age: '全部', language: '全部', feature: '全部' }
}

const handleVisibleChange = (value: boolean) => {
  emit('update:modelValue', value)
}

watch(
  () => props.modelValue,
  (visible) => {
    if (visible) resetFilters()
  }
)
</script>

<style scoped lang="scss">
:deep(.voice-selector-dialog) {
  background-color: #18181b !important;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  --el-dialog-bg-color: #18181b;

  .el-dialog__header {
    margin-right: 0;
    padding: 20px 24px 0;
    .el-dialog__title { color: #f1f5f9; font-size: 16px; }
    .el-dialog__headerbtn .el-dialog__close { color: #94a3b8; &:hover { color: #fff; } }
  }

  .el-dialog__body {
    padding: 0 24px 24px;
    color: #e2e8f0;
  }

  .el-dialog__footer {
    padding: 16px 24px 20px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }
}

.voice-selector-body {
  .voice-tabs {
    display: flex;
    gap: 24px;
    margin: 16px 0 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);

    .tab-item {
      padding-bottom: 12px;
      color: rgba(255, 255, 255, 0.6);
      cursor: pointer;
      position: relative;
      font-size: 14px;
      transition: color 0.2s;

      &:hover { color: rgba(255, 255, 255, 0.8); }

      &.active {
        color: #fff;
        font-weight: 500;

        &::after {
          content: '';
          position: absolute;
          bottom: -1px;
          left: 0;
          width: 100%;
          height: 2px;
          background: #fff;
        }
      }
    }
  }

  .voice-filter-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 16px;

    .filter-item {
      display: flex;
      align-items: center;
      gap: 8px;

      .filter-label {
        color: #94a3b8;
        font-size: 12px;
        width: 34px;
      }

      .el-select {
        flex: 1;
      }
    }
  }

  .voice-state {
    height: 280px;
    border: 1px dashed rgba(255, 255, 255, 0.12);
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #94a3b8;
    font-size: 14px;

    &.error {
      color: #fca5a5;
    }
  }

  .voice-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
    max-height: 460px;
    overflow-y: auto;
    padding: 4px;

    .voice-card {
      background: rgba(255, 255, 255, 0.05);
      border-radius: 8px;
      overflow: hidden;
      cursor: pointer;
      border: 1px solid transparent;
      transition: all 0.2s;
      display: flex;
      flex-direction: column;
      position: relative;

      &:hover {
        background: rgba(255, 255, 255, 0.08);
        transform: translateY(-2px);
        .voice-avatar .play-overlay { opacity: 1; }
      }

      &.active {
        border-color: #a78bfa;
        background: rgba(167, 139, 250, 0.1);
      }

      .voice-avatar {
        width: 100%;
        aspect-ratio: 16 / 11;
        position: relative;
        overflow: hidden;

        .el-image { width: 100%; height: 100%; display: block; }

        .play-overlay {
          position: absolute;
          right: 10px;
          bottom: 10px;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          opacity: 0;
          transition: opacity 0.2s;
          color: #fff;
          font-size: 24px;

          &.disabled {
            cursor: not-allowed;
          }

          &.requesting {
            opacity: 1;
          }
        }
      }

      .voice-info {
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;

        .voice-header {
          display: flex;
          justify-content: space-between;
          align-items: center;

          .voice-name {
            color: #fff;
            font-size: 14px;
            font-weight: 500;
            max-width: 120px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }

          .preview-action {
            color: #a78bfa;
            padding: 0;
          }
        }

        .voice-tags {
          color: #94a3b8;
          font-size: 12px;
          line-height: 1.4;
          min-height: 16px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .voice-description {
          color: #cbd5e1;
          font-size: 12px;
          line-height: 1.4;
          min-height: 16px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .voice-unavailable {
          color: #fca5a5;
          font-size: 12px;
        }
      }
    }
  }
}

.dialog-footer {
  width: 100%;
  display: flex;
  justify-content: flex-end;
  gap: 10px;

  .cancel-btn {
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.2);
    color: #fff;
    &:hover { border-color: #fff; }
  }

  .confirm-btn {
    background: #fff;
    color: #000;
    border: none;
    font-weight: 500;
    &:hover { opacity: 0.9; }
  }
}
</style>
