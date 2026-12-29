# Atoms-Demo · AI 全栈应用生成与可视化工作台

一个可本地一键运行的 AI 原生全栈应用构建与可视化工作台，完整打通 **「架构规划（Planner）→ 多文件编码（Engineer）→ 实时热更新预览 → 迷你 Atoms Cloud 数据持久化 → 点选修改 & 报错一键 Resolve → 版本回滚 → 冻结快照一键发布」** 全链路闭环。

---

## 核心特性

- **免登录匿名隔离 & 预置高颜值示例项目**：首次打开自动分配浏览器持久化 `owner_token`，内置 2 个自带真实云端初始数据的多文件示例应用（**Kōhī 精品咖啡馆预约系统**、**Pulse 敏捷任务看板**）；访客在示例项目发消息、改代码或发布时自动**静默 Fork** 至个人工作区，零污染原示例。
- **双引擎沙箱架构（浏览器 Sandpack + 后端全栈 Docker 隔离容器）**：
  - **浏览器沙箱（`browser`）**：客户端 Sandpack 无头打包，自动适配 **React / Vue 3 / Svelte / Vanilla TS** 模板并透传 `package.json` 第三方前端依赖，极速启动、零服务器算力消耗。
  - **云端全栈容器（`container`）**：基于 `node:22-alpine` 预热镜像（双层依赖架构：父层 `/opt/sandbox/node_modules` 预装 **React 18 + 预打包 tree-shakeable `lucide-react` / Vue 3.5 + `vue-tsc` / Svelte 5 / Vite 6 / Hono / Zod**；子层 `/opt/sandbox/workspace/node_modules` 承接项目独立按需 `npm install` 增量第三方库，强制 `--ignore-scripts`、正则校验、重型包黑名单与 180MB 配额防线），内置 **Hono 独立后端（`server/index.ts`）+ Node 22 原生独立 SQLite（`server/db.ts` → `data/app.db`）**；开发态硬隔离配额（`1.0 vCPU / 512MB RAM / 768MB Swap / 128 PIDs / CapDrop=ALL / no-new-privileges`）、同源 HTTPS 反向代理 `/sandbox/:projectId/*`（含 Vite HMR WebSocket 隧道与 `/api/*` 后端代理）、健康探活自愈、Agent 第 7 工具 **`runCommand`**（支持 `npx tsc --noEmit`、`npx vue-tsc --noEmit`、`npm run build`、受控 `npm install <pkg>` 与 `curl http://127.0.0.1:3000/api/...` 接口实测）、右侧 **`Database`** 独立 SQLite 表可视化与 **`Terminal`** 实时终端日志面板。
  - **独立生产容器发布（Scale-to-Zero）+ 共享池化 LRU 治理**：容器项目点击 `Publish` 时自动执行 `vite build --base=/app/<slug>/` 并将 `dist/` + `server/` + 独立 `data/app.db` 冻结至专属发布目录，拉起不运行 Vite 的极轻生产容器 `atoms-pub-<slug>`（`256MB` 硬限、实测仅 ~45–70MB，挂载在 `/app/:slug/*`）；闲置 5 分钟自动 `docker stop` 缩容归零（Scale-to-Zero），有流量访问时 1–2 秒网关层按需自动唤醒；支持一键 **「暂停访问」**（立刻停容器释放 100% 内存，访问返回 503 提示页不唤醒）、**「恢复上线」** 与 **「取消发布」**；开发容器与发布容器共享全局并发上限（默认 `2`）与 LRU 自动休眠驱逐。
