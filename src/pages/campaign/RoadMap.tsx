/**
 * 养护路线地图：集团在养路线可视化（Leaflet + 免费瓦片，无需 key）
 *  - 底图可切换：标准图（OSM）/ 浅色图（CARTO）/ 卫星图（Esri）/ 无底图（离线仅看路线）
 *  - 路线按道路类型分色：高速=橙色粗线 / 国省道=蓝色中粗线 / 农村道路=绿色虚线；图例点击开关类型
 *  - 点击路线弹窗：路线信息（类型/桩号/里程）+ 关联项目（项目部/区域/工期）
 *  - 路线台账 CSV 导入/导出（每行一个坐标点，同一路线按行序聚合），导入后地图实时刷新
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { M, Input, Modal, Select, useToast, fmtNum } from './_shared';
import { getProjects, genId } from './campaignStore';
import {
  getRoadRoutes, saveRoadRoutes, lengthKm, routesToCsv, parseRoutesCsv,
  ROAD_TYPE_LABELS, type RoadRoute, type RoadType,
} from './roadRouteStore';

/* 路线样式（按道路类型） */
const ROAD_STYLES: Record<RoadType, { color: string; weight: number; dash?: string }> = {
  expressway: { color: '#f97316', weight: 5 },
  national: { color: '#0284c7', weight: 3.5 },
  rural: { color: '#16a34a', weight: 3, dash: '7 5' },
};

