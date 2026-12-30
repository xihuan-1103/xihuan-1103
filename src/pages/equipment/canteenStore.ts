/**
 * 设备管理 → 食堂管理（数据层）
 *
 * 按「项目部 × 月份」存储两张表：
 *  - 食堂采购汇总表：按日期登记主食/副食/调料/食用油/饮料采购金额
 *  - 项目食堂收支盈亏表：收入、支出各项的本月数与累计数
 *
 * 持久化 key：md_canteen_v1
 */

import { curMonth } from './vehicleCostStore';

export const CANTEEN_CATS = ['main', 'side', 'seasoning', 'oil', 'drink'] as const;
export type CanteenCat = typeof CANTEEN_CATS[number];
export const CAT_NAMES: Record<CanteenCat, string> = {
  main: '主食', side: '副食', seasoning: '调料', oil: '食用油', drink: '饮料',
};

export type Stock = Record<CanteenCat, number>;

export interface PurchaseRow {
  id: string;
  date: string;     // 采购日期 'YYYY-MM-DD'
  cats: Stock;      // 各分类金额（元）
}

export interface PnlItem {
  name: string;
  cur: number;      // 本月数
  cum: number;      // 累计数
}

export interface CanteenMonth {
  purchases: PurchaseRow[];
  stockPrev: Stock;   // 上月库存
  stockCur: Stock;   // 当月库存
  manager: string;    // 主管
  filler: string;     // 填表
  fillDate: string;   // 填报日期
  income: PnlItem[];  // 二、收入 明细
  expense: PnlItem[]; // 三、支出 明细
  openingCur: number; // 一、上期结余 本月数
  openingCum: number; // 一、上期结余 累计数
  remarks: string[];  // 备注列（按行）
  approver: string;    // 审批人
  finance: string;    // 财务审核
  deptAuditor: string; // 部门审核
  maker: string;      // 制表人
}

const KEY = 'md_canteen_v1';
const PURCHASE_ROWS = 16;

const zeroStock = (): Stock => ({ main: 0, side: 0, seasoning: 0, oil: 0, drink: 0 });
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const INCOME_NAMES = ['1.食堂消费', '2.外来人员伙食费', '3.其他', '', ''];
const EXPENSE_NAMES = ['1.主食支出', '2.副食支出', '3.调料支出', '4.食用油支出', '5.其他支出'];

export const emptyMonth = (): CanteenMonth => ({
  purchases: Array.from({ length: PURCHASE_ROWS }, () => ({ id: uid(), date: '', cats: zeroStock() })),
  stockPrev: zeroStock(),
  stockCur: zeroStock(),
  manager: '', filler: '', fillDate: '',
  income: INCOME_NAMES.map(name => ({ name, cur: 0, cum: 0 })),
  expense: EXPENSE_NAMES.map(name => ({ name, cur: 0, cum: 0 })),
  openingCur: 0, openingCum: 0,
  remarks: [''],
  approver: '', finance: '', deptAuditor: '', maker: '',
});

const load = (): Record<string, CanteenMonth> => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, CanteenMonth>) : {};
  } catch {
    return {};
  }
};

/** 单行采购金额 = 五类之和 */
export const rowAmount = (r: PurchaseRow) => CANTEEN_CATS.reduce((s, c) => s + (r.cats[c] || 0), 0);

/** 各分类列合计（含金额列） */
export const purchaseTotal = (rows: PurchaseRow[]): Stock & { amount: number } => {
  const t = { ...zeroStock(), amount: 0 };
  rows.forEach(r => {
    CANTEEN_CATS.forEach(c => { t[c] += r.cats[c] || 0; });
    t.amount += rowAmount(r);
  });
  return t;
};

/** 上月库存是否已手工填写（任一分类非 0） */
export const stockPrevIsManual = (c: CanteenMonth) => CANTEEN_CATS.some(cat => (c.stockPrev?.[cat] || 0) !== 0);

/** 上一个月 'YYYY-MM' */
export const prevMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return '';
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** 上月库存：本月未手工填写时，默认取上个月的「当月库存」 */
function resolveStockPrev(c: CanteenMonth, dept: string, month: string): CanteenMonth {
  if (stockPrevIsManual(c)) return c;
  const prev = load()[`${dept}__${prevMonth(month)}`];
  if (!prev || !prev.stockCur) return c;
  return { ...c, stockPrev: { ...c.stockPrev, ...prev.stockCur } };
}

/** 全部已存储的食堂记录（key：`${项目部}__${YYYY-MM}`） */
export function listAllCanteen(): Record<string, CanteenMonth> {
  return load();
}

export function getCanteen(dept: string, month: string): CanteenMonth {
  const raw = load()[`${dept}__${month}`] || emptyMonth();
  return resolveStockPrev(raw, dept, month);
}

/**
 * 更新并保存。未手工改动的「上月库存」不落库，
 * 使其始终跟随上个月的「当月库存」变化。
 */
export function patchCanteen(dept: string, month: string, fn: (c: CanteenMonth) => CanteenMonth) {
  const raw = load()[`${dept}__${month}`] || emptyMonth();
  const cur = resolveStockPrev(raw, dept, month);
  const next = fn(cur);
  saveCanteen(dept, month, next.stockPrev === cur.stockPrev ? { ...next, stockPrev: raw.stockPrev } : next);
}

export function saveCanteen(dept: string, month: string, value: CanteenMonth) {
  const data = load();
  data[`${dept}__${month}`] = value;
  localStorage.setItem(KEY, JSON.stringify(data));
}

