import type { SandboxMode } from '@atoms-demo/shared';

export type InspirationCategory =
  | 'all'
  | 'booking'
  | 'dashboard'
  | 'brand'
  | 'workspace'
  | 'creative';

export type MiniPreviewKind =
  | 'tickets'
  | 'dashboard'
  | 'landing'
  | 'pomodoro'
  | 'portfolio'
  | 'trip';

export interface InspirationCategoryDef {
  id: InspirationCategory;
  label: string;
  accentHex: string;
}

export interface InspirationTemplate {
  id: string;
  category: Exclude<InspirationCategory, 'all'>;
  categoryLabel: string;
  badge: string;
  recommendedMode: SandboxMode;
  title: string;
  subtitle: string;
  prompt: string;
  previewKind: MiniPreviewKind;
  accentLight: string;
  accentDark: string;
  accentSoftLight: string;
  accentSoftDark: string;
}

export const INSPIRATION_CATEGORIES: InspirationCategoryDef[] = [
  { id: 'all', label: '全部灵感', accentHex: '#3b82f6' },
  { id: 'workspace', label: '效率工作台', accentHex: '#fb7185' },
  { id: 'dashboard', label: '数据仪表盘', accentHex: '#10b981' },
  { id: 'brand', label: '品牌官网', accentHex: '#818cf8' },
  { id: 'creative', label: '创意互动', accentHex: '#a78bfa' },
  { id: 'booking', label: '行程与预约', accentHex: '#f59e0b' },
];

export const INSPIRATION_TEMPLATES: InspirationTemplate[] = [
  {
    id: 'team-tickets',
    category: 'workspace',
    categoryLabel: '效率工作台',
    badge: '状态流转',
    recommendedMode: 'container',
    title: '团队工单与缺陷追踪台',
    subtitle: '含优先级筛选、状态流转、工单详情与评论记录持久化',
    prompt:
      '构建一个极简专业的研发团队工单与缺陷追踪台「TrackFlow」。顶部展示待处理、进行中、已解决与紧急工单汇总指标卡，支持按优先级（紧急/高/中/低）、状态和关键词筛选工单列表；提供新建工单弹窗、一键切换处理状态，以及点击工单展开的详情抽屉与协作评论区。所有工单记录、状态变更与评论均需持久化保存，刷新页面后完整保留。',
    previewKind: 'tickets',
    accentLight: '#d97706',
    accentDark: '#fbbf24',
    accentSoftLight: 'rgba(217, 119, 6, 0.1)',
    accentSoftDark: 'rgba(245, 158, 11, 0.16)',
  },
  {
    id: 'expense-dashboard',
    category: 'dashboard',
    categoryLabel: '数据仪表盘',
    badge: '实时看板',
    recommendedMode: 'container',
    title: '个人记账与月度预算仪表盘',
    subtitle: 'KPI 汇总、分类预算进度条、快速记账与历史流水筛选',
    prompt:
      '创建一个专业现代的个人记账与月度预算管理应用。顶部展示本月总支出、剩余预算和日均消费 KPI 卡片，中间提供按餐饮/交通/居住/订阅/娱乐的分类占比可视化进度条与趋势图，下方展示可按分类搜索筛选的账单明细表，支持新增、编辑和删除记账记录。所有记账流水与月度预算配置均需持久化保存，刷新页面不丢失。',
    previewKind: 'dashboard',
    accentLight: '#059669',
    accentDark: '#34d399',
    accentSoftLight: 'rgba(5, 150, 105, 0.1)',
    accentSoftDark: 'rgba(52, 211, 153, 0.16)',
  },
  {
    id: 'saas-waitlist',
    category: 'brand',
    categoryLabel: '品牌官网',
    badge: '含报名收集',
    recommendedMode: 'browser',
    title: 'AI 开发者工具官网与内测报名',
    subtitle: '极光质感首屏、特性网格、定价切换与候补报名',
    prompt:
      '设计一个对标 Linear 与 Vercel 审美风格的开发者基础设施产品「PulseGrid」官网落地页。包含精致的 Hero 区域、三栏核心能力 Bento 特性网格、可交互的月付/年付定价切换卡片、FAQ 折叠面板，以及一个真实的 Early Access 报名表单（提交邮箱与团队规模后持久化保存，并实时展示当前已加入人数）。',
    previewKind: 'landing',
    accentLight: '#4f46e5',
    accentDark: '#818cf8',
    accentSoftLight: 'rgba(79, 70, 229, 0.1)',
    accentSoftDark: 'rgba(129, 140, 248, 0.18)',
  },
  {
    id: 'pomodoro-tasks',
    category: 'workspace',
    categoryLabel: '效率工作台',
    badge: '专注统计',
    recommendedMode: 'container',
    title: '专注番茄钟与任务清单工作台',
    subtitle: '环形倒计时器、专注统计记录与持久化每日待办看板',
    prompt:
      '打造一个极简沉浸的专注番茄钟与每日任务清单应用。左侧为精美的环形进度番茄钟（支持专注 25 分钟 / 短休 5 分钟 / 长休 15 分钟切换，开始/暂停/重置，完成后自动累计一条专注统计记录），右侧为持久化待办任务列表（支持新建、勾选完成、设置优先级和删除）。所有专注历史记录与待办任务均需持久化保存，刷新页面不丢失。',
    previewKind: 'pomodoro',
    accentLight: '#e11d48',
    accentDark: '#fb7185',
    accentSoftLight: 'rgba(225, 29, 72, 0.09)',
    accentSoftDark: 'rgba(251, 113, 133, 0.17)',
  },
  {
    id: 'photo-portfolio',
    category: 'creative',
    categoryLabel: '创意互动',
    badge: '互动展示',
    recommendedMode: 'browser',
    title: '视觉工作室作品集与约拍预约',
    subtitle: '杂志感画廊排版、分类筛选、高清大图预览与约拍咨询单',
    prompt:
      '设计一个具有杂志编辑质感的独立摄影师与视觉工作室「Lumen Studio」作品集网站。包含克制高级的头部介绍、按「建筑 / 人像 / 静物 / 胶片」筛选的瀑布流作品画廊（配高清摄影实拍图）、点击可全屏查看作品详情与拍摄参数的大图预览，以及支持客户提交约拍需求的咨询表单（所有预约咨询记录持久化保存，刷新页面不丢失）。',
    previewKind: 'portfolio',
    accentLight: '#7c3aed',
    accentDark: '#c084fc',
    accentSoftLight: 'rgba(124, 58, 237, 0.1)',
    accentSoftDark: 'rgba(192, 132, 252, 0.18)',
  },
  {
    id: 'trip-planner',
    category: 'booking',
    categoryLabel: '行程与预约',
    badge: '行程规划',
    recommendedMode: 'browser',
    title: '城市慢旅行路线与预算清单',
    subtitle: '按天编排景点时间轴、行程预算统计与打包清单打卡',
    prompt:
      '构建一个清爽雅致的城市慢旅行规划器「RoamNote」。支持按 Day 1 / Day 2 / Day 3 切换查看每日时间轴行程卡片（含地点、时间段、预计花费与标签，支持新增/编辑/删除），侧栏附带总预算进度统计与可勾选的行前打包清单。所有行程安排与打包勾选进度均需持久化保存，刷新页面不丢失，整体呈现高端旅行杂志的呼吸感排版。',
    previewKind: 'trip',
    accentLight: '#0284c7',
    accentDark: '#38bdf8',
    accentSoftLight: 'rgba(2, 132, 199, 0.1)',
    accentSoftDark: 'rgba(56, 189, 248, 0.17)',
  },
];