/* 底图选项（全部免费、无需 key；none=离线模式仅渲染路线） */
const TILES: Record<string, { label: string; url: string; attr: string }> = {
  standard: { label: '标准图（OSM）', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap' },
  light: { label: '浅色图（CARTO）', url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', attr: '© OpenStreetMap © CARTO' },
  satellite: { label: '卫星图（Esri）', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: '© Esri' },
  none: { label: '无底图（离线）', url: '', attr: '' },
};

const download = (filename: string, content: string, mime: string) => {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
};

const r1 = (n: number) => Math.round(n * 10) / 10;

export default function RoadMap() {
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(v => v + 1);
  const toast = useToast();

  const routes = useMemo(() => getRoadRoutes(), [version]);
  const projects = useMemo(() => getProjects(), [version]);

  const [visible, setVisible] = useState<Record<RoadType, boolean>>({
    expressway: true, national: true, rural: true,
  });
  const [tileKey, setTileKey] = useState('standard');
  const [selected, setSelected] = useState<string | null>(null);   // 高亮路线（null=全部正常显示）

  /* ===== 新增路线（手工勾绘：路线名称 + 逐点经纬度） ===== */
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState<{ name: string; roadType: RoadType; pileRange: string }>({
    name: '', roadType: 'expressway', pileRange: '',
  });
  const [points, setPoints] = useState<{ lng: string; lat: string }[]>([
    { lng: '', lat: '' }, { lng: '', lat: '' },
  ]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const openAdd = () => {
    setForm({ name: '', roadType: 'expressway', pileRange: '' });
    setPoints([{ lng: '', lat: '' }, { lng: '', lat: '' }]);
    setPasteOpen(false);
    setPasteText('');
    setAddOpen(true);
  };

  const onSave = () => {
    const name = form.name.trim();
    if (!name) { toast('请填写路线名称', 'error'); return; }
    if (points.length < 2) { toast('坐标点至少需要 2 个', 'error'); return; }
    const pts = points.map(p => [Number(p.lng), Number(p.lat)] as [number, number]);
    const bad = pts.find(pt => !Number.isFinite(pt[0]) || !Number.isFinite(pt[1]));
    if (bad) { toast('存在无效坐标：经纬度必须为数字（十进制度，如 120.123456）', 'error'); return; }
    const route: RoadRoute = {
      id: genId('rr'), name, roadType: form.roadType,
      pileRange: form.pileRange.trim() || undefined, polyline: pts,
    };
    saveRoadRoutes([...routes, route]);
    setAddOpen(false);
    setSelected(route.id);          // 创建后直接高亮定位到新路线
    refresh();
    toast(`已新增路线「${name}」（${pts.length} 个坐标点），已在地图上标记`, 'success');
  };

  /** 批量粘贴：每行一个点（经度,纬度；支持逗号/空格/tab 分隔），追加到坐标点列表 */
  const applyPaste = () => {
    const pts = pasteText.split(/\n+/).map(l => l.trim()).filter(Boolean)
      .map(line => {
        const m = line.split(/[,，\s\t]+/).filter(Boolean);
        return { lng: m[0] || '', lat: m[1] || '' };
      })
      .filter(p => p.lng && p.lat);
    if (!pts.length) { toast('未解析到坐标（每行格式：经度,纬度，如 120.123456,30.123456）', 'error'); return; }
    setPoints(prev => [...prev.filter(p => p.lng || p.lat), ...pts]);
    setPasteText('');
    toast(`已追加 ${pts.length} 个坐标点`, 'success');
  };
  const fileRef = useRef<HTMLInputElement>(null);

  /* ===== 统计 ===== */
  const stats = useMemo(() => {
    const kmOf = (list: RoadRoute[]) => r1(list.reduce((s, r) => s + lengthKm(r), 0));
    return {
      total: routes.length,
      totalKm: kmOf(routes),
      cells: (['expressway', 'national', 'rural'] as RoadType[]).map(t => {
        const list = routes.filter(r => r.roadType === t);
        return { type: t, count: list.length, km: kmOf(list) };
      }),
    };
  }, [routes]);

  /* ===== Leaflet 地图（初始化一次） ===== */
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const groupRef = useRef<L.LayerGroup | null>(null);
  const fittedRef = useRef(false);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    mapRef.current = L.map(mapElRef.current, { center: [29.2, 120.2], zoom: 7 });
    return () => { mapRef.current?.remove(); mapRef.current = null; };
  }, []);

  /* 底图切换 */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    tileRef.current?.remove();
    tileRef.current = null;
    const t = TILES[tileKey];
    if (t.url) tileRef.current = L.tileLayer(t.url, { attribution: t.attr, maxZoom: 18 }).addTo(map);
  }, [tileKey]);

  /* 路线图层（随台账 / 类型开关 / 高亮选中变动；首次加载后缩放到全部路线） */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    groupRef.current?.remove();
    const group = L.layerGroup().addTo(map);
    groupRef.current = group;

    let selLine: L.Polyline | null = null;
    for (const r of routes) {
      if (!visible[r.roadType] || r.polyline.length < 2) continue;
      const st = ROAD_STYLES[r.roadType];
      const isSel = selected === r.id;
      const dimmed = selected !== null && !isSel;
      /* 高亮路线：白色描边（casing）衬托主色加粗，其余路线淡显 */
      if (isSel) {
        L.polyline(r.polyline as L.LatLngExpression[], {
          color: '#ffffff', weight: st.weight + 10, opacity: 0.95,
        }).addTo(group);
      }
      const line = L.polyline(r.polyline as L.LatLngExpression[], {
        color: st.color, weight: st.weight + (isSel ? 4 : 0),
        opacity: dimmed ? 0.12 : 0.9, dashArray: st.dash,
      });
      const p = r.projectId ? projects.find(x => x.id === r.projectId) : undefined;
      const km = r1(lengthKm(r));
      line.bindPopup(
        `<div style="min-width:230px">
          <div style="font-weight:700;color:#c2410c;font-size:13px">${r.name}</div>
          <div style="color:#64748b;font-size:11px;margin:2px 0 6px">${ROAD_TYPE_LABELS[r.roadType]}${r.pileRange ? ' · ' + r.pileRange : ''} · 里程约 ${km} km</div>
          ${p ? `<div style="font-size:11px;line-height:1.8;color:#334155">
            关联项目：<b>${p.shortName || p.name}</b><br/>
            ${p.region || '—'} · ${p.dept || '—'} · 填报人 ${p.reporter || '—'}<br/>
            工期 ${p.startDate || '—'} ~ ${p.endDate || '—'}
          </div>` : '<div style="font-size:11px;color:#94a3b8">未关联项目</div>'}
        </div>`);
      line.on('click', () => setSelected(r.id));
      line.on('mouseover', e => { if (!selected) (e.target as L.Polyline).setStyle({ weight: st.weight + 3 }); });
      line.on('mouseout', e => { if (!selected) (e.target as L.Polyline).setStyle({ weight: st.weight }); });
      line.addTo(group);
      if (isSel) selLine = line;
    }

    /* 选中高亮：缩放定位到该路线并弹出信息卡 */
    if (selLine) {
      map.fitBounds(selLine.getBounds().pad(0.25), { animate: true });
      selLine.openPopup();
    }

    if (!fittedRef.current && routes.length) {
      const pts = routes.flatMap(r => r.polyline as L.LatLngExpression[]);
      map.fitBounds(L.latLngBounds(pts).pad(0.08), { animate: false });
      fittedRef.current = true;
    }
  }, [routes, visible, projects, selected]);

  /* ===== CSV 导入 / 导出 ===== */
  const onImportFile = async (f: File) => {
    const text = await f.text();
    const list = parseRoutesCsv(text);
    if (!list.length) {
      toast('未解析到有效路线（表头需含 路线ID,路线名称,道路类型,桩号范围,项目ID,经度,纬度）', 'error');
      return;
    }
    const merged = new Map(getRoadRoutes().map(r => [r.id, r]));
    for (const r of list) merged.set(r.id, r);   // 同 ID 覆盖
    saveRoadRoutes([...merged.values()]);
    fittedRef.current = false;                   // 导入后重新缩放到全部路线
    refresh();
    toast(`已导入 ${list.length} 条路线（台账合计 ${merged.size} 条）`, 'success');
  };

  const onExport = () => {
    download(`养护路线台账_${new Date().toISOString().slice(0, 10)}.csv`, routesToCsv(routes), 'text/csv;charset=utf-8');
    toast(`已导出 ${routes.length} 条路线台账 CSV`, 'success');
  };

  const card = 'bg-white border border-slate-200 rounded-xl px-4 py-3';

  return (
    <div>
      {/* 规则说明 */}
      <div className="bg-orange-50/70 border border-orange-200 rounded-xl px-4 py-3 mb-4 text-xs text-orange-800 leading-relaxed">
        <span className="font-bold">在养路线地图：</span>
        集团当前在养路线按道路类型分色展示（高速=橙色粗线 / 国省道=蓝色中粗线 / 农村道路=绿色虚线）；
        点击地图上的路线或「路线列表」中的路线可<span className="font-bold">高亮定位</span>该路线（白色描边衬托加粗，其余路线淡显，并缩放定位、弹出路线信息与关联项目）；
        图例可开关类型；底图可切换标准图 / 浅色图 / 卫星图 / 无底图（离线仅看路线）；
        可「新增路线」在线勾绘路段（路线名称 + 逐点经纬度，保存即上图）。
        支持路线台账 CSV 导入/导出（每行一个坐标点，同一路线按行序聚合为折线，坐标请使用 WGS84 经纬度）。
      </div>

      {/* 统计卡片 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div className={`${card} bg-orange-500 border-orange-500 text-white`}>
          <div className="text-xs opacity-90">在养路线</div>
          <div className="text-xl font-bold mt-1">{stats.total} <span className="text-xs font-normal">条</span>
            <span className="ml-2 text-sm">共 {fmtNum(stats.totalKm)} km</span></div>
        </div>
        {stats.cells.map(c => (
          <div key={c.type} className={card}>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="w-4 h-[3px] rounded-full" style={{ background: ROAD_STYLES[c.type].color }} />
              {ROAD_TYPE_LABELS[c.type]}
            </div>
            <div className="text-xl font-bold mt-1 text-slate-800">
              {c.count} <span className="text-xs font-normal text-slate-400">条</span>
              <span className="ml-2 text-sm text-slate-500">{fmtNum(c.km)} km</span>
            </div>
          </div>
        ))}
      </div>

      {/* 工具栏：类型开关 + 底图切换 + 导入导出 */}
      <div className="flex flex-wrap items-center gap-2 p-3 bg-white border border-slate-200 rounded-xl mb-3">
        {(['expressway', 'national', 'rural'] as RoadType[]).map(t => {
          const n = routes.filter(r => r.roadType === t).length;
          return (
            <button key={t} onClick={() => setVisible(v => ({ ...v, [t]: !v[t] }))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition ${
                visible[t]
                  ? 'border-slate-300 bg-slate-50 text-slate-700'
                  : 'border-slate-200 bg-white text-slate-300 line-through'}`}>
              <span className="w-4 h-[3px] rounded-full" style={{ background: ROAD_STYLES[t].color }} />
              {ROAD_TYPE_LABELS[t]}（{n} 条）
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2">
          <button className={M.button.primary} onClick={openAdd}>新增路线</button>
          <div className="w-40">
            <Select value={tileKey} onChange={setTileKey}
              options={Object.entries(TILES).map(([k, t]) => ({ value: k, label: t.label }))} />
          </div>
          <button className={M.button.ghost} onClick={() => fileRef.current?.click()}>导入 CSV</button>
          <button className={M.button.ghost} onClick={onExport}>导出 CSV</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) onImportFile(f);
              e.target.value = '';
            }} />
        </div>
      </div>

      {/* 路线列表（点击高亮定位，再次点击取消） */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 mb-3">
        <div className="flex items-center justify-between mb-2">
          <div className="text-xs text-slate-500">路线列表（点击高亮并定位到该路线，再次点击取消高亮）</div>
          {selected && (
            <button className="text-xs text-orange-600 hover:underline" onClick={() => setSelected(null)}>
              取消高亮
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {routes.map(r => {
            const st = ROAD_STYLES[r.roadType];
            const isSel = selected === r.id;
            return (
              <button key={r.id} onClick={() => setSelected(isSel ? null : r.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition whitespace-nowrap ${
                  isSel
                    ? 'bg-orange-50 border-orange-300 text-orange-700 font-medium shadow-sm'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}`}>
                <span className="w-4 h-[3px] rounded-full" style={{ background: st.color }} />
                {r.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* 地图 */}
      <div className="bg-white border border-slate-200 rounded-xl p-2">
        <div ref={mapElRef} className="h-[560px] w-full rounded-lg overflow-hidden z-0" />
      </div>

      {/* ===== 新增路线弹窗：路线名称 + 逐点经纬度，保存后在标准图上标记该路段 ===== */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="新增路线（勾绘路段）" width="max-w-2xl"
        footer={<>
          <button className={M.button.ghost} onClick={() => setAddOpen(false)}>取消</button>
          <button className={M.button.primary} onClick={onSave}>保存并在地图上标记</button>
        </>}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
          <div>
            <label className={M.label}>路线名称 *</label>
            <Input value={form.name} onChange={v => setForm(f => ({ ...f, name: v }))} placeholder="如：杭金衢高速" />
          </div>
          <div>
            <label className={M.label}>道路类型 *（决定线条颜色）</label>
            <Select value={form.roadType} onChange={v => setForm(f => ({ ...f, roadType: v as RoadType }))}
              options={[
                { value: 'expressway', label: '高速公路（橙）' },
                { value: 'national', label: '国省道（蓝）' },
                { value: 'rural', label: '农村道路（绿虚线）' },
              ]} />
          </div>
          <div>
            <label className={M.label}>桩号范围（选填）</label>
            <Input value={form.pileRange} onChange={v => setForm(f => ({ ...f, pileRange: v }))} placeholder="如：K300+000～K380+000" />
          </div>
        </div>

        <div className="flex items-center justify-between mb-2">
          <label className="text-xs font-medium text-slate-600">
            坐标点（WGS84 十进制度，按点序号顺序连线成路段折线，至少 2 个点）
          </label>
          <div className="flex gap-2">
            <button className={M.button.tiny} onClick={() => setPasteOpen(o => !o)}>
              {pasteOpen ? '收起批量粘贴' : '批量粘贴坐标'}
            </button>
            <button className={M.button.tinyOrange}
              onClick={() => setPoints(ps => [...ps, { lng: '', lat: '' }])}>+ 添加点</button>
          </div>
        </div>

        {pasteOpen && (
          <div className="mb-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <textarea value={pasteText} onChange={e => setPasteText(e.target.value)} rows={4}
              placeholder="每行一个点：经度,纬度（支持逗号/空格/tab 分隔），如：&#10;120.123456,30.123456&#10;120.234567,30.234567"
              className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs font-mono outline-none focus:ring-1 focus:ring-orange-500" />
            <div className="flex justify-end mt-2">
              <button className={M.button.tiny} onClick={applyPaste}>解析并追加到坐标点列表</button>
            </div>
          </div>
        )}

        <div className="border border-slate-200 rounded-lg overflow-hidden max-h-72 overflow-y-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500">
                <th className="px-3 py-2 border-b border-slate-200 font-medium w-16">点序号</th>
                <th className="px-3 py-2 border-b border-slate-200 font-medium">经度（lng）</th>
                <th className="px-3 py-2 border-b border-slate-200 font-medium">纬度（lat）</th>
                <th className="px-3 py-2 border-b border-slate-200 font-medium w-14">操作</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p, i) => (
                <tr key={i} className="border-b border-slate-100 last:border-b-0">
                  <td className="px-3 py-1.5 text-center text-slate-400 font-mono">{i + 1}</td>
                  <td className="px-2 py-1.5">
                    <Input type="number" step="0.000001" value={p.lng} placeholder="120.123456"
                      onChange={v => setPoints(ps => ps.map((x, j) => j === i ? { ...x, lng: v } : x))}
                      className="!w-40 !py-1 !text-xs font-mono text-right" />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input type="number" step="0.000001" value={p.lat} placeholder="30.123456"
                      onChange={v => setPoints(ps => ps.map((x, j) => j === i ? { ...x, lat: v } : x))}
                      className="!w-40 !py-1 !text-xs font-mono text-right" />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <button className="text-rose-500 hover:text-rose-700 text-xs disabled:text-slate-300"
                      disabled={points.length <= 2}
                      onClick={() => setPoints(ps => ps.filter((_, j) => j !== i))}>删除</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">
          说明：保存后该路段将按道路类型颜色显示在当前底图（标准图）上，并自动高亮定位；
          点越多折线越贴合实际线形（建议沿线每 2~5 km 一个控制点，转弯处加密）。
        </p>
      </Modal>
    </div>
  );
}
