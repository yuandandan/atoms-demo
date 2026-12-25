export type InspirationCategory =
  | 'all'
  | 'booking'
  | 'dashboard'
  | 'brand'
  | 'workspace'
  | 'creative';

export type MiniPreviewKind =
  | 'coffee'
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
  { id: 'booking', label: '预约与消费', accentHex: '#f59e0b' },
  { id: 'dashboard', label: '数据仪表盘', accentHex: '#10b981' },
  { id: 'brand', label: '品牌官网', accentHex: '#818cf8' },
  { id: 'workspace', label: '效率工作台', accentHex: '#fb7185' },
  { id: 'creative', label: '创意互动', accentHex: '#a78bfa' },
];

export const INSPIRATION_TEMPLATES: InspirationTemplate[] = [
  {
    id: 'coffee-booking',
    category: 'booking',
    categoryLabel: '预约与消费',
    badge: 'Full-Stack DB',
    title: '精品咖啡馆在线预约与手冲菜单',
    subtitle: '含精选单品豆单、时段座位预约表单与云端状态管理',
    prompt:
      '构建一个极简高级的精品咖啡馆「Kōhī Studio」在线预约与风味豆单系统。包含顶部导航、精选单品手冲豆单展示（配实拍咖啡图）、支持按日期/人数/座位类型提交预约的表单，以及可筛选和切换状态（已确认/已完成/已取消）的预约管理列表。所有预约记录通过 src/lib/db.ts 存入 bookings 集合并支持刷新保留。',
    previewKind: 'coffee',
    accentLight: '#d97706',
    accentDark: '#fbbf24',
    accentSoftLight: 'rgba(217, 119, 6, 0.1)',
    accentSoftDark: 'rgba(245, 158, 11, 0.16)',
  },
  {
    id: 'expense-dashboard',
    category: 'dashboard',
    categoryLabel: '数据仪表盘',
    badge: 'Full-Stack DB',
    title: '个人记账与月度预算仪表盘',
    subtitle: 'KPI 汇总、分类预算进度条、快速记账与历史流水筛选',
    prompt:
      '创建一个专业现代的个人记账与月度预算管理应用。顶部展示本月总支出、剩余预算和日均消费 KPI 卡片，中间提供按餐饮/交通/居住/订阅/娱乐的分类占比可视化进度条与趋势图，下方展示可按分类搜索筛选的账单明细表，支持新增和删除记账记录，数据通过 src/lib/db.ts 持久化存储在 expenses 集合。',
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
    badge: 'Waitlist DB',
    title: 'AI 开发者工具落地页 + Waitlist',
    subtitle: '极光质感 Hero、Bento 特性网格、定价切换与候补报名',
    prompt:
      '设计一个对标 Linear 与 Vercel 审美风格的开发者基础设施产品「PulseGrid」官网落地页。包含精致的 Hero 区域、三栏核心能力 Bento 特性网格、可交互的月付/年付定价切换卡片、FAQ 折叠面板，以及一个真实的 Early Access Waitlist 报名表单（提交邮箱与团队规模存入 waitlist 集合，并实时显示当前已加入人数）。',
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
    badge: 'Full-Stack DB',
    title: '专注番茄钟与任务清单工作台',
    subtitle: '环形倒计时器、专注统计记录与持久化每日待办看板',
    prompt:
      '打造一个极简沉浸的专注番茄钟与每日任务清单应用。左侧为精美的环形进度番茄钟（支持专注 25 分钟 / 短休 5 分钟 / 长休 15 分钟切换，开始/暂停/重置，完成后自动记录一次专注会话到 focus_sessions 集合），右侧为持久化待办任务列表（支持新建、勾选完成、设置优先级和删除，数据存入 tasks 集合）。',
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
    badge: '视觉画廊',
    title: '视觉工作室作品集与约拍预约',
    subtitle: '杂志感画廊排版、分类筛选、Lightbox 大图与云端咨询单',
    prompt:
      '设计一个具有杂志编辑质感的独立摄影师与视觉工作室「Lumen Studio」作品集网站。包含克制高级的头部介绍、按「建筑 / 人像 / 静物 / 胶片」筛选的瀑布流作品画廊（使用搜图工具配置高清摄影实拍图）、点击可全屏查看作品详情与 EXIF 参数的 Lightbox，以及支持客户提交约拍需求并保存到 inquiries 集合的咨询表单。',
    previewKind: 'portfolio',
    accentLight: '#7c3aed',
    accentDark: '#c084fc',
    accentSoftLight: 'rgba(124, 58, 237, 0.1)',
    accentSoftDark: 'rgba(192, 132, 252, 0.18)',
  },
  {
    id: 'trip-planner',
    category: 'booking',
    categoryLabel: '预约与消费',
    badge: '行程规划',
    title: '城市慢旅行路线与预算清单',
    subtitle: '按天编排景点时间轴、行程预算统计与打包清单打卡',
    prompt:
      '构建一个清爽雅致的城市慢旅行规划器「RoamNote」。支持按 Day 1 / Day 2 / Day 3 切换查看每日时间轴行程卡片（含地点、时间段、预计花费与标签，支持新增/编辑/删除并存入 itinerary 集合），侧栏附带总预算进度统计与可勾选的行前打包清单（存入 checklist 集合），整体呈现高端旅行杂志的呼吸感排版。',
    previewKind: 'trip',
    accentLight: '#0284c7',
    accentDark: '#38bdf8',
    accentSoftLight: 'rgba(2, 132, 199, 0.1)',
    accentSoftDark: 'rgba(56, 189, 248, 0.17)',
  },
];
