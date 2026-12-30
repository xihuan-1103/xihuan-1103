/**
 * 行政管理 → 综合看板 → 行政管理看板
 *
 * 按集团 / 区域 / 项目部三个层级切换，单页仅展示当前层级的数据：
 *  - 集团：整体指标卡片、费用构成、近 6 个月趋势、按区域汇总的提醒
 *  - 区域：区域汇总表、按项目部汇总的提醒
 *  - 项目部：项目部汇总表、落到车辆 / 具体表的提醒
 *
 * 填报口径（按所选月份）：
 *  - 单车费用核算表：每辆车均应填报（三个层级按各自范围统计）
 *  - 食堂采购汇总 / 食堂收支盈亏表：仅项目部填报
 */

import React, { useEffect, useMemo, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { EC, Input, Select } from './_shared';
import { REGION_DEPTS, getVehicles } from './AdminVehicleLedger';
import { costSum, curMonth, fuelPer100, getCosts } from './vehicleCostStore';
import { CanteenMonth, listAllCanteen, prevMonth, purchaseTotal, rowAmount } from './canteenStore';

type Level = 'group' | 'region' | 'dept';
const LEVELS: { key: Level; label: string }[] = [
  { key: 'group', label: '集团' }, { key: 'region', label: '区域' }, { key: 'dept', label: '项目部' },
];
const REGIONS = Object.keys(REGION_DEPTS);
const DEPTS = Object.values(REGION_DEPTS).flat();
const regionOf = (dept: string) => REGIONS.find(r => REGION_DEPTS[r].includes(dept)) || '';

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => r2(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const pad = (s: string) => s.padStart(2, '0');
/** 从「2026-03-01 至 2027-02-28」中取到期日，统一为 YYYY-MM-DD */
const leaseEnd = (term: string) => {
  const m = term.match(/\d{4}-\d{1,2}-\d{1,2}/g);
  if (!m) return '';
  const [y, mo, d] = m[m.length - 1].split('-');
  return `${y}-${pad(mo)}-${pad(d)}`;
};

/* ==================== 统计口径 ==================== */

interface VehicleFact {
  plate: string; dept: string; region: string; filled: boolean; cost: number;
  fuel: number; toll: number; repair: number; insurance: number; other: number; mileage: number;
  alerts: { type: string; detail: string }[];
}
interface DeptCanteen {
  purchaseFilled: boolean; pnlFilled: boolean;
  purchaseAmount: number; balance: number | null;
}
interface Stats {
  vehicles: VehicleFact[];
  dept: Record<string, DeptCanteen>;
}
const ALL_TYPES = ['车辆费用未填报', '食堂采购汇总未填报', '食堂收支盈亏表未填报'];
const AMBER = 'amber', ROSE = 'rose', BLUE = 'blue';
const TONE: Record<string, string> = {
  '车辆费用未填报': AMBER, '食堂采购汇总未填报': AMBER, '食堂收支盈亏表未填报': AMBER,
  '租赁已到期': ROSE, '费用环比大幅上升': ROSE, '食堂本月收不抵支': ROSE,
  '租赁即将到期': BLUE, '租赁信息不完整': BLUE, '驾驶员未登记': BLUE, '百公里油耗偏高': BLUE,
};
const TONE_CLS: Record<string, string> = {
  [AMBER]: 'bg-amber-50 text-amber-700 border-amber-200',
  [ROSE]: 'bg-rose-50 text-rose-700 border-rose-200',
  [BLUE]: 'bg-sky-50 text-sky-700 border-sky-200',
};

function buildStats(month: string): Stats {
  const costs = getCosts();
  const cur = new Map(costs.filter(c => c.month === month).map(c => [c.vehicleId, c]));
  const prev = new Map(costs.filter(c => c.month === prevMonth(month)).map(c => [c.vehicleId, c]));
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${pad(String(now.getMonth() + 1))}-${pad(String(now.getDate()))}`;

  const vehicles: VehicleFact[] = getVehicles().map(v => {
    const r = cur.get(v.id);
    const p = prev.get(v.id);
    const filled = !!r && (costSum(r) > 0 || r.monthMileage > 0 || r.fuelLiters > 0 || r.runDays > 0);
    const cost = r ? costSum(r) : 0;
    const alerts: VehicleFact['alerts'] = [];
    if (v.ownership === '租赁' && (!v.lessorName || !v.leaseTerm || !v.invoiceType || !v.feeExclTax)) {
      alerts.push({ type: '租赁信息不完整', detail: '租赁公司、租期、发票类型或费用未填全' });
    }
    if (!v.driver) alerts.push({ type: '驾驶员未登记', detail: '行政车辆台账中未登记驾驶员' });
    const end = v.ownership === '租赁' ? leaseEnd(v.leaseTerm) : '';
    if (end) {
      const days = Math.round((new Date(end).getTime() - now.getTime()) / 86400000);
      if (days < 0) alerts.push({ type: '租赁已到期', detail: `租赁到期日 ${end}` });
      else if (days <= 60) alerts.push({ type: '租赁即将到期', detail: `租赁到期日 ${end}，剩余 ${days + 1} 天` });
    }
    const prevCost = p ? costSum(p) : 0;
    if (r && p && prevCost > 0 && cost > prevCost * 1.5) {
      alerts.push({ type: '费用环比大幅上升', detail: `本月 ${fmt(cost)} 元，较上月上升 ${pct(cost - prevCost, prevCost)}%` });
    }
    const fp = r ? fuelPer100(r.fuelLiters, r.monthMileage) : null;
    if (fp !== null && fp > 15) alerts.push({ type: '百公里油耗偏高', detail: `百公里油耗 ${fp} 升` });
    return {
      plate: v.plateNo, dept: v.projectDept, region: regionOf(v.projectDept) || v.regionName, filled, cost,
      fuel: r?.fuelFee || 0, toll: r?.tollFee || 0, repair: r?.repairFee || 0, insurance: r?.insuranceFee || 0,
      other: r?.otherFee || 0, mileage: r?.monthMileage || 0, alerts,
    };
  });

  const canteen = listAllCanteen();
  const dept: Record<string, DeptCanteen> = {};
  DEPTS.forEach(d => {
    const c: CanteenMonth | undefined = canteen[`${d}__${month}`];
    const nums = (c?: CanteenMonth) => c
      ? [c.openingCur, c.openingCum, ...(c.income || []).flatMap(i => [i.cur, i.cum]), ...(c.expense || []).flatMap(i => [i.cur, i.cum])]
      : [];
    const pnlFilled = nums(c).some(n => n !== 0);
    const income = (c?.income || []).reduce((s, i) => s + (i.cur || 0), 0);
    const expense = (c?.expense || []).reduce((s, i) => s + (i.cur || 0), 0);
    dept[d] = {
      purchaseFilled: !!c && c.purchases.some(x => rowAmount(x) > 0),
      pnlFilled,
      purchaseAmount: c ? purchaseTotal(c.purchases).amount : 0,
      balance: pnlFilled ? r2(income - expense) : null,
    };
  });
  return { vehicles, dept };
}

interface Alert { key: string; scope: string; dept: string; kind: 'fill' | 'other'; type: string; content: string }

/** 按层级生成提醒：集团 → 按区域汇总；区域 → 按项目部汇总；项目部 → 落到车辆 / 具体表 */
function buildAlerts(level: Level, s: Stats): Alert[] {
  const out: Alert[] = [];
  const plates = (list: VehicleFact[]) => list.map(f => f.plate).join('、');
  const sumOther = (title: string, list: VehicleFact[]) => {
    [...new Set(list.map(f => f.alerts.map(a => a.type)).flat())].forEach(type => {
      const hit = list.filter(f => f.alerts.some(a => a.type === type));
      const detail = level === 'dept'
        ? hit.map(f => `${f.plate}（${f.alerts.find(a => a.type === type)?.detail}）`).join('；')
        : `${hit.length} 辆（${plates(hit)}）`;
      out.push({ key: `${title}-${type}`, scope: title, dept: level === 'dept' ? title : '', kind: 'other', type, content: detail });
    });
  };
  const canteenAlert = (title: string, d: string) => {
    const c = s.dept[d];
    if (!c.purchaseFilled) out.push({ key: `${d}-p`, scope: title, dept: d, kind: 'fill', type: '食堂采购汇总未填报', content: level === 'group' ? '' : '食堂采购汇总表本月未填报' });
    if (!c.pnlFilled) out.push({ key: `${d}-l`, scope: title, dept: d, kind: 'fill', type: '食堂收支盈亏表未填报', content: level === 'group' ? '' : '食堂收支盈亏表本月未填报' });
    if (c.balance !== null && c.balance < 0) {
      out.push({ key: `${d}-def`, scope: title, dept: d, kind: 'other', type: '食堂本月收不抵支', content: `${d} 本月结余 ${fmt(c.balance)} 元` });
    }
  };

  if (level === 'group') {
    REGIONS.forEach(region => {
      const vs = s.vehicles.filter(f => f.region === region);
      const ds = DEPTS.filter(d => regionOf(d) === region);
      const unfilled = vs.filter(f => !f.filled);
      if (unfilled.length) {
        const parts = ds.map(d => [d, unfilled.filter(f => f.dept === d).length] as const).filter(([, n]) => n > 0).map(([d, n]) => `${d} ${n}`).join('、');
        out.push({ key: `${region}-v`, scope: region, dept: '', kind: 'fill', type: '车辆费用未填报', content: `${unfilled.length} 辆车未填报（${parts || '未归属项目部'}）` });
      }
      const miss = (pick: (c: DeptCanteen) => boolean) => ds.filter(d => pick(s.dept[d]));
      const noP = miss(c => !c.purchaseFilled);
      if (noP.length) out.push({ key: `${region}-p`, scope: region, dept: '', kind: 'fill', type: '食堂采购汇总未填报', content: `${noP.length} 个项目部未填报（${noP.join('、')}）` });
      const noL = miss(c => !c.pnlFilled);
      if (noL.length) out.push({ key: `${region}-l`, scope: region, dept: '', kind: 'fill', type: '食堂收支盈亏表未填报', content: `${noL.length} 个项目部未填报（${noL.join('、')}）` });
      const deficit = ds.filter(d => s.dept[d].balance !== null && s.dept[d].balance < 0);
      if (deficit.length) out.push({ key: `${region}-def`, scope: region, dept: '', kind: 'other', type: '食堂本月收不抵支', content: deficit.map(d => `${d} ${fmt(s.dept[d].balance as number)} 元`).join('；') });
      sumOther(region, vs);
    });
  } else {
    DEPTS.forEach(d => {
      const vs = s.vehicles.filter(f => f.dept === d);
      const region = regionOf(d);
      const unfilled = vs.filter(f => !f.filled);
      if (unfilled.length) {
        out.push({ key: `${d}-v`, scope: region, dept: d, kind: 'fill', type: '车辆费用未填报',
          content: level === 'region' ? `${unfilled.length} 辆车未填报` : `${unfilled.length} 辆车未填报（${plates(unfilled)}）` });
      }
      canteenAlert(region, d);
      sumOther(d, vs);
    });
  }
  return out;
}

/* ==================== 页面 ==================== */

const card = 'bg-white rounded-xl border border-slate-200 p-4';
const right = ' text-right tabular-nums';

function Bar({ a, b }: { a: number; b: number }) {
  const p = pct(a, b);
  const color = p === 100 ? 'bg-emerald-500' : p >= 60 ? 'bg-orange-500' : 'bg-rose-500';
  return (
    <div className="h-2 bg-slate-100 rounded-full overflow-hidden"><div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${p}%` }} /></div>
  );
}
function FillRate({ a, b }: { a: number; b: number }) {
  const p = pct(a, b);
  const cls = p === 100 ? 'text-emerald-600' : p >= 60 ? 'text-orange-600' : 'text-rose-600';
  return <span className={`font-semibold tabular-nums ${cls}`}>{a}/{b}（{p}%）</span>;
}
function Mark({ ok }: { ok: boolean }) {
  return <span className={ok ? 'text-emerald-600' : 'text-rose-600'}>{ok ? '已填报' : '未填报'}</span>;
}

