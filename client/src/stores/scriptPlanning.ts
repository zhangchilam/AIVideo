import { defineStore } from 'pinia'
import { ref } from 'vue'

export type ScriptPlanningStatus = 'idle' | 'streaming' | 'completed' | 'error'
export type ScriptPlanningStepStatus = 'pending' | 'active' | 'completed'
export type ScriptPlanningImageStatus = 'submitting' | 'generating' | 'done' | 'failed'
export type ScriptPlanningRole = {
  角色名称?: string
  角色配音?: string
  角色提示词?: string
  角色费名?: string
  [key: string]: unknown
}
export type ScriptPlanningScene = {
  场景名称?: string
  场景提示词?: string
  [key: string]: unknown
}
export type ScriptPlanningShot = {
  分镜序号?: string
  画面描述?: string
  配音角色?: string
  台词内容?: string
  角色场景?: string[]
  图生视频提示词?: string
  [key: string]: unknown
}
export type ScriptPlanningPlan = {
  剧本需求?: string
  视觉风格?: {
    风格名称?: string
    风格描述?: string
    [key: string]: unknown
  }
  角色列表?: ScriptPlanningRole[]
  场景列表?: ScriptPlanningScene[]
  分镜列表?: ScriptPlanningShot[]
  旁白音色?: string
  [key: string]: unknown
}
export type ScriptPlanningDocument = {
  项目名称?: string
  策划文档?: ScriptPlanningPlan
  [key: string]: unknown
}

export const useScriptPlanningStore = defineStore('scriptPlanning', () => {
  const projectId = ref('')
  const versionId = ref('')
  const versionNo = ref(0)
  const projectStatus = ref<'creating' | 'generating' | 'completed' | 'failed' | ''>('')
  const versions = ref<{ id: string; version_no: number; status: string; change_type: string; created_at?: string }[]>([])

  const runId = ref('')
  const projectName = ref('')
  const rawText = ref('')
  const planningDoc = ref<ScriptPlanningDocument | null>(null)
  const status = ref<ScriptPlanningStatus>('idle')
  const errorMessage = ref('')
  const roleImages = ref<{ id: number; name: string; status: ScriptPlanningImageStatus; imageUrl?: string; taskId?: string; error?: string }[]>([])
  const sceneImages = ref<{ id: number; name: string; status: ScriptPlanningImageStatus; imageUrl?: string; taskId?: string; error?: string }[]>([])
  const steps = ref<{ step: number; text: string; status: ScriptPlanningStepStatus }[]>([
    { step: 1, text: '正在设计剧集视觉风格', status: 'pending' },
    { step: 2, text: '正在构建角色形象', status: 'pending' },
    { step: 3, text: '正在提炼场景画面', status: 'pending' },
    { step: 4, text: '现在将故事转化为具体的镜头语言', status: 'pending' }
  ])

  const reset = () => {
    projectId.value = ''
    versionId.value = ''
    versionNo.value = 0
    projectStatus.value = ''
    versions.value = []
    runId.value = ''
    projectName.value = ''
    rawText.value = ''
    planningDoc.value = null
    status.value = 'idle'
    errorMessage.value = ''
    roleImages.value = []
    sceneImages.value = []
    steps.value = [
      { step: 1, text: '正在设计剧集视觉风格', status: 'pending' },
      { step: 2, text: '正在构建角色形象', status: 'pending' },
      { step: 3, text: '正在提炼场景画面', status: 'pending' },
      { step: 4, text: '现在将故事转化为具体的镜头语言', status: 'pending' }
    ]
  }

  const applyProgress = (payload: any) => {
    const step = Number(payload?.step || 0)
    const statusText = String(payload?.status || '')
    if (!step || step < 1 || step > 4) return
    if (statusText !== 'in_progress' && statusText !== 'done') return
    for (const s of steps.value) {
      if (s.step < step) s.status = 'completed'
    }
    const target = steps.value.find(s => s.step === step)
    if (!target) return
    if (statusText === 'in_progress') {
      target.status = 'active'
      for (const s of steps.value) {
        if (s.step > step && s.status !== 'completed') s.status = 'pending'
      }
    } else {
      target.status = 'completed'
      const next = steps.value.find(s => s.step === step + 1)
      if (next && next.status !== 'completed') next.status = 'active'
    }
  }

  const applyImage = (payload: any) => {
    const scope = String(payload?.scope || payload?.kind || '')
    const id = Number(payload?.item_id || 0)
    const name = String(payload?.name || '')
    const status = String(payload?.status || '') as ScriptPlanningImageStatus
    const taskId = typeof payload?.task_id === 'string' ? payload.task_id : ''
    const imageUrl = typeof payload?.resolved_url === 'string' && payload.resolved_url.trim()
      ? payload.resolved_url
      : (typeof payload?.image_url === 'string' ? payload.image_url : '')
    const error = typeof payload?.error === 'string' ? payload.error : ''
    if ((scope !== 'role' && scope !== 'scene') || !id || id < 1) return
    if (!['submitting', 'generating', 'done', 'failed'].includes(status)) return

    const list = scope === 'role' ? roleImages : sceneImages
    const idx = list.value.findIndex(x => x.id === id)
    const next = {
      id,
      name: name || (idx >= 0 ? (list.value[idx]?.name || '') : ''),
      status,
      ...(taskId ? { taskId } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(error ? { error } : {})
    }
    if (idx >= 0) {
      const copy = list.value.slice()
      copy[idx] = { ...copy[idx], ...next }
      list.value = copy
    } else {
      list.value = [...list.value, next].sort((a, b) => a.id - b.id)
    }
  }

  const applyDocDerivedProgress = (doc: ScriptPlanningDocument | null) => {
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : null
    if (!plan) return
    const hasStyle = !!(plan?.视觉风格 && (String(plan?.视觉风格?.风格名称 || '').trim() || String(plan?.视觉风格?.风格描述 || '').trim()))
    const hasRoles = Array.isArray(plan?.角色列表) && plan.角色列表.length > 0
    const hasScenes = Array.isArray(plan?.场景列表) && plan.场景列表.length > 0
    const hasShots = Array.isArray(plan?.分镜列表) && plan.分镜列表.length > 0

    const s1 = steps.value.find(s => s.step === 1)
    const s2 = steps.value.find(s => s.step === 2)
    const s3 = steps.value.find(s => s.step === 3)
    const s4 = steps.value.find(s => s.step === 4)
    if (!s1 || !s2 || !s3 || !s4) return

    if (hasStyle) s1.status = 'completed'
    if (hasStyle && hasRoles) s2.status = 'completed'
    if (hasStyle && hasRoles && hasScenes) s3.status = 'completed'
    if (hasStyle && hasRoles && hasScenes && hasShots) s4.status = 'completed'

    const firstIncomplete = steps.value.find(s => s.status !== 'completed')
    for (const s of steps.value) {
      if (s.status === 'completed') continue
      s.status = firstIncomplete && s.step === firstIncomplete.step ? 'active' : 'pending'
    }
  }

  return {
    projectId,
    versionId,
    versionNo,
    projectStatus,
    versions,
    runId,
    projectName,
    rawText,
    planningDoc,
    status,
    errorMessage,
    roleImages,
    sceneImages,
    steps,
    reset,
    applyDocDerivedProgress,
    applyProgress,
    applyImage
  }
})
