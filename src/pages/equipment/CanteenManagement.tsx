/**
 * 设备管理 → 食堂管理
 *
 * 两个板块（按 项目部 × 月份 填报，数据存于 localStorage）：
 *  - 食堂采购汇总：列表页展示各项目部各月份的采购汇总，点击进入当月明细维护；
 *                  支持下载导入模板、CSV 导入
 *  - 食堂收支盈亏：收入/支出各项的本月数与累计数，合计、本期收支结余、本月结余自动计算
 */

import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EC, Input, Modal, Select, toast, useToast } from './_shared';
import { REGION_DEPTS } from './AdminVehicleLedger';
import { curMonth } from './vehicleCostStore';
import {
  CANTEEN_CATS, CAT_NAMES, CanteenMonth, Stock, getCanteen, listCanteenMonths, parsePurchaseCsv, patchCanteen,
  purchaseTemplateCsv, purchaseTotal, rowAmount, seedCanteen, stockPrevIsManual,
} from './canteenStore';

const DEPTS = [...new Set(Object.values(REGION_DEPTS).flat())];
const TABS = [
  { key: 'purchase', title: '食堂采购汇总', path: '/equipment/canteen/purchase' },
  { key: 'profit', title: '食堂收支盈亏', path: '/equipment/canteen/profit-loss' },
] as const;
type Tab = typeof TABS[number]['key'];