- **两阶段服务端 Agent 引擎 + AG-UI 风格 SSE 事件流**：
  - 新建项目或较大需求自动经过 **Planner（产品与数据架构拆解）→ Engineer（多步 VFS + 搜图 + 容器命令工具调用循环）**；简单微调、点选修改或 `Resolve` 修错自动跳过 Planner 直入 Engineer 提速。
  - **7 个内置工具**：5 个带严格安全边界的虚拟文件系统工具（`listFiles` / `readFile` / `writeFile` / `replaceInFile` / `deleteFile`）+ 1 个真实图库搜索工具（`searchImages`）+ 1 个容器模式专属安全白名单命令工具（`runCommand`，无 Shell 注入风险，超时 30s、输出截断 4KB，支持 `npx tsc --noEmit` 真实编译自检）。
  - **多模态图片上传交互**：聊天框支持点击选图、`Cmd/Ctrl+V` 粘贴剪贴板图片与拖拽上传（支持 PNG/JPG/WebP/GIF，单张 ≤ 5MB，最多 4 张），支持带图空文本发送、消息气泡内缩略图 + Lightbox 大图预览与刷新持久还原；图片通过 `POST /api/uploads` 落盘，同时注入 Planner / Engineer 多模态上下文，并经宿主 `postMessage` 桥接支持将用户上传图片直接安全嵌入 Sandpack 预览与 `/share/:slug` 页面。
  - **开箱即用 `searchImages` 真实配图工具**：配置 `UNSPLASH_ACCESS_KEY` 或 `PEXELS_API_KEY` 时自动走对应官方图库 API；零配置无 Key 时自动无感降级至免费稳定的 Wikimedia Commons 高清摄影搜索，执行轨迹中可展开缩略图画廊并一键复制链接，彻底杜绝 AI 编造 404 裂图。
  - **模型推理强度（Reasoning Effort）可配可切**：支持 `none`（关闭思考最快）/ `low`（轻量思考）/ `medium`（均衡思考）/ `high`（深度思考）四档，后端通过自定义 fetch 注入 OpenAI-Compatible `reasoning_effort` 参数真实生效于 Planner 与 Engineer，前端模型徽章处一键切换并持久化至 `localStorage`。
  - **上下文窗口可视化 & 自动/手动压缩**：严格区分「单步上下文窗口占用」与「本轮多步累计 Token 消耗」，在底部模型徽章正前方提供微缩圆环 + 百分比指示器及构成明细 Popover；当上下文占用 ≥ 65% 或未压缩对话 > 10 条时自动压缩较早历史为结构化 `contextSummary`（保留最近 6 条原文并写入执行轨迹），同时支持 `project.compactContext` 手动一键压缩。
  - **每轮 Token 用量持久化与展示**：精确累加 Planner + Engineer 全步骤输入/输出 Token 与推理强度并持久化至 SQLite，在每条 AI 回复底部展示耗时、总 Token（悬浮查看输入/输出明细）与推理强度标签。
  - 宽松可配置步数上限（`AGENT_MAX_STEPS=50`）与超时保护（`AGENT_TIMEOUT_MS=300000`），前端随时点击 `Stop` 立即通过 `AbortController` 中止服务端流。
- **迷你「Atoms Cloud」数据底座 + Database 面板**：
  - 后端基于 `app_records` 表提供 REST（`/api/app-data/:projectId/:collection`）与 tRPC 管理接口，内置记录体积（≤ 16KB）与容量（≤ 500 条/项目）防护。
  - 预置 `src/lib/db.ts` SDK 通过 `postMessage` 经宿主页面同源代理请求后端，彻底免疫 Chrome Private Network Access / Loopback CORS 限制，让生成出来的 React 应用与右侧 **Database** 面板、以及公开分享页 `/share/:slug` 实时互通。
- **Preview Bridge（报错一键 Resolve + Select Element 点选）**：
  - 捕获 `window.onerror`、`unhandledrejection`、React ErrorBoundary 与 Sandpack 编译错误，在预览底部呈现克制的「问题报告 + 一键 `Resolve` 修复条」。
  - 开启 `Select Element` 可在预览画布内悬停高亮并点击捕获元素标签/文案/类名/DOM 路径，精准挂载至底部聊天框定向修改。
- **版本快照回滚 & 冻结快照隔离发布**：
  - 每轮 AI 生成或 Code 视图手动保存自动生成 `v1 / v2 / ...` 快照，支持随时切换预览与一键回滚为新版本；容器模式下采用**先同步工作区磁盘、失败中止并自动补偿恢复、成功后再提交数据库事务**的强一致策略，杜绝版本库与运行容器分裂。
  - 点击 `Publish` 冻结当前工作区快照并生成独立分享页 `/share/:slug`；后续在工作区继续迭代不影响已发布的线上页面，仅点击 `Update` 才同步上线。

