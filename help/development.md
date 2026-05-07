# 开发文档

本文档概述了项目结构以及代码库中每个文件的用途。

## 项目概览

本项目是一个基于Web的AI视频创作工具（“剧帮手”），由前端客户端和后端服务器组成。

```
./
 ├── client/          # 前端项目 (Vue 3 + Vite)
 ├── server/          # 后端项目 (Node.js + Express)
 └── help/            # 项目文档与设计资源
```

## 客户端 (前端)

位于 `client/` 目录。

### 目录结构

```
client/
 ├── public/          # 公共静态资源 (favicon等)
 ├── src/             # 源代码目录
 │   ├── assets/      # 模块资源 (SVG, Images)
 │   ├── components/  # Vue 组件
 │   │   ├── script/      # 剧本创作专用组件
 │   │   │   ├── ChatPanel.vue   # 剧本对话面板 (AI交互)
 │   │   │   └── ScriptPanel.vue # 剧本编辑面板 (内容展示与修改)
 │   │   └── Sidebar.vue  # 全局侧边栏导航
 │   ├── router/      # 路由配置
 │   │   └── index.ts     # 路由定义 (Home, Assets, Script, Editor)
 │   ├── store/       # 状态管理入口
 │   │   └── index.ts     # Pinia 实例配置
 │   ├── stores/      # 业务状态仓库 (Pinia Stores)
 │   │   └── creation.ts  # 创作流程状态管理
 │   ├── styles/      # 全局样式
 │   │   └── main.scss    # SCSS 变量与混合
 │   ├── utils/       # 工具函数
 │   │   └── request.ts   # Axios 请求封装 (API Service)
 │   ├── views/       # 页面视图
 │   │   ├── Assets.vue   # 资产管理页
 │   │   ├── Editor.vue   # 视频编辑器页 (核心功能)
 │   │   ├── Home.vue     # 首页 (落地页)
 │   │   └── Script.vue   # 剧本策划页
 │   ├── App.vue      # 应用根组件 (布局结构)
 │   ├── main.ts      # 应用入口 (Vue挂载, 全局插件注册)
 │   └── style.css    # 全局基础样式 (Reset)
 ├── index.html       # 入口 HTML 文件
 ├── package.json     # 前端依赖和脚本
 ├── tsconfig.json    # TypeScript 配置文件
 ├── vite.config.ts   # Vite 配置文件 (插件与构建设置)
 └── components.d.ts  # 自动生成的组件类型声明
```

## 服务器 (后端)

位于 `server/` 目录。

```
server/
 ├── package.json     # 后端依赖 (Express, MySQL2等)
 └── tsconfig.json    # 后端 TypeScript 配置
```

*(注：后端源代码文件如控制器、路由等目前尚未在代码库中)*

## 文档 (`help/`)

```
help/
 ├── UIExample/               # UI 设计参考图
 ├── dev_task_list.md         # 开发任务清单
 ├── development.md           # 本文件 (开发指南)
 ├── tech.md                  # 技术栈和架构详情
 └── 短剧制作网站PRD.md       # 产品需求文档
```
