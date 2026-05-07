# AIVideo - AI 短剧创作平台

基于 AI 的短剧剧本策划与分镜创作平台，支持从灵感输入到分镜图片/视频/配音的全流程自动化生成。

## 功能特性

- **AI 剧本策划** — 输入灵感或上传附件（PDF/DOCX/TXT/MD），AI 自动生成包含角色、场景、分镜的完整策划文档
- **分镜图片生成** — 基于即梦 AI 生图 4.0，自动为角色和场景生成配图
- **分镜视频生成** — 基于即梦 AI 视频生成 3.0 Pro，将分镜图片转化为视频
- **AI 语音合成** — 集成豆包 TTS，支持多角色多音色配音，含情感控制与 SSML 标记
- **智能对话编辑** — 分镜图片窗口内 AI 对话，支持局部修改与重新生成
- **分镜导出** — 支持合成完整视频或导出所有分镜素材
- **用户系统** — 注册/登录/JWT 鉴权，区分普通用户与管理员
- **后台管理** — 风格管理、Prompt 管理、生图配置、音色管理、用户管理

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | Vue 3 + TypeScript + Vite + Element Plus + Pinia + Vue Router |
| 后端 | Express 5 + TypeScript + MySQL |
| AI 模型 | 火山引擎 ARK（DeepSeek-V3）、即梦 AI（生图/视频）、豆包 TTS |
| 认证 | JWT Bearer Token |

## 项目结构

```
AIVideo/
├── client/                  # 前端（Vue 3）
│   ├── src/
│   │   ├── components/      # 组件
│   │   │   ├── auth/        # 登录/注册弹窗
│   │   │   └── script/      # 剧本相关组件
│   │   ├── views/           # 页面
│   │   │   └── admin/       # 后台管理页面
│   │   ├── stores/          # Pinia 状态管理
│   │   ├── utils/           # 工具函数（请求封装、Token 存储）
│   │   ├── router/          # 路由配置
│   │   └── styles/          # 全局样式
│   └── vite.config.ts
├── server/                  # 后端（Express）
│   ├── index.ts             # 主入口，API 路由
│   ├── db.ts                # 数据库连接与表初始化
│   ├── jimeng.ts            # 即梦 AI 生图/视频接口
│   ├── doubaoTts.ts         # 豆包 TTS 语音合成
│   ├── scripts/             # 辅助脚本
│   └── .env.example         # 环境变量模板
└── .gitignore
```

## 快速开始

### 前置要求

- Node.js >= 18
- MySQL >= 5.7
- FFmpeg（分镜视频导出时需要）

### 1. 克隆仓库

```bash
git clone https://github.com/zhangchilam/AIVideo.git
cd AIVideo
```

### 2. 配置环境变量

```bash
cp server/.env.example server/.env
```

编辑 `server/.env`，填入你的实际配置：

| 变量 | 说明 |
|------|------|
| `DB_HOST` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | MySQL 连接信息 |
| `JWT_SECRET` | JWT 签名密钥，生产环境务必修改 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 管理员初始账号，首次启动时自动创建 |
| `ARK_API_KEY` | 火山引擎 ARK API Key（DeepSeek 模型） |
| `JIMENG_ACCESS_KEY_ID` / `JIMENG_SECRET_ACCESS_KEY` | 即梦 AI 火山引擎访问密钥 |
| `VOLC_SPEAKER_ACCESS_KEY_ID` / `VOLC_SPEAKER_SECRET_ACCESS_KEY` | 火山引擎音色列表访问密钥 |
| `DOUBAO_TTS_APP_ID` / `DOUBAO_TTS_ACCESS_KEY` | 豆包 TTS 应用凭证 |
| `FFMPEG_BIN_DIR` | （可选）FFmpeg bin 目录路径 |

### 3. 安装依赖

```bash
cd server && npm install
cd ../client && npm install
```

### 4. 启动开发服务器

后端：

```bash
cd server
npm run dev
```

前端：

```bash
cd client
npm run dev
```

前端开发服务器默认代理 `/api` 和 `/uploads` 请求到后端 `localhost:3001`。

### 5. 构建生产版本

```bash
# 后端编译
cd server && npm run build

# 前端构建
cd client && npm run build
```

## API 概览

### 用户认证

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/register` | 用户注册 |
| POST | `/api/auth/login` | 用户登录 |
| GET | `/api/auth/me` | 获取当前用户信息 |

### 项目管理

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/projects` | 创建项目（支持附件上传） |
| GET | `/api/projects` | 获取项目列表 |
| GET | `/api/projects/:id` | 获取项目详情 |

### 分镜操作

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/projects/:id/agent-edit` | AI 对话编辑策划文档 |
| POST | `/api/projects/:id/storyboard/image` | 生成分镜图片 |
| POST | `/api/projects/:id/storyboard/audio` | 生成分镜配音 |
| POST | `/api/projects/:id/storyboard/video` | 生成分镜视频 |
| POST | `/api/projects/:id/storyboard/export` | 导出分镜视频/素材 |

### 后台管理

所有 `/api/admin/*` 接口需要管理员权限。

## 数据库

首次启动时，后端会自动创建所需的数据库表，包括：

- `users` — 用户表
- `projects` — 项目表
- `project_versions` — 项目版本表
- `project_media` — 项目媒体资源表
- `project_chat_messages` — 项目对话消息表
- `storyboard_image_window_messages` — 分镜图片窗口对话表
- `voice_speakers` / `audio_speaker_configs` — 音色管理表
- `styles` — 风格管理表
- `prompts` — Prompt 管理表
- `image_generation_configs` / `video_generation_configs` — 生成配置表

## License

MIT