---

## 双引擎沙箱对比与生产级资源治理

| 维度 | 浏览器沙箱 (`browser`) | 云端全栈容器 (`container`) |
| --- | --- | --- |
| **执行内核** | 客户端 Sandpack 无头打包（自动适配 React / Vue 3 / Svelte / Vanilla） | 独立 Docker Linux 容器（`node:22-alpine` + 预装 React/Vue 3/Svelte + 预打包 `lucide-react` + Vite 6 + Hono + `node:sqlite`） |
| **冷启动速度** | 毫秒级（纯浏览器内） | **2–3 秒**（父层 `/opt/sandbox/node_modules` 预热共享 + 项目独立增量 `npm install`） |
| **服务端算力与隔离** | 零服务器算力 | 开发容器 `1.0C / 512MB (768MB Swap) / 128 PIDs`；发布容器 `0.5C / 256MB / 64 PIDs`；`CapDrop: ALL` |
| **后端与数据库** | Atoms Cloud 集合（`app_records`） | 独立 Hono API（`server/index.ts`）+ 独立持久化 SQLite（`data/app.db`）+ Database 面板可视化 |
| **Agent 编译与接口自检** | 浏览器运行时错误捕获 | 真实容器内 **`runCommand`** 执行 `npx tsc --noEmit` / `npx vue-tsc --noEmit` / `npm run build` / 受控 `npm install` + `curl http://127.0.0.1:3000/api/...` |
| **线上发布与生命周期** | 冻结快照 `/share/:slug`（支持暂停/恢复） | 独立生产容器 `/app/:slug/*`（仅跑 Node/Hono ~50MB），**5m Scale-to-Zero** 按需唤醒 + 手动暂停/恢复/下线 |

---

## 整体架构图

```mermaid
flowchart LR
  subgraph Browser["前端工作台 (Vite + React 19 + Tailwind v4)"]
    Chat["左栏：Chat & Planner/Engineer 执行轨迹"]
    Workbench["右栏：Preview / Code / Database / Terminal"]
    Sandpack["浏览器沙箱 (Sandpack)"]
    ContainerFrame["云端容器预览 (/sandbox/:id/ + HMR)"]
    PoolUI["全局容器池监控 Popover"]
    Store["Zustand 状态中心"]

    Chat <--> Store
    Workbench <--> Store
    Store --> Sandpack
    Store --> ContainerFrame
  end

  subgraph Server["后端服务 (Hono + tRPC v11 + Vercel AI SDK)"]
    Trpc["tRPC API (project / version / deployment / appData / sandbox)"]
    ChatSSE["POST /api/chat (SSE 流 + IP 限流)"]
    Orchestrator["两阶段 Agent 编排 (Planner -> Engineer + runCommand)"]
    Proxy["同源反代 /sandbox/:id/* (HTTP + WS Upgrade)"]
    Scheduler["DockerSandboxProvider (Unix Socket + 4态 Reaper + LRU)"]
    AppData["REST /api/app-data/:projectId/:collection"]

    ChatSSE --> Orchestrator
    Orchestrator <--> Scheduler
    Trpc <--> Scheduler
    Proxy <--> Scheduler
  end

  subgraph Infra["容器集群与持久化"]
    Docker["Docker Engine (atoms-sandbox-net · 0.5C/256MB/64PIDs)"]
    SQLite[("SQLite + Prisma 6 (5 张核心表)")]
    LLM["OpenAI-Compatible LLM (DeepSeek)"]
  end

  Chat -- "SSE 事件流" --> ChatSSE
  Workbench -- "tRPC HTTP" --> Trpc
  ContainerFrame -- "HTTPS + WS HMR" --> Proxy
  Proxy -- "内网反代 :5173" --> Docker
  Scheduler -- "/var/run/docker.sock" --> Docker
  Orchestrator <--> LLM
  Trpc <--> SQLite
  AppData <--> SQLite
```