/** 收入明细中名称固定的行数（1.食堂消费 / 2.外来人员伙食费 / 3.其他），其余行名称可自定义 */
const FIXED_INCOME_NAMES = 3;

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => r2(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const right = ' text-right tabular-nums';

const downloadText = (filename: string, text: string) => {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
};

function NumCell({ v, on, readOnly = false }: { v: number; on?: (n: number) => void; readOnly?: boolean }) {
  return (
    <td className={EC.td + ' p-1.5'}>
      <Input type="number" value={v || ''} readOnly={readOnly}
        onChange={s => on?.(Number(s) || 0)}
        className={`!w-full !py-1.5 text-right tabular-nums ${readOnly ? '!border-transparent !bg-slate-50' : ''}`} />
    </td>
  );
}

function TextCell({ v, on, placeholder }: { v: string; on?: (s: string) => void; placeholder?: string }) {
  return (
    <td className={EC.td + ' p-1.5'}>
      <Input value={v} placeholder={placeholder} onChange={s => on?.(s)}
        className="!w-full !py-1.5" />
    </td>
  );
}

/** 金额文字：正数绿色、负数红色 */
function Balance({ n }: { n: number }) {
  const tone = n > 0 ? 'text-emerald-600' : n < 0 ? 'text-rose-600' : 'text-slate-700';
  return <span className={`font-semibold tabular-nums ${tone}`}>{fmt(n)}</span>;
}

export default function CanteenManagement({ tab }: { tab: Tab }) {
  const { ToastView } = useToast();
  const [editing, setEditing] = useState<{ dept: string; month: string } | null>(null);

  return (
    <div className="p-5">
      <ToastView />
      {/* 板块切换 */}
      <div className="flex items-center gap-2 mb-4">
        {TABS.map(t => (
          <Link key={t.key} to={t.path}
            className={`px-4 py-2 rounded-md text-sm font-medium transition ${tab === t.key ? 'bg-orange-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {t.title}
          </Link>
        ))}
      </div>

      {tab === 'purchase'
        ? (editing
          ? <PurchaseEditor key={`${editing.dept}__${editing.month}`} dept={editing.dept} month={editing.month} onBack={() => setEditing(null)} />
          : <PurchaseList onOpen={setEditing} />)
        : <ProfitPane />}
    </div>
  );
}

/* ==================== 一、食堂采购汇总 ==================== */

/** 列表页：各项目部 × 月份的采购汇总 */
function PurchaseList({ onOpen }: { onOpen: (t: { dept: string; month: string }) => void }) {
  const [deptSel, setDeptSel] = useState('');
  const [monthSel, setMonthSel] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newDept, setNewDept] = useState(DEPTS[0]);
  const [newMonth, setNewMonth] = useState(curMonth());

  const rows = useMemo(() => listCanteenMonths()
    .filter(r => (!deptSel || r.dept === deptSel) && (!monthSel || r.month === monthSel)), [deptSel, monthSel]);

  const create = () => {
    if (!newMonth) { toast('请选择月份', 'error'); return; }
    setCreateOpen(false);
    onOpen({ dept: newDept, month: newMonth });
  };

  return (
    <>
      <div className="bg-white rounded-xl border border-slate-200 p-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">项目部</span>
          <Select value={deptSel} onChange={setDeptSel}
            options={[{ value: '', label: '全部项目部' }, ...DEPTS.map(d => ({ value: d, label: d }))]} className="!w-36" />
          <span className="text-xs text-slate-500 ml-2">月份</span>
          <Input type="month" value={monthSel} onChange={setMonthSel} className="!w-36" />
          <div className="ml-auto">
            <button onClick={() => setCreateOpen(true)} className={EC.button.primary}>新增</button>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className={EC.table}>
          <thead>
            <tr>
              <th className={EC.th}>项目部</th>
              <th className={EC.th}>月份</th>
              {CANTEEN_CATS.map(c => <th key={c} className={EC.th + right}>{CAT_NAMES[c]}</th>)}
              <th className={EC.th + right}>金额合计（元）</th>
              <th className={EC.th}>主管</th>
              <th className={EC.th}>填表</th>
              <th className={EC.th}>填报日期</th>
              <th className={EC.th + ' text-center'}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td className={EC.td + ' text-center text-slate-400 py-8'} colSpan={11}>暂无数据，请点击「新增」维护月度食堂采购表</td></tr>
            )}
            {rows.map(r => (
              <tr key={`${r.dept}__${r.month}`} className="cursor-pointer hover:bg-orange-50/50" onClick={() => onOpen(r)}>
                <td className={EC.td}>{r.dept}</td>
                <td className={EC.td}>{r.month}</td>
                {CANTEEN_CATS.map(c => <td key={c} className={EC.td + right}>{fmt(r.total[c])}</td>)}
                <td className={EC.td + right + ' font-semibold text-slate-800'}>{fmt(r.total.amount)}</td>
                <td className={EC.td}>{r.manager || '—'}</td>
                <td className={EC.td}>{r.filler || '—'}</td>
                <td className={EC.td}>{r.fillDate || '—'}</td>
                <td className={EC.td + ' text-center'}>
                  <button className={EC.button.tiny} onClick={e => { e.stopPropagation(); onOpen(r); }}>查看详情</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 新增：选择项目部与月份 */}
      <Modal title="新增月度食堂采购表" open={createOpen} onClose={() => setCreateOpen(false)}
        footer={<>
          <button className={EC.button.ghost} onClick={() => setCreateOpen(false)}>取消</button>
          <button className={EC.button.primary} onClick={create}>确定</button>
        </>}>
        <div className="space-y-3">
          <div>
            <label className={EC.label}>项目部</label>
            <Select value={newDept} onChange={setNewDept} options={DEPTS.map(d => ({ value: d, label: d }))} className="!w-60" />
          </div>
          <div>
            <label className={EC.label}>月份</label>
            <Input type="month" value={newMonth} onChange={setNewMonth} className="!w-60" />
          </div>
          <div className="text-xs text-slate-400">若该项目部该月份已有采购表，将直接打开进行维护。</div>
        </div>
      </Modal>
    </>
  );
}

/** 详情 / 维护页：单个 项目部 × 月份 的采购表明细 */
function PurchaseEditor({ dept, month, onBack }: { dept: string; month: string; onBack: () => void }) {
  const [version, setVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const data: CanteenMonth = useMemo(() => getCanteen(dept, month), [dept, month, version]);

  /** 输入即保存 */
  const patch = (fn: (c: CanteenMonth) => CanteenMonth) => {
    patchCanteen(dept, month, fn);
    setVersion(v => v + 1);
  };

  const setStock = (key: 'stockPrev' | 'stockCur', cat: keyof Stock, n: number) =>
    patch(c => ({ ...c, [key]: { ...c[key], [cat]: n } }));

  /** 导入 CSV：覆盖当前月份的采购明细与库存 */
  const importCsv = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parsePurchaseCsv(String(reader.result || ''));
        patch(c => ({
          ...c, purchases: parsed.purchases,
          // 模板中「上月库存」未填写时保持跟随上月
          stockPrev: CANTEEN_CATS.some(k => parsed.stockPrev[k]) ? parsed.stockPrev : c.stockPrev,
          stockCur: parsed.stockCur,
        }));
        toast(`已导入 ${parsed.count} 行采购明细`, 'success');
      } catch (e) {
        toast(e instanceof Error ? e.message : '导入失败', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const [y, m] = month.split('-');
  const total = purchaseTotal(data.purchases);

  return (
    <>
      {/* 工具栏 */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <button className={EC.button.ghost} onClick={onBack}>← 返回列表</button>
        <span className="text-sm font-semibold text-slate-800 ml-1">食堂采购汇总 · {dept} · {month}</span>
        <div className="ml-auto flex items-center gap-2">
          <button className={EC.button.ghost} onClick={() => downloadText('食堂采购汇总_导入模板.csv', purchaseTemplateCsv())}>下载导入模板</button>
          <button className={EC.button.ghost} onClick={() => fileRef.current?.click()}>导入</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) importCsv(f); e.target.value = ''; }} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        {/* 表头：项目 / 年月 / 金额 / 签署 */}
        <div className="px-4 pt-4 pb-2 text-sm text-slate-700">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span>项目：{dept}</span>
            <span>{y} 年 {Number(m)} 月</span>
            <span>金额：<span className="font-semibold tabular-nums">{fmt(total.amount)}</span> 元</span>
            <span className="ml-auto text-xs text-slate-400">填写内容自动保存</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mt-2">
            <label className="flex items-center gap-1">主管：<Input value={data.manager} onChange={v => patch(c => ({ ...c, manager: v }))} className="!w-28 !py-1" /></label>
            <label className="flex items-center gap-1">填表：<Input value={data.filler} onChange={v => patch(c => ({ ...c, filler: v }))} className="!w-28 !py-1" /></label>
            <label className="flex items-center gap-1">填报日期：<Input type="date" value={data.fillDate} onChange={v => patch(c => ({ ...c, fillDate: v }))} className="!w-40 !py-1" /></label>
            <div className="ml-auto">
              <button className={EC.button.ghost} onClick={() => patch(c => ({
                ...c,
                purchases: [...c.purchases, { id: `${Date.now()}`, date: '', cats: { main: 0, side: 0, seasoning: 0, oil: 0, drink: 0 } }],
              }))}>增加一行</button>
            </div>
          </div>
        </div>

        <table className={EC.table}>
          <thead>
            <tr>
              <th className={EC.th + ' text-center'}>日期</th>
              {CANTEEN_CATS.map(c => <th key={c} className={EC.th + right}>{CAT_NAMES[c]}</th>)}
              <th className={EC.th + right}>金额</th>
              <th className={EC.th + ' text-center'}>操作</th>
            </tr>
          </thead>
          <tbody>
            {data.purchases.map((r, i) => (
              <tr key={r.id}>
                <td className={EC.td + ' p-1.5'}>
                  <Input type="date" value={r.date} onChange={v => patch(c => ({
                    ...c, purchases: c.purchases.map((x, idx) => idx === i ? { ...x, date: v } : x),
                  }))} className="!w-full !py-1.5" />
                </td>
                {CANTEEN_CATS.map(cat => (
                  <NumCell key={cat} v={r.cats[cat]} on={n => patch(c => ({
                    ...c,
                    purchases: c.purchases.map((x, idx) => idx === i ? { ...x, cats: { ...x.cats, [cat]: n } } : x),
                  }))} />
                ))}
                <td className={EC.td + right + ' font-medium text-slate-800'}>{r.date || rowAmount(r) > 0 ? fmt(rowAmount(r)) : ''}</td>
                <td className={EC.td + ' p-1.5 text-center whitespace-nowrap'}>
                  <button className={EC.button.danger + ' !px-2 !py-1 !text-[12px] whitespace-nowrap'}
                    onClick={() => patch(c => ({ ...c, purchases: c.purchases.filter((_, idx) => idx !== i) }))}>删除</button>
                </td>
              </tr>
            ))}
            {([['stockPrev', '上月库存'], ['stockCur', '当月库存']] as const).map(([key, label]) => (
              <tr key={key} className="bg-slate-50/60">
                <td className={EC.td + ' font-medium'}>{label}
                  {key === 'stockPrev' && !stockPrevIsManual(data) && CANTEEN_CATS.some(k => data.stockPrev[k] > 0) &&
                    <span className="ml-1 text-[11px] font-normal text-slate-400">（取自上月当月库存）</span>}
                </td>
                {CANTEEN_CATS.map(cat => <NumCell key={cat} v={data[key][cat]} on={n => setStock(key, cat, n)} />)}
                <td className={EC.td + right + ' font-medium text-slate-800'}>{fmt(rowAmount({ id: '', date: '', cats: data[key] }))}</td>
              </tr>
            ))}
            <tr className="bg-orange-50/60 font-semibold text-slate-800">
              <td className={EC.td}>合计</td>
              {CANTEEN_CATS.map(cat => <td key={cat} className={EC.td + right}>{fmt(total[cat])}</td>)}
              <td className={EC.td + right}>{fmt(total.amount)}</td>
            </tr>
          </tbody>
        </table>
        <div className="px-4 py-2 text-xs text-slate-500 border-t border-slate-100">注：具体采购清单作为附件。</div>
      </div>
    </>
  );
}

/* ==================== 二、食堂收支盈亏 ==================== */

function ProfitPane() {
  const [dept, setDept] = useState(DEPTS[0]);
  const [month, setMonth] = useState(curMonth());
  const [version, setVersion] = useState(0);

  const data: CanteenMonth = useMemo(() => getCanteen(dept, month), [dept, month, version]);

  /** 输入即保存 */
  const patch = (fn: (c: CanteenMonth) => CanteenMonth) => {
    patchCanteen(dept, month, fn);
    setVersion(v => v + 1);
  };

  const setItem = (key: 'income' | 'expense', i: number, field: 'name' | 'cur' | 'cum', value: string | number) =>
    patch(c => ({ ...c, [key]: c[key].map((it, idx) => idx === i ? { ...it, [field]: value } : it) }));

  /* ==================== 盈亏表派生值 ==================== */
  const sumOf = (key: 'income' | 'expense', field: 'cur' | 'cum') =>
    r2(data[key].reduce((s, it) => s + (it[field] || 0), 0));
  const incomeCur = sumOf('income', 'cur');
  const incomeCum = sumOf('income', 'cum');
  const expenseCur = sumOf('expense', 'cur');
  const expenseCum = sumOf('expense', 'cum');
  /** 四、本期收支结余 = 上期结余 + 收入合计 − 支出合计 */
  const balanceCur = r2(data.openingCur + incomeCur - expenseCur);
  const balanceCum = r2(data.openingCum + incomeCum - expenseCum);
  /** 本月结余 = 收入合计 − 支出合计 */
  const monthCur = r2(incomeCur - expenseCur);
  const monthCum = r2(incomeCum - expenseCum);

  /** 左右成对的明细行：左 = 收入明细，右 = 支出明细 */
  const pairs = [0, 1, 2, 3, 4];
  const remark = (r: number) => data.remarks[r] || '';
  const setRemark = (r: number, v: string) =>
    patch(c => {
      const remarks = [...c.remarks];
      remarks[r] = v;
      return { ...c, remarks };
    });

  const signFields: [keyof Pick<CanteenMonth, 'approver' | 'finance' | 'deptAuditor' | 'maker'>, string][] = [
    ['approver', '审批人'], ['finance', '财务审核'], ['deptAuditor', '部门审核'], ['maker', '制表人'],
  ];

  return (
    <>
      {/* 筛选条 */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">项目部</span>
          <Select value={dept} onChange={setDept}
            options={DEPTS.map(d => ({ value: d, label: d }))} className="!w-36" />
          <span className="text-xs text-slate-500 ml-2">月份</span>
          <Input type="month" value={month} onChange={setMonth} className="!w-36" />
          <div className="ml-auto text-xs text-slate-400">填写内容自动保存</div>
        </div>
      </div>

      <div className="text-center text-base font-semibold text-slate-800 mb-3">项目食堂收支盈亏表</div>
      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <div className="px-4 pt-4 pb-2 text-sm text-slate-700 flex flex-wrap items-center gap-6">
          <label className="flex items-center gap-1">时间：
            <Input type="date" value={data.fillDate} onChange={v => patch(c => ({ ...c, fillDate: v }))} className="!w-40 !py-1" />
          </label>
          <span>项目：{dept}</span>
          <span>单位：（元）</span>
        </div>

        <table className={EC.table}>
          <thead>
            <tr>
              <th className={EC.th}>项目名称</th>
              <th className={EC.th + right}>本月数</th>
              <th className={EC.th + right}>累计数</th>
              <th className={EC.th}>项目名称</th>
              <th className={EC.th + right}>本月数</th>
              <th className={EC.th + right}>累计数</th>
              <th className={EC.th}>备注</th>
            </tr>
          </thead>
          <tbody>
            {/* 一、上期结余 | 三、支出 */}
            <tr>
              <td className={EC.td + ' font-medium'}>一、上期结余</td>
              <NumCell v={data.openingCur} on={n => patch(c => ({ ...c, openingCur: n }))} />
              <NumCell v={data.openingCum} on={n => patch(c => ({ ...c, openingCum: n }))} />
              <td className={EC.td + ' font-medium'}>三、支出</td>
              <td className={EC.td} /><td className={EC.td} />
              <TextCell v={remark(0)} on={v => setRemark(0, v)} />
            </tr>
            {/* 二、收入 | （一）伙食支出 */}
            <tr>
              <td className={EC.td + ' font-medium'}>二、收入</td>
              <td className={EC.td} /><td className={EC.td} />
              <td className={EC.td + ' font-medium'}>（一）伙食支出</td>
              <td className={EC.td} /><td className={EC.td} />
              <TextCell v={remark(1)} on={v => setRemark(1, v)} />
            </tr>
            {/* （一）伙食收入（标题行，右侧为支出明细第 1 项） */}
            <tr>
              <td className={EC.td + ' font-medium'}>（一）伙食收入</td>
              <td className={EC.td} /><td className={EC.td} />
              {(() => { const it = data.expense[0]; return (
                <>
                  <td className={EC.td}>{it.name}</td>
                  <NumCell v={it.cur} on={n => setItem('expense', 0, 'cur', n)} />
                  <NumCell v={it.cum} on={n => setItem('expense', 0, 'cum', n)} />
                </>
              ); })()}
              <TextCell v={remark(2)} on={v => setRemark(2, v)} />
            </tr>
            {/* 收入明细 1~5 | 支出明细 2~5 */}
            {pairs.map(i => {
              const inc = data.income[i];
              const exp = data.expense[i + 1];
              const r = 3 + i;
              return (
                <tr key={i}>
                  {i < FIXED_INCOME_NAMES
                    ? <td className={EC.td + ' pl-6'}>{inc.name}</td>
                    : <TextCell v={inc.name} placeholder="（自定义项目）" on={v => setItem('income', i, 'name', v)} />}
                  <NumCell v={inc.cur} on={n => setItem('income', i, 'cur', n)} />
                  <NumCell v={inc.cum} on={n => setItem('income', i, 'cum', n)} />
                  {exp ? (
                    <>
                      <td className={EC.td}>{exp.name}</td>
                      <NumCell v={exp.cur} on={n => setItem('expense', i + 1, 'cur', n)} />
                      <NumCell v={exp.cum} on={n => setItem('expense', i + 1, 'cum', n)} />
                    </>
                  ) : <td className={EC.td} colSpan={3} />}
                  <TextCell v={remark(r)} on={v => setRemark(r, v)} />
                </tr>
              );
            })}
            {/* 收入合计 | 支出合计 */}
            <tr className="bg-slate-50 font-semibold text-slate-800">
              <td className={EC.td}>收入合计</td>
              <td className={EC.td + right}>{fmt(incomeCur)}</td>
              <td className={EC.td + right}>{fmt(incomeCum)}</td>
              <td className={EC.td}>支出合计</td>
              <td className={EC.td + right}>{fmt(expenseCur)}</td>
              <td className={EC.td + right}>{fmt(expenseCum)}</td>
              <TextCell v={remark(8)} on={v => setRemark(8, v)} />
            </tr>
            {/* 四、本期收支结余 */}
            <tr className="bg-orange-50/60 font-semibold text-slate-800">
              <td className={EC.td} colSpan={3}>四、本期收支结余</td>
              <td className={EC.td + right}><Balance n={balanceCur} /></td>
              <td className={EC.td + right}><Balance n={balanceCum} /></td>
              <td className={EC.td} colSpan={2} />
            </tr>
            {/* 本月结余 */}
            <tr className="font-semibold text-slate-800">
              <td className={EC.td} colSpan={3} />
              <td className={EC.td}>本月结余</td>
              <td className={EC.td + right}><Balance n={monthCur} /></td>
              <td className={EC.td + right}><Balance n={monthCum} /></td>
              <TextCell v={remark(10)} on={v => setRemark(10, v)} />
            </tr>
          </tbody>
        </table>

        <div className="px-4 py-3 text-sm text-slate-700 flex flex-wrap items-center gap-x-8 gap-y-2 border-t border-slate-100">
          {signFields.map(([key, label]) => (
            <label key={key} className="flex items-center gap-1">{label}：
              <Input value={data[key]} onChange={v => patch(c => ({ ...c, [key]: v }))} className="!w-28 !py-1" />
            </label>
          ))}
        </div>
      </div>
    </>
  );
}

/** 首次打开时写入演示数据（第一个项目部当月） */
seedCanteen(DEPTS[0]);
