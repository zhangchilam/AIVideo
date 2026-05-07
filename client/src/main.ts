import { createApp } from 'vue'
import './style.css'
import './styles/main.scss'
import App from './App.vue'
import router from './router'
import pinia from './store'
import 'element-plus/theme-chalk/dark/css-vars.css'

const app = createApp(App)

app.use(pinia)
app.use(router)

app.mount('#app')