---

## Design System 规范

界面视觉对标 **Linear / Vercel v0 / Atoms.dev**，通过 CSS Custom Properties（见 `apps/web/src/index.css`）实现系统化 Design Tokens 与浅/深色一键切换：

| 维度 | 浅色模式（默认） | 深色模式 | 规范说明 |
| --- | --- | --- | --- |
| **画布 / 表面 / 浮层** | `#FAFAFA` / `#FFFFFF` / `#F4F4F5` | `#09090B` / `#111113` / `#18181B` | 三级中性表面层次，拒绝花哨渐变 |
| **边框层级** | `#E4E4E7` / `#D4D4D8` | `#27272A` / `#3F3F46` | 细腻 `1px` 分割线，克制微阴影 |
| **主操作色 & 聚焦色** | `#18181B`（深炭） / `#2563EB`（钴蓝聚焦） | `#FAFAFA` / `#3B82F6` | 单一克制主强调色 + 聚焦蓝仅用于高亮/点选框 |
| **语义状态色** | Emerald `#059669` · Amber `#D97706` · Rose `#DC2626` | Emerald `#34D399` · Amber `#FBBF24` · Rose `#F87171` | 成功/警告/危险语义一致 |
| **排版与对齐** | `Inter` + `JetBrains Mono` + `tabular-nums` | 同左 | 代码、文件路径、版本号与数据计数等宽对齐 |

同时，Engineer 的 System Prompt 中也植入了同等级别的商业 UI 规范，确保 AI 实时生成出来的应用本身即具备克制配色、清晰留白与响应式质感。

---

## 关键工程取舍

1. **Sandpack 浏览器内打包 + 服务端 VFS Agent 循环**：相比自建 Docker/E2B 容器或 WebContainer，Sandpack 开箱支持多文件 React + TypeScript + Tailwind 毫秒级热更新且零服务端容器风险；同时 Agent 循环 100% 运行在 Hono 服务端，通过 AG-UI 风格 SSE 推送 `file_upsert` / `file_delete`，彻底省掉 WebSocket 反向 RPC 复杂度，且业务与预览引擎解耦，未来可平滑切换 E2B 云沙箱。
2. **`postMessage` 同源代理迷你 Atoms Cloud DB**：Chrome 130+ 的 Private Network Access 策略会拦截跨源 HTTPS iframe（如 Sandpack bundler）直接 `fetch` 本地回环地址。让 `src/lib/db.ts` 经宿主页面同源代理 `/api/app-data`，不仅彻底规避 CORS / PNA / Mixed-Content 问题，还能实时联动刷新工作台顶部 `Database` 角标。
3. **半自动「一键 Resolve」而非无限后台静默自修**：将修复触发权交给用户，零死循环烧额度风险，与 Atoms 线上产品体验一致。
4. **本地零外部依赖 SQLite + Prisma 6**：评审者与开发者只需 `pnpm install && pnpm db:push && pnpm dev` 即可秒级拉起全栈应用并自动 Seed 示例数据；生产环境仅需修改 `DATABASE_URL` 与 Prisma provider 即可无缝迁移至 MySQL / PostgreSQL。

---

## 本地一键启动指南

### 环境要求

- Node.js >= 20（已在 Node `v24.11.1` 验证通过）
- pnpm >= 9（已在 pnpm `10.22.0` 验证通过）

### 1. 配置环境变量

复制服务端示例环境变量并填入你的 OpenAI-Compatible API Key（默认兼容 DeepSeek）：

```bash
cp apps/server/.env.example apps/server/.env
```

编辑 `apps/server/.env`：

