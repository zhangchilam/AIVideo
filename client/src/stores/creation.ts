import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useCreationStore = defineStore('creation', () => {
  const inspiration = ref('')
  const currentStyle = ref<string | number>('')
  const uploadedFile = ref<any>(null)
  const inheritedProject = ref<any>(null)

  const setCreationData = (data: {
    inspiration: string
    style: string | number
    file: any
    project: any
  }) => {
    inspiration.value = data.inspiration
    currentStyle.value = data.style
    uploadedFile.value = data.file
    inheritedProject.value = data.project
  }

  return {
    inspiration,
    currentStyle,
    uploadedFile,
    inheritedProject,
    setCreationData
  }
})
