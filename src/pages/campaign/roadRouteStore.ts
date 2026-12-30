/**
 * 养护路线台账 store（localStorage）
 *  - 路线 = 折线坐标序列 [lng, lat]（GCJ02/BD09 需先转换为 WGS84）
 *  - 道路类型：高速公路 / 国省道 / 农村道路
 *  - 里程：Haversine 逐段累计
 *  - CSV 导入/导出：每行一个坐标点（路线ID,路线名称,道路类型,桩号范围,项目ID,经度,纬度），
 *    同一路线 ID 的行按出现顺序聚合为一条折线，导入时同 ID 覆盖已有路线
 */

export type RoadType = 'expressway' | 'national' | 'rural';

export interface RoadRoute {
  id: string;
  name: string;
  roadType: RoadType;
  pileRange?: string;
  projectId?: string;            // 关联百日攻坚项目（点击路线弹窗展示项目信息）
  polyline: [number, number][];  // [lng, lat]
}

export const ROAD_TYPE_LABELS: Record<RoadType, string> = {
  expressway: '高速公路',
  national: '国省道',
  rural: '农村道路',
};

const KEY = 'md_road_routes_v2';

/* ==================== 里程（Haversine） ==================== */

const segKm = (a: [number, number], b: [number, number]) => {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
};

export const lengthKm = (r: RoadRoute): number => {
  let s = 0;
  for (let i = 1; i < r.polyline.length; i++) s += segKm(r.polyline[i - 1], r.polyline[i]);
  return s;
};

/* ==================== 种子数据（演示用粗绘折线，后续可用 CSV 导入精确坐标） ==================== */

const seed = (): RoadRoute[] => [
  {
    id: 'rr_hzjq', name: '杭金衢高速', roadType: 'expressway',
    pileRange: 'K300+000～K380+000', projectId: 'cp_seed_1',
    polyline: [[120.15, 30.27], [120.24, 29.71], [120.08, 29.55], [119.65, 29.08], [119.17, 29.03], [118.87, 28.97]],
  },
  {
    id: 'rr_ytw', name: '甬台温高速', roadType: 'expressway',
    pileRange: 'K1580+000～K1650+000', projectId: 'cp_seed_2',
    polyline: [[121.55, 29.88], [121.40, 29.66], [121.40, 29.30], [121.10, 28.80], [121.42, 28.66], [121.20, 28.40], [120.95, 28.20], [120.70, 28.00]],
  },
  {
    id: 'rr_hy', name: '杭甬高速', roadType: 'expressway',
    pileRange: 'K0+000～K145+000',
    polyline: [[120.15, 30.27], [120.58, 30.01], [121.10, 29.95], [121.35, 29.90], [121.55, 29.88]],
  },
  {
    id: 'rr_hn', name: '杭宁高速', roadType: 'expressway',
    polyline: [[120.15, 30.27], [120.10, 30.60], [120.09, 30.87]],
  },
  {
    id: 'rr_hxj', name: '杭新景高速', roadType: 'expressway',
    polyline: [[120.15, 30.27], [119.90, 29.95], [119.70, 29.80], [119.30, 29.47], [118.95, 29.15], [118.87, 28.97]],
  },
  {
    id: 'rr_yj', name: '甬金高速', roadType: 'expressway',
    polyline: [[121.55, 29.88], [121.30, 29.60], [120.90, 29.50], [120.60, 29.35], [120.35, 29.40], [120.08, 29.55]],
  },
  {
    id: 'rr_jlw', name: '金丽温高速', roadType: 'expressway',
    polyline: [[119.65, 29.08], [119.55, 28.75], [119.92, 28.45], [120.15, 28.20], [120.70, 28.00]],
  },
  {
    id: 'rr_sjh', name: '申嘉湖高速', roadType: 'expressway',
    polyline: [[120.75, 30.75], [120.50, 30.70], [120.30, 30.55], [120.09, 30.87]],
  },
  {
    id: 'rr_hzwan', name: '杭州湾跨海大桥', roadType: 'expressway',
    pileRange: 'K50+000～K60+000',
    polyline: [[121.03, 30.35], [121.20, 30.25], [121.40, 30.18], [121.60, 30.10]],
  },
  {
    id: 'rr_tj', name: '台金高速', roadType: 'expressway',
    polyline: [[121.42, 28.66], [121.05, 28.90], [120.75, 29.05], [119.65, 29.08]],
  },
  {
    id: 'rr_g320', name: 'G320国道', roadType: 'national',
    pileRange: 'K180+000～K310+000',
    polyline: [[120.75, 30.75], [120.30, 30.30], [120.15, 30.27], [119.96, 30.05], [119.70, 29.80], [119.30, 29.47]],
  },
  {
    id: 'rr_g104', name: 'G104国道', roadType: 'national',
    polyline: [[119.90, 31.00], [120.09, 30.87], [120.15, 30.27], [120.58, 30.01], [120.60, 29.60], [121.00, 29.15], [121.10, 28.80], [121.42, 28.66], [121.20, 28.40], [120.70, 28.00]],
  },
  {
    id: 'rr_g330', name: 'G330国道', roadType: 'national',
    polyline: [[120.70, 28.00], [120.15, 28.20], [119.92, 28.45], [119.90, 28.90], [119.65, 29.08]],
  },
  {
    id: 'rr_g228', name: 'G228国道（沿海）', roadType: 'national',
    polyline: [[121.55, 29.88], [121.60, 29.40], [121.50, 29.00], [121.42, 28.66], [121.35, 28.30], [121.00, 27.95], [120.70, 28.00]],
  },
  {
    id: 'rr_s214', name: 'S214省道', roadType: 'national',
    polyline: [[119.92, 28.45], [119.40, 28.50], [119.10, 28.60], [118.90, 28.75]],
  },
  {
    id: 'rr_qdh', name: '千岛湖环湖农村公路', roadType: 'rural',
    polyline: [[119.00, 29.65], [119.05, 29.60], [119.10, 29.55], [119.05, 29.50], [118.95, 29.52], [118.92, 29.60]],
  },
  {
    id: 'rr_mgs', name: '莫干山美丽农村公路', roadType: 'rural',
    polyline: [[119.90, 30.60], [119.87, 30.63], [119.85, 30.67], [119.88, 30.70], [119.93, 30.68]],
  },
  {
    id: 'rr_yucun', name: '安吉余村两山绿道', roadType: 'rural',
    polyline: [[119.68, 30.65], [119.72, 30.63], [119.75, 30.60], [119.72, 30.58]],
  },
  {
    id: 'rr_sms', name: '四明山农村公路', roadType: 'rural',
    polyline: [[121.10, 29.95], [121.05, 29.90], [121.00, 29.85], [120.95, 29.80]],
  },
];

