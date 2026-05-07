import { createRouter, createWebHistory } from 'vue-router'
import Home from '../views/Home.vue'
import Auth from '../views/Auth.vue'
import AdminLogin from '../views/AdminLogin.vue'
import Script from '../views/Script.vue'
import Editor from '../views/Editor.vue'
import Assets from '../views/Assets.vue'
import AdminLayout from '../views/admin/AdminLayout.vue'
import UserManagement from '../views/admin/UserManagement.vue'
import StyleManagement from '../views/admin/StyleManagement.vue'
import PromptManagement from '../views/admin/PromptManagement.vue'
import ImageGenConfigRole from '../views/admin/ImageGenConfigRole.vue'
import ImageGenConfigStoryboard from '../views/admin/ImageGenConfigStoryboard.vue'
import AudioSpeakerManagement from '../views/admin/AudioSpeakerManagement.vue'
import VideoGenConfigStoryboard from '../views/admin/VideoGenConfigStoryboard.vue'
import { getStoredToken } from '../utils/authStorage'
import { getStoredAdminToken } from '../utils/adminStorage'

const routes = [
  {
    path: '/',
    name: 'Home',
    component: Home
  },
  {
    path: '/auth',
    name: 'Auth',
    component: Auth
  },
  {
    path: '/admin/login',
    name: 'AdminLogin',
    component: AdminLogin
  },
  {
    path: '/assets',
    name: 'Assets',
    component: Assets,
    meta: { requiresAuth: true }
  },
  {
    path: '/script',
    name: 'Script',
    component: Script,
    meta: { requiresAuth: true }
  },
  {
    path: '/editor',
    name: 'Editor',
    component: Editor,
    meta: { requiresAuth: true }
  },
  {
    path: '/admin',
    name: 'Admin',
    component: AdminLayout,
    redirect: '/admin/users',
    children: [
      {
        path: 'users',
        name: 'UserManagement',
        component: UserManagement
      },
      {
        path: 'styles',
        name: 'StyleManagement',
        component: StyleManagement
      },
      {
        path: 'prompts',
        name: 'PromptManagement',
        component: PromptManagement
      },
      {
        path: 'image-gen-config-role',
        name: 'ImageGenConfigRole',
        component: ImageGenConfigRole
      },
      {
        path: 'image-gen-config-storyboard',
        name: 'ImageGenConfigStoryboard',
        component: ImageGenConfigStoryboard
      },
      {
        path: 'audio-speakers',
        name: 'AudioSpeakerManagement',
        component: AudioSpeakerManagement
      },
      {
        path: 'video-gen-config-storyboard',
        name: 'VideoGenConfigStoryboard',
        component: VideoGenConfigStoryboard
      }
    ]
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

router.beforeEach((to) => {
  const isLoggedIn = Boolean(getStoredToken())
  const isAdminLoggedIn = Boolean(getStoredAdminToken())

  if (to.path.startsWith('/admin')) {
    if (to.path === '/admin/login' && isAdminLoggedIn) return { path: '/admin' }
    if (to.path !== '/admin/login' && !isAdminLoggedIn) return { path: '/admin/login' }
  }

  if (to.path === '/auth' && isLoggedIn) return { path: '/' }
  if ((to.meta as any)?.requiresAuth && !isLoggedIn) return { path: '/auth' }
  return true
})

export default router