export default function AdminDashboard() {
  const fromHeader = (l: string | null): Level => (l === '区域中心' ? 'region' : l === '项目部' ? 'dept' : 'group');
  const [level, setLevel] = useState<Level>(() => fromHeader(localStorage.getItem('cico-org-level')));
  const [month, setMonth] = useState(curMonth());
  const [kind, setKind] = useState<'' | 'fill' | 'other'>('');
  const [focus, setFocus] = useState('');
  const [regionSel, setRegionSel] = useState('');

  /* 顶部【集团/区域中心/项目部】切换时，看板层级同步 */
  useEffect(() => {
    const handler = (e: Event) => setLevel(fromHeader((e as CustomEvent<string>).detail));
    window.addEventListener('cico-org-level-change', handler);
    return () => window.removeEventListener('cico-org-level-change', handler);
  }, []);

  const m = month || curMonth();
  const s = useMemo(() => buildStats(m), [m]);
  const alerts = useMemo(() => buildAlerts(level, s), [level, s]);

  const leasePlates = useMemo(() => new Set(getVehicles().filter(v => v.ownership === '租赁').map(v => v.plateNo)), []);

  /** 当前层级每一行的统计（区域层级 → 每个区域；项目部层级 → 每个项目部） */
  const unit = (region: string, dept: string) => {
    const vs = s.vehicles.filter(f => (dept ? f.dept === dept : f.region === region));
    const ds = dept ? [dept] : DEPTS.filter(d => regionOf(d) === region);
    const sum = (k: (f: VehicleFact) => number) => vs.reduce((a, f) => a + k(f), 0);
    return {
      vehicles: vs.length,
      lease: vs.filter(f => leasePlates.has(f.plate)).length,
      filled: vs.filter(f => f.filled).length, cost: sum(f => f.cost), mileage: sum(f => f.mileage),
      purchaseOk: ds.filter(d => s.dept[d].purchaseFilled).length, pnlOk: ds.filter(d => s.dept[d].pnlFilled).length,
      depts: ds.length, purchaseAmount: ds.reduce((a, d) => a + s.dept[d].purchaseAmount, 0),
      alerts: alerts.filter(a => (dept ? a.dept === dept : a.scope === region)).length,
      scope: dept || region,
    };
  };

  /* ==================== 集团层级指标 ==================== */
  const g = {
    vehicles: s.vehicles.length,
    lease: s.vehicles.filter(f => leasePlates.has(f.plate)).length,
    cost: s.vehicles.reduce((a, f) => a + f.cost, 0),
    mileage: s.vehicles.reduce((a, f) => a + f.mileage, 0),
    filled: s.vehicles.filter(f => f.filled).length,
    purchaseOk: DEPTS.filter(d => s.dept[d].purchaseFilled).length,
    pnlOk: DEPTS.filter(d => s.dept[d].pnlFilled).length,
    purchaseAmount: DEPTS.reduce((a, d) => a + s.dept[d].purchaseAmount, 0),
    balance: DEPTS.reduce((a, d) => a + (s.dept[d].balance || 0), 0),
  };
  const feeParts = [
    { name: '油料费', value: s.vehicles.reduce((a, f) => a + f.fuel, 0) },
    { name: '过路费', value: s.vehicles.reduce((a, f) => a + f.toll, 0) },
    { name: '修理费', value: s.vehicles.reduce((a, f) => a + f.repair, 0) },
    { name: '保险费', value: s.vehicles.reduce((a, f) => a + f.insurance, 0) },
    { name: '其他', value: s.vehicles.reduce((a, f) => a + f.other, 0) },
  ];
  const feeTotal = feeParts.reduce((a, p) => a + p.value, 0) || 1;
  const cost100 = g.mileage > 0 ? (g.cost / g.mileage) * 100 : 0;

  /** 近 6 个月趋势（截至所选月份）：车辆费用合计、食堂采购金额 */
  const trend = useMemo(() => {
    const canteen = listAllCanteen();
    const costs = getCosts();
    const out: { label: string; vehicle: number; canteen: number }[] = [];
    const [y, mo] = m.split('-').map(Number);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(y, mo - 1 - i, 1);
      const key = `${d.getFullYear()}-${pad(String(d.getMonth() + 1))}`;
      out.push({
        label: key,
        vehicle: costs.filter(c => c.month === key).reduce((a, c) => a + costSum(c), 0),
        canteen: DEPTS.reduce((a, dep) => {
          const c = canteen[`${dep}__${key}`];
          return a + (c ? purchaseTotal(c.purchases || []).amount : 0);
        }, 0),
      });
    }
    return out;
  }, [m]);

  /** 查看某一行（区域 / 项目部）的提醒；'' 表示全部 */
  const shownAlerts = alerts.filter(a =>
    (!kind || a.kind === kind) && (!focus || (level === 'dept' ? a.dept === focus : a.scope === focus)));
  const kindAlerts = alerts.filter(a => !kind || a.kind === kind);

  /** 集团层级已展开的区域 */
  const [expanded, setExpanded] = useState<string[]>([]);
  const toggleExpand = (region: string) =>
    setExpanded(list => (list.includes(region) ? list.filter(r => r !== region) : [...list, region]));

  /** 集团层级：各区域的提醒合计，点击展开后查看具体项目部的提醒 */
  const regionAlertRows = useMemo(() => {
    if (level !== 'group') return [];
    const detail = buildAlerts('region', s).filter(a => !kind || a.kind === kind);
    return REGIONS.map(region => {
      const list = detail.filter(a => a.scope === region);
      const fill = list.filter(a => a.kind === 'fill').length;
      return { region, list, fill, other: list.length - fill, total: list.length };
    }).sort((a, b) => b.total - a.total || REGIONS.indexOf(a.region) - REGIONS.indexOf(b.region));
  }, [level, s, kind]);

  /** 顶部统计块的数字（随「全部 / 仅看未填报 / 仅看异常提示」筛选变化） */
  const tileStats = level === 'group'
    ? regionAlertRows.reduce((acc, r) => ({ total: acc.total + r.total, fill: acc.fill + r.fill, other: acc.other + r.other }), { total: 0, fill: 0, other: 0 })
    : {
      total: kindAlerts.length,
      fill: kindAlerts.filter(a => a.kind === 'fill').length,
      other: kindAlerts.filter(a => a.kind === 'other').length,
    };
  const regionRows = REGIONS.map(r => unit(r, ''));
  const deptRows = DEPTS.filter(d => !regionSel || regionOf(d) === regionSel).map(d => unit(regionOf(d), d));

  return (
    <div className="p-5">
      {/* 顶部：层级切换 + 月份 */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {LEVELS.map(l => (
          <button key={l.key} onClick={() => { setLevel(l.key); setFocus(''); }}
            className={`px-4 py-2 rounded-md text-sm font-medium transition ${level === l.key ? 'bg-orange-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {l.label}
          </button>
        ))}
        <span className="text-xs text-slate-400 ml-2">当前仅展示「{LEVELS.find(l => l.key === level)?.label}」层级数据</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-slate-500">统计月份</span>
          <Input type="month" value={month} onChange={setMonth} className="!w-36" />
          {level === 'dept' && (
            <Select value={regionSel} onChange={setRegionSel}
              options={[{ value: '', label: '全部区域' }, ...REGIONS.map(r => ({ value: r, label: r }))]} className="!w-32" />
          )}
        </div>
      </div>

      {/* 填报进度（当前层级整体） */}
      <div className={`${card} mb-4`}>
        <div className="text-sm font-semibold text-slate-800 mb-3">填报进度 · {m}</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-x-8 gap-y-2">
          <ProgressLine label="单车费用核算表（按车辆）" a={level === 'group' ? g.filled : s.vehicles.filter(f => f.filled).length} b={s.vehicles.length} />
          <ProgressLine label="食堂采购汇总（按项目部）" a={g.purchaseOk} b={DEPTS.length} />
          <ProgressLine label="食堂收支盈亏表（按项目部）" a={g.pnlOk} b={DEPTS.length} />
        </div>
      </div>

      {level === 'group' && (
        <>
          {/* 指标卡片 */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-4">
            <Kpi label="车辆总数" value={String(g.vehicles)} sub={`自有 ${g.vehicles - g.lease} · 租赁 ${g.lease}`} />
            <Kpi label="车辆费用合计（元）" value={fmt(g.cost)} sub="油料/过路/修理/保险/其他" />
            <Kpi label="百公里用车成本（元）" value={g.mileage > 0 ? fmt(cost100) : '—'} sub={`行驶里程 ${g.mileage.toLocaleString('zh-CN')} 公里`} />
            <Kpi label="食堂采购金额（元）" value={fmt(g.purchaseAmount)} sub={`${g.purchaseOk}/${DEPTS.length} 个项目部已填报`} />
            <Kpi label="食堂本月结余（元）" value={fmt(g.balance)} sub={`${g.pnlOk}/${DEPTS.length} 个项目部已填报`} tone={g.balance < 0 ? 'text-rose-600' : undefined} />
            <Kpi label="整体填报率" value={`${pct(g.filled + g.purchaseOk + g.pnlOk, g.vehicles + DEPTS.length * 2)}%`} sub="车辆 + 食堂两项合计" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3 mb-4">
            {/* 费用构成 */}
            <div className={`${card} lg:col-span-2`}>
              <div className="text-sm font-semibold text-slate-800 mb-3">车辆费用构成</div>
              {feeParts.map(p => (
                <div key={p.name} className="flex items-center gap-2 mb-2">
                  <span className="text-xs text-slate-600 w-12">{p.name}</span>
                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-orange-500 rounded-full" style={{ width: `${(p.value / feeTotal) * 100}%` }} /></div>
                  <span className="text-xs tabular-nums text-slate-600 w-28 text-right">{fmt(p.value)}（{Math.round((p.value / feeTotal) * 100)}%）</span>
                </div>
              ))}
            </div>
            {/* 近 6 个月趋势 */}
            <div className={`${card} lg:col-span-3`}>
              <div className="text-sm font-semibold text-slate-800 mb-3">近 6 个月趋势（元）</div>
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={trend} margin={{ top: 5, right: 10, bottom: 0, left: 10 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => (v >= 10000 ? `${r2(v / 10000)}万` : String(v))} />
                  <Tooltip formatter={(v: number) => fmt(v)} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="vehicle" name="车辆费用合计" stroke="#ea580c" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="canteen" name="食堂采购金额" stroke="#0ea5e9" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}

      {level === 'region' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto mb-4">
          <table className={EC.table}>
            <thead>
              <tr>
                <th className={EC.th}>区域</th>
                <th className={EC.th + right}>车辆数</th>
                <th className={EC.th + right}>单车费用填报</th>
                <th className={EC.th + right}>车辆费用合计（元）</th>
                <th className={EC.th}>食堂采购汇总</th>
                <th className={EC.th}>食堂收支盈亏表</th>
                <th className={EC.th + right}>提醒数</th>
                <th className={EC.th + ' text-center'}>操作</th>
              </tr>
            </thead>
            <tbody>
              {regionRows.map(r => (
                <tr key={r.scope}>
                  <td className={EC.td + ' font-medium'}>{r.scope}</td>
                  <td className={EC.td + right}>{r.vehicles}<span className="text-slate-400 text-xs ml-1">（自有 {r.vehicles - r.lease} · 租赁 {r.lease}）</span></td>
                  <td className={EC.td + right}><FillRate a={r.filled} b={r.vehicles} /></td>
                  <td className={EC.td + right}>{fmt(r.cost)}</td>
                  <td className={EC.td}>{r.purchaseOk}/{r.depts} 已填</td>
                  <td className={EC.td}>{r.pnlOk}/{r.depts} 已填</td>
                  <td className={EC.td + right}>{r.alerts}</td>
                  <td className={EC.td + ' text-center'}>
                    <button className={EC.button.tiny} onClick={() => setFocus(r.scope)}>查看提醒</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {level === 'dept' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto mb-4">
          <table className={EC.table}>
            <thead>
              <tr>
                <th className={EC.th}>区域</th>
                <th className={EC.th}>项目部</th>
                <th className={EC.th + right}>车辆数</th>
                <th className={EC.th + right}>单车费用填报</th>
                <th className={EC.th + right}>车辆费用合计（元）</th>
                <th className={EC.th}>食堂采购汇总</th>
                <th className={EC.th + right}>食堂采购金额（元）</th>
                <th className={EC.th}>食堂收支盈亏表</th>
                <th className={EC.th + right}>本月结余（元）</th>
                <th className={EC.th + right}>提醒数</th>
                <th className={EC.th + ' text-center'}>操作</th>
              </tr>
            </thead>
            <tbody>
              {deptRows.map(r => {
                const d = r.scope;
                const c = s.dept[d];
                return (
                  <tr key={d}>
                    <td className={EC.td}>{regionOf(d)}</td>
                    <td className={EC.td + ' font-medium'}>{d}</td>
                    <td className={EC.td + right}>{r.vehicles}</td>
                    <td className={EC.td + right}><FillRate a={r.filled} b={r.vehicles} /></td>
                    <td className={EC.td + right}>{fmt(r.cost)}</td>
                    <td className={EC.td}><Mark ok={c.purchaseFilled} /></td>
                    <td className={EC.td + right}>{c.purchaseFilled ? fmt(c.purchaseAmount) : '—'}</td>
                    <td className={EC.td}><Mark ok={c.pnlFilled} /></td>
                    <td className={EC.td + (c.balance !== null && c.balance < 0 ? ' text-rose-600 font-semibold' : right)}>{c.balance !== null ? fmt(c.balance) : '—'}</td>
                    <td className={EC.td + right}>{r.alerts}</td>
                    <td className={EC.td + ' text-center'}>
                      <button className={EC.button.tiny} onClick={() => setFocus(d)}>查看提醒</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 提醒列表 */}
      <div className={card}>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <StatTiles total={tileStats.total} fill={tileStats.fill} other={tileStats.other} />
          <div className="ml-auto flex flex-col items-end gap-2">
            <div className="text-xs text-slate-500">{LEVELS.find(l => l.key === level)?.label}层级 · 统计月份 {m}</div>
            <div className="flex items-center gap-1">
              {[['', '全部'], ['fill', '仅看未填报'], ['other', '仅看异常提示']].map(([k, label]) => (
                <button key={k} onClick={() => { setKind(k as '' | 'fill' | 'other'); setExpanded([]); }}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition ${kind === k ? 'bg-orange-600 text-white shadow-sm' : 'bg-slate-50 text-slate-600 hover:bg-slate-100'}`}>{label}</button>
              ))}
            </div>
          </div>
        </div>
        {focus && (
          <button onClick={() => setFocus('')} className="mb-3 px-3 py-1 rounded-full text-xs bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100">
            当前范围：{focus} ×
          </button>
        )}

        {level === 'group' && (
          /* 集团层级：先看各区域合计，点击展开具体项目部的提醒 */
          <table className={EC.table}>
            <thead>
              <tr>
                <th className={EC.th + ' w-10'} />
                <th className={EC.th}>区域</th>
                <th className={EC.th + right}>未填报</th>
                <th className={EC.th + right}>异常提示</th>
                <th className={EC.th + right}>异常数据合计</th>
                <th className={EC.th + ' text-center'}>状态</th>
              </tr>
            </thead>
            <tbody>
              {regionAlertRows.length === 0 && (
                <tr><td className={EC.td + ' text-center text-slate-400 py-8'} colSpan={6}>当前筛选条件下暂无提醒</td></tr>
              )}
              {regionAlertRows.map(r => {
                const open = expanded.includes(r.region);
                const depts = [...new Set(r.list.map(a => a.dept))];
                return (
                  <React.Fragment key={r.region}>
                    <tr onClick={() => r.total > 0 && toggleExpand(r.region)}
                      className={`transition ${r.total > 0 ? 'cursor-pointer hover:bg-orange-50/40' : 'bg-emerald-50/30'}`}>
                      <td className={EC.td + ' text-center text-slate-400'}>
                        {r.total > 0 && <span className={`inline-block transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>}
                      </td>
                      <td className={EC.td + ' font-medium text-slate-800'}>{r.region}</td>
                      <td className={EC.td + right + ' font-semibold tabular-nums ' + (r.fill ? 'text-amber-600' : 'text-slate-300')}>{r.fill || '—'}</td>
                      <td className={EC.td + right + ' font-semibold tabular-nums ' + (r.other ? 'text-rose-600' : 'text-slate-300')}>{r.other || '—'}</td>
                      <td className={EC.td + right + ' font-bold text-base tabular-nums ' + (r.total ? 'text-slate-800' : 'text-slate-300')}>{r.total}</td>
                      <td className={EC.td + ' text-center'}>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${r.total ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${r.total ? 'bg-rose-500' : 'bg-emerald-500'}`} />
                          {r.total ? `存在异常 ${r.total} 项` : '无异常'}
                        </span>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td className="p-0" colSpan={6}>
                          <div className="mx-4 my-2 px-4 py-3 bg-slate-50 rounded-lg border border-slate-200">
                            <div className="text-xs text-slate-500 mb-2">共涉及 {depts.length} 个项目部：{depts.join('、')}</div>
                            <div className="space-y-2">
                              {r.list.map(a => <AlertLine key={a.key} a={a} />)}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}

        {level !== 'group' && (shownAlerts.length === 0 ? (
          <div className="text-center text-slate-400 py-8 text-sm">
            {alerts.length === 0 ? `${m} 无需提醒，所有应填报数据均已填报` : '当前筛选条件下暂无提醒'}
          </div>
        ) : (
          <table className={EC.table}>
            <thead>
              <tr>
                <th className={EC.th + ' w-44'}>类型</th>
                <th className={EC.th + ' w-32'}>项目部</th>
                <th className={EC.th}>提醒内容</th>
              </tr>
            </thead>
            <tbody>
              {shownAlerts.map(a => (
                <tr key={a.key} className={TONE[a.type] === AMBER ? 'bg-amber-50/40' : TONE[a.type] === ROSE ? 'bg-rose-50/30' : ''}>
                  <td className={EC.td}><TypeTag type={a.type} /></td>
                  <td className={EC.td + ' font-medium text-slate-800'}>{a.dept}</td>
                  <td className={EC.td}>{a.content}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  );
}

function TypeTag({ type }: { type: string }) {
  return <span className={`inline-block whitespace-nowrap px-2 py-0.5 rounded border text-[11px] font-medium ${TONE_CLS[TONE[type] || BLUE]}`}>{type}</span>;
}

/** 顶部异常数据统计块 */
function StatTiles({ total, fill, other }: { total: number; fill: number; other: number }) {
  const tiles = [
    { label: '异常数据合计', value: total, cls: 'bg-slate-800 text-white' },
    { label: '未填报', value: fill, cls: 'bg-amber-500 text-white' },
    { label: '异常提示', value: other, cls: 'bg-rose-500 text-white' },
  ];
  return (
    <div className="flex items-stretch gap-2">
      {tiles.map(t => (
        <div key={t.label} className={`${t.cls} rounded-lg px-4 py-2 min-w-[112px]`}>
          <div className="text-[11px] opacity-80">{t.label}</div>
          <div className="text-2xl font-bold tabular-nums leading-tight">{t.value}</div>
        </div>
      ))}
    </div>
  );
}

/** 展开的单条提醒 */
function AlertLine({ a }: { a: Alert }) {
  const tone = TONE[a.type] || BLUE;
  const border = tone === AMBER ? 'border-l-amber-400' : tone === ROSE ? 'border-l-rose-400' : 'border-l-sky-400';
  return (
    <div className={`flex items-start gap-3 bg-white border border-slate-200 border-l-4 rounded-md px-3 py-2 ${border}`}>
      <div className="w-40 shrink-0 pt-0.5"><TypeTag type={a.type} /></div>
      <div className="w-28 shrink-0 text-sm font-medium text-slate-800">{a.dept}</div>
      <div className="text-sm text-slate-600">{a.content}</div>
    </div>
  );
}

function ProgressLine({ label, a, b }: { label: string; a: number; b: number }) {
  const p = pct(a, b);
  const color = p === 100 ? 'text-emerald-600' : p >= 60 ? 'text-orange-600' : 'text-rose-600';
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs text-slate-600">{label}</span>
        <span className={`text-xs font-semibold tabular-nums ${color}`}>{a}/{b}（{p}%）</span>
      </div>
      <Bar a={a} b={b} />
    </div>
  );
}
function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className={card}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-xl font-semibold text-slate-800 tabular-nums mt-1 ${tone || ''}`}>{value}</div>
      <div className="text-[11px] text-slate-400 mt-1">{sub}</div>
    </div>
  );
}