/** 按「项目部 × 月份」更新保存（上月库存按保存时的取值落库） */
export function updateCanteen(dept: string, month: string, fn: (c: CanteenMonth) => CanteenMonth) {
  saveCanteen(dept, month, fn(getCanteen(dept, month)));
}

export interface CanteenMonthSummary {
  dept: string;
  month: string;
  total: Stock & { amount: number };
  manager: string;
  filler: string;
  fillDate: string;
}

/** 采购汇总列表：全部已填报采购数据的项目部 × 月份 */
export function listCanteenMonths(): CanteenMonthSummary[] {
  return Object.entries(load()).flatMap(([key, c]) => {
    const i = key.lastIndexOf('__');
    const total = purchaseTotal(c.purchases || []);
    const hasStock = CANTEEN_CATS.some(cat => (c.stockPrev?.[cat] || 0) !== 0 || (c.stockCur?.[cat] || 0) !== 0);
    if (total.amount === 0 && !hasStock) return [];
    return [{
      dept: key.slice(0, i), month: key.slice(i + 2), total,
      manager: c.manager || '', filler: c.filler || '', fillDate: c.fillDate || '',
    }];
  }).sort((a, b) => a.dept.localeCompare(b.dept, 'zh-CN') || b.month.localeCompare(a.month));
}

/* ==================== 采购汇总 CSV 导入 / 模板 ==================== */

const CSV_HEAD = ['日期', ...CANTEEN_CATS.map(c => CAT_NAMES[c])];
const csvEsc = (v: string | number) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 导入模板内容（带 BOM，Excel 可直接打开） */
export function purchaseTemplateCsv(): string {
  const rows: (string | number)[][] = [
    CSV_HEAD,
    ['2026-01-05', 1200, 8600, 900, 1500, 600],
    ['合计', '', '', '', '', ''],
    ['上月库存', '', '', '', '', ''],
    ['当月库存', '', '', '', '', ''],
  ];
  return '\uFEFF' + rows.map(r => r.map(csvEsc).join(',')).join('\r\n');
}

/** 解析单行 CSV（支持双引号包裹） */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * 解析导入的采购汇总 CSV：
 *  - 需含表头「日期、主食、副食、调料、食用油、饮料」（列顺序不限）
 *  - 「上月库存」「当月库存」行写入对应库存，「合计」行忽略（系统自动计算）
 *  - 其余有日期或有金额的行作为采购明细
 */
export function parsePurchaseCsv(text: string): { purchases: PurchaseRow[]; stockPrev: Stock; stockCur: Stock; count: number } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const rows = lines.map(parseCsvLine);
  const norm = (s: string | undefined) => (s || '').replace(/\s/g, '');
  const headRow = rows.find(r => r.some(c => norm(c) === '日期'));
  if (!headRow) throw new Error('未识别到表头，请使用系统提供的导入模板');
  const head = headRow.map(norm);
  const iDate = head.indexOf('日期');
  const catIdx = CANTEEN_CATS.map(c => head.indexOf(CAT_NAMES[c]));
  if (iDate < 0 || catIdx.some(i => i < 0)) throw new Error('表头需包含：日期、主食、副食、调料、食用油、饮料');

  const num = (s: string | undefined) => {
    const n = Number((s || '').replace(/[,\s¥￥]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };
  const normDate = (s: string) => {
    const p = s.trim().split(/[-/.年月]/).filter(Boolean);
    if (p.length < 3) return s.trim();
    return `${p[0]}-${p[1].padStart(2, '0')}-${p[2].replace('日', '').padStart(2, '0')}`;
  };

  const stockPrev = zeroStock();
  const stockCur = zeroStock();
  const purchases: PurchaseRow[] = [];
  rows.slice(rows.indexOf(headRow) + 1).forEach(r => {
    const label = norm(r[0]);
    const values = CANTEEN_CATS.map((_, k) => num(r[catIdx[k]]));
    const cats = zeroStock();
    CANTEEN_CATS.forEach((c, k) => { cats[c] = values[k]; });
    if (label === '上月库存') { Object.assign(stockPrev, cats); return; }
    if (label === '当月库存') { Object.assign(stockCur, cats); return; }
    if (label === '合计') return;
    const date = normDate(r[iDate] || '');
    if (!date && values.every(v => v === 0)) return;
    purchases.push({ id: uid(), date, cats });
  });
  if (purchases.length === 0) throw new Error('未解析到采购明细数据');
  return { purchases, stockPrev, stockCur, count: purchases.length };
}

/** 首次打开时为第一个项目部当月写入演示数据 */
export function seedCanteen(firstDept: string) {
  if (localStorage.getItem(KEY)) return;
  const m = curMonth();
  const c = emptyMonth();
  const demo: [number, number, number, number, number, number][] = [
    [3, 1200, 8600, 900, 1500, 600],
    [10, 1500, 9800, 700, 0, 450],
    [17, 1000, 11200, 1100, 1800, 800],
  ];
  demo.forEach((v, i) => {
    c.purchases[i].date = `${m}-${String(v[0]).padStart(2, '0')}`;
    c.purchases[i].cats = { main: v[1], side: v[2], seasoning: v[3], oil: v[4], drink: v[5] };
  });
  c.stockPrev = { main: 300, side: 0, seasoning: 200, oil: 400, drink: 150 };
  c.stockCur = { main: 260, side: 0, seasoning: 180, oil: 350, drink: 120 };
  saveCanteen(firstDept, m, c);
}