```dotenv
DEEPSEEK_API_KEY=your_api_key_here
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
DEEPSEEK_MODEL=deepseek-chat
CONTEXT_WINDOW_TOKENS=128000
DEFAULT_REASONING_EFFORT=high
SERVER_PORT=3001
DATABASE_URL="file:./dev.db"
AGENT_MAX_STEPS=50
AGENT_TIMEOUT_MS=300000
RATE_LIMIT_MAX_PER_HOUR=60

# 图库搜索配置（可选：未配置 Key 时自动无感兜底至免费 Wikimedia Commons）
IMAGE_SEARCH_PROVIDER=auto
UNSPLASH_ACCESS_KEY=
PEXELS_API_KEY=
```

### 2. 安装依赖、初始化 SQLite 数据库并启动

```bash
pnpm install
pnpm db:push
pnpm dev
```

启动后访问：
- 前端工作台：`http://127.0.0.1:5173`
- 后端健康检查：`http://127.0.0.1:3001/api/health`

### 常用工程命令

```bash
pnpm typecheck   # 全 Monorepo TypeScript strict 类型检查
pnpm test        # 执行核心业务自动化测试套件（Vitest：鉴权隔离 / 回滚同步容错 / 多框架脚手架 / 命令守卫 / 容器 LRU 调度 / Sandpack）
pnpm build       # 构建 shared / server / web 全量生产产物
pnpm lint        # Biome 代码风格与静态检查
pnpm format      # Biome 自动格式化
```

---

## 项目目录结构

```text
atoms-demo/
├── apps/
│   ├── server/                     # Hono + tRPC v11 + Prisma 6 (SQLite) + Vercel AI SDK
│   │   ├── prisma/schema.prisma    # 5 张核心表 (projects / messages / project_versions / deployments / app_records)
│   │   └── src/
│   │       ├── index.ts            # Hono 服务入口 (CORS / Logger / Health / tRPC / REST / SSE)
│   │       ├── config.ts           # 环境变量加载与校验
│   │       ├── db.ts               # Prisma 客户端与安全 JSON 工具
│   │       ├── agent/
│   │       │   ├── orchestrator.ts    # 两阶段多模态 Agent (Planner -> Engineer)、Token 计量与原子落库
│   │       │   ├── context-manager.ts # 上下文窗口估算、自动/手动压缩与摘要注入引擎
│   │       │   ├── llm.ts             # DeepSeek OpenAI-Compatible 提供器（支持 reasoning_effort 注入）
│   │       │   ├── tools.ts           # 5 个 VFS 文件工具 + searchImages 搜图工具
│   │       │   ├── prompts.ts         # Planner & Engineer System Prompt（含 UI 规范、搜图与 db SDK 约定）
│   │       │   └── template.ts        # Starter Template + 2 个内置示例项目与真实初始记录
│   │       ├── routers/index.ts    # tRPC 路由 (project / version / deployment / appData)
│   │       ├── routes/             # /api/chat (SSE)、/api/uploads (图片上传) & /api/app-data (REST)
│   │       ├── services/           # 幂等 Seed、静默 Fork、图片存储与多级图库搜索 (Unsplash/Pexels/Wikimedia)
│   │       └── middleware/         # IP 限流与结构化 JSON 请求日志
│   └── web/                        # Vite 6 + React 19 + Tailwind v4 + Zustand + CodeMirror 6 + Sandpack
│       └── src/
│           ├── index.css           # Design System CSS Variables (Light / Dark)
│           ├── pages/              # WorkspacePage / SharePage / StandalonePreviewPage
│           ├── components/
│           │   ├── layout/         # 48px TopToolbar (项目切换 / 分段视图 / 版本历史 / 主题 / Publish)
│           │   ├── chat/           # ChatPanel / Planner 卡片 / 工具步骤卡片 / 版本里程碑卡片
│           │   ├── preview/        # PreviewPane (Sandpack 无头预览 / 视口切换 / Select Element / Resolve 条)
│           │   ├── editor/         # CodePane (树形文件浏览器 + CodeMirror 6)
│           │   ├── database/       # DatabasePane (迷你 Atoms Cloud 集合与动态数据表)
│           │   └── publish/        # PublishModal (冻结快照发布与更新)
│           ├── stores/             # Zustand 工作区与流式状态
│           └── lib/                # tRPC client / SSE reader / postMessage DB bridge / ownerToken
└── packages/
    └── shared/                     # 共享 Zod Schema、SSE 事件协议、路径校验与 Starter Prompts
```