/* ==================== CRUD ==================== */

export function getRoadRoutes(): RoadRoute[] {
  let stored: RoadRoute[] | null = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) stored = JSON.parse(raw) as RoadRoute[];
  } catch { stored = null; }
  /* 台账缺失或为空时自动播种省内演示路线 */
  if (!stored || !Array.isArray(stored) || stored.length === 0) {
    const list = seed();
    localStorage.setItem(KEY, JSON.stringify(list));
    return list;
  }
  return stored;
}

export function saveRoadRoutes(list: RoadRoute[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

/* ==================== CSV 导入/导出 ==================== */

const csvEsc = (v: string | number) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const normType = (raw: string): RoadType => {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'expressway' || s.includes('高速')) return 'expressway';
  if (s === 'rural' || s.includes('农')) return 'rural';
  if (s === 'national' || s.includes('国') || s.includes('省')) return 'national';
  return 'national';
};

const CSV_HEADER = ['路线ID', '路线名称', '道路类型', '桩号范围', '项目ID', '经度', '纬度'];

/** 导出：每行一个坐标点 */
export function routesToCsv(list: RoadRoute[]): string {
  const rows = list.flatMap(r => r.polyline.map((pt, i) => [
    r.id, r.name, ROAD_TYPE_LABELS[r.roadType], r.pileRange || '', r.projectId || '',
    i === 0 ? pt[0].toFixed(6) : pt[0], pt[1],
  ]));
  return '\uFEFF' + [CSV_HEADER, ...rows].map(row => row.map(csvEsc).join(',')).join('\r\n');
}

/** 简易 CSV 解析（支持引号转义） */
const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let cur: string[] = [], field = '', inQ = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { cur.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      cur.push(field); field = '';
      if (cur.some(x => x !== '')) rows.push(cur);
      cur = [];
    } else field += c;
  }
  cur.push(field);
  if (cur.some(x => x !== '')) rows.push(cur);
  return rows;
};

/** 导入：同一路线 ID 的行按行序聚合为折线 */
export function parseRoutesCsv(text: string): RoadRoute[] {
  const rows = parseCsv(text);
  const body = rows[0]?.some(c => c.includes('路线')) ? rows.slice(1) : rows;
  const order: string[] = [];
  const map = new Map<string, RoadRoute>();
  for (const cols of body) {
    if (cols.length < 7) continue;
    const [id, name, typeRaw, pile, projectId, lngS, latS] = cols.map(c => (c || '').trim());
    const lng = Number(lngS), lat = Number(latS);
    if (!id || !name || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (!map.has(id)) {
      map.set(id, {
        id, name, roadType: normType(typeRaw),
        pileRange: pile || undefined, projectId: projectId || undefined,
        polyline: [],
      });
      order.push(id);
    }
    map.get(id)!.polyline.push([lng, lat]);
  }
  return order.map(k => map.get(k)!)
    .filter(r => r.polyline.length >= 2);
}