---

## Docker 与 GitHub Actions 部署说明

项目支持**单镜像全栈 Docker 化部署**（同一容器内由 Hono 同时托管前端静态产物与后端 API / tRPC / SSE），并内置**零镜像仓库** GitHub Actions 自动部署流水线（`.github/workflows/deploy.yml`）：

- **容器与持久化**：容器监听 `3001`，通过 `docker-compose.yml` 仅绑定宿主机 `127.0.0.1:8088:3001`；宿主机 `./data` 挂载至 `/app/data`，持久保存 SQLite 数据库（`atoms-demo.db`）与用户上传图片（`uploads/`），重新部署零数据丢失。
- **启动自同步**：入口脚本 `docker/entrypoint.sh` 每次启动自动执行 `prisma db push --skip-generate`，无损同步表结构。
- **自动部署流程**：推送代码到 `main` 分支（或手动触发 `workflow_dispatch`）后，Runner 构建 `linux/amd64` 镜像、导出 `gzip` 包经 `sshpass` 直传目标服务器 `/data/apps/atoms-demo/`、`docker load` 加载并 `docker compose up -d --force-recreate`，随后校验 `nginx -t && systemctl reload nginx` 与 `/api/health` 健康检查。

### GitHub Secrets 配置清单

在仓库 **Settings → Secrets and variables → Actions** 中配置以下 Secrets：

| Secret 名称 | 是否必填 | 默认值 / 示例 | 说明 |
| --- | --- | --- | --- |
| `SSH_HOST` | 必填 | `43.154.66.40` | 目标服务器公网 IP 或主机名 |
| `SSH_USER` | 必填 | `root` | SSH 登录用户名 |
| `SSH_PASSWORD` | 必填 | `***` | SSH 登录密码（通过 `SSHPASS` 环境变量传递，不回显日志） |
| `DEEPSEEK_API_KEY` | 必填 | `sk-...` | LLM API Key（写入远端 `/data/apps/atoms-demo/.env`，权限 `600`） |
| `SSH_PORT` | 可选 | `22` | SSH 端口 |
| `PUBLIC_DOMAIN` | 可选 | `atoms.spraylee.com` | Nginx 反向代理域名（替换 `deploy/nginx.conf.template` 占位符） |
| `DEEPSEEK_BASE_URL` | 可选 | `https://api.deepseek.com/v1` | OpenAI-Compatible API 地址 |
| `DEEPSEEK_MODEL` | 可选 | `deepseek-flash` | 默认推理模型 |
| `RATE_LIMIT_MAX_PER_HOUR` | 可选 | `30` | 单 IP 每小时对话速率限制 |
| `UNSPLASH_ACCESS_KEY` | 可选 | 留空 | Unsplash 图库搜索 Key（留空自动降级 Wikimedia） |
| `PEXELS_API_KEY` | 可选 | 留空 | Pexels 图库搜索 Key（留空自动降级 Wikimedia） |

### 本地快速验证单镜像构建

```bash
docker build -t atoms-demo:latest .
docker compose up -d
curl -sS http://127.0.0.1:8088/api/health
```

---

## 后续演进路线图

1. **P0（生成质量与编辑效率）**：接入 Prompt Caching 降本提速；升级 `replaceInFile` 为容错模糊匹配 / AST 级局部编辑；支持参考图多模态输入与主题预设切换。
2. **P1（全栈沙箱与真实托管后端）**：将预览层抽象为 `SandboxProvider` 接口（纯前端走 Sandpack，全栈/Node/Python 走 E2B / Daytona 云沙箱）；将通用 `app_records` 演进为按项目隔离的 Serverless Postgres + 内置 OIDC 鉴权。
3. **P2（生产级发布与评测闭环）**：接入自定义域名与按需 HTTPS（Caddy / Cloudflare for SaaS）；发布前静态安全扫描与多模型并行评测（Race Mode）。
