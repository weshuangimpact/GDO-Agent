// GDO 場景描述（v5.1）：主程式、模擬前預檢（bt_check.js）與 3D 沙盒（preview.js）共用
//
// scene 格式：
//   { "workspace": { "mode": "table", "size": [1.2, 0.9] },
//     "objects": [ { "id": "blue_cylinder", "kind": "cylinder", "label": "藍色圓柱體", "color": "#2f6fff",
//                    "size": [0.08, 0.15, 0.08], "pos": [0.0, 0.0], "yaw": 0 } ] }
// 座標（公尺）：x 向右、z 向前（靠近相機）、y 向上；工作區中心為原點，桌面頂面 y = 0.02。
// size = [x 方向寬, 高, z 方向深]（未轉 yaw 前）；pos = [x, z]（物件中心在桌面上的位置）；yaw = 繞 y 軸角度（弧度）。
// kind：box 方塊、cylinder 圓柱（直立）、cone 圓錐（直立）、gear 齒輪（平放）、shaft 軸（平放，長邊沿 x）、
//       spring 彈簧（平放，長邊沿 x）、tray 托盤／容器（開口向上，可放置）、t_assembly 內建 T 組件。
// 沒有 scene（BT 沒帶 _scene）時，預檢與沙盒使用內建齒輪／軸場景，行為與 v5.0.1 相同。

export const TABLE_TOP = 0.02;
export const WORKSPACE = { mode: 'table', size: [1.2, 0.9] };
export const KINDS = ['box', 'cylinder', 'cone', 'gear', 'shaft', 'spring', 'tray', 't_assembly'];
export const KIND_LABEL = { box: '方塊', cylinder: '圓柱', cone: '圓錐', gear: '齒輪', shaft: '軸', spring: '彈簧', tray: '托盤／容器', t_assembly: 'T 組件' };
// 各種形狀的尺寸範圍（公尺）：[最小, 最大]，依序為寬、高、深；超出範圍時調整並列給使用者看
const SIZE_RANGE = {
  box: [[0.03, 0.4], [0.02, 0.3], [0.03, 0.4]],
  cylinder: [[0.03, 0.3], [0.03, 0.35], [0.03, 0.3]],
  cone: [[0.04, 0.3], [0.04, 0.35], [0.04, 0.3]],
  gear: [[0.08, 0.35], [0.015, 0.06], [0.08, 0.35]],
  shaft: [[0.15, 0.6], [0.02, 0.08], [0.02, 0.08]],
  spring: [[0.1, 0.4], [0.04, 0.12], [0.04, 0.12]],
  tray: [[0.15, 0.6], [0.03, 0.12], [0.15, 0.5]],
  t_assembly: [[0.305, 0.305], [0.2, 0.2], [0.3, 0.3]],
};
const DEFAULT_SIZE = { box: [0.1, 0.06, 0.06], cylinder: [0.08, 0.15, 0.08], cone: [0.1, 0.14, 0.1], gear: [0.24, 0.03, 0.24], shaft: [0.4, 0.05, 0.05], spring: [0.25, 0.08, 0.08], tray: [0.32, 0.05, 0.26], t_assembly: [0.305, 0.2, 0.3] };
export const TRAY_WALL = 0.012;      // 托盤壁厚
const GAP = 0.015;                   // 物件之間至少留的間隙

const r3 = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const cm = (v) => (v * 100).toFixed(1) + ' cm';

/** 物件 id：小寫英數與底線 */
export function sanitizeId(s, used) {
  let id = String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'object';
  if (/^[0-9]/.test(id)) id = 'obj_' + id;
  let k = id, n = 2;
  while (used && used.has(k)) k = `${id}_${n++}`;
  if (used) used.add(k);
  return k;
}

/** 物件的實際外形尺寸（考慮 yaw 之前）與質量 */
export function dims(o) {
  const s = o.size;
  return { w: s[0], h: s[1], d: s[2] };
}

/** 物件中心高度（桌面上靜置） */
export function restY(o, floorTop = TABLE_TOP) { return floorTop + o.size[1] / 2; }

/** 物件的世界座標包圍盒（AABB，含 yaw） */
export function objectAABB(o) {
  const [w, h, d] = o.size, c = Math.cos(o.yaw || 0), s = Math.sin(o.yaw || 0);
  const hx = Math.abs(c) * w / 2 + Math.abs(s) * d / 2, hz = Math.abs(s) * w / 2 + Math.abs(c) * d / 2;
  const y = o.y != null ? o.y : restY(o);
  return { lo: [o.pos[0] - hx, y - h / 2, o.pos[1] - hz], hi: [o.pos[0] + hx, y + h / 2, o.pos[1] + hz] };
}

/** 托盤／容器的可放置區域（內側，世界座標，只看 x、z；yaw 以包圍盒近似） */
export function containerArea(o) {
  const b = objectAABB(o);
  return { lo: [b.lo[0] + TRAY_WALL, b.lo[1] + TRAY_WALL, b.lo[2] + TRAY_WALL], hi: [b.hi[0] - TRAY_WALL, b.hi[1], b.hi[2] - TRAY_WALL], floorTop: b.lo[1] + TRAY_WALL, top: b.hi[1] };
}

/**
 * 正規化並檢查場景：補預設值、限制尺寸、拉回工作區、分開重疊的物件。
 * 回傳 { scene, adjustments: [文字], errors: [文字] }；只做最小調整，每一項調整都列出來。
 */
export function normalizeScene(input) {
  const adjustments = [], errors = [];
  const src = input && typeof input === 'object' ? input : {};
  const ws = { mode: 'table', size: WORKSPACE.size.slice() };
  const used = new Set();
  const list = Array.isArray(src.objects) ? src.objects : [];
  if (!list.length) errors.push('場景中沒有任何物件');
  if (list.length > 24) adjustments.push(`物件 ${list.length} 個超過上限 24 個，只保留前 24 個`);
  const objs = [];
  for (const raw of list.slice(0, 24)) {
    if (!raw || typeof raw !== 'object') continue;
    let kind = String(raw.kind || '').toLowerCase();
    const id = sanitizeId(raw.id || raw.label, used);
    if (raw.id && id !== raw.id) adjustments.push(`物件 id「${String(raw.id).slice(0, 40)}」改為「${id}」（只用英數與底線、不可重複）`);
    if (!KINDS.includes(kind)) { adjustments.push(`${id}：形狀「${kind || '(空白)'}」不在支援清單，改用方塊`); kind = 'box'; }
    const label = String(raw.label || id).slice(0, 40);
    const color = /^#[0-9a-fA-F]{6}$/.test(raw.color || '') ? raw.color : colorFromName(raw.color, kind);
    let size = Array.isArray(raw.size) && raw.size.length >= 3 && raw.size.slice(0, 3).every(isNum) ? raw.size.slice(0, 3).map(Number) : null;
    if (!size) { size = DEFAULT_SIZE[kind].slice(); adjustments.push(`${id}：缺少尺寸，使用預設 ${size.map(cm).join(' × ')}`); }
    if (kind === 'cylinder' || kind === 'cone' || kind === 'gear') { const dia = (size[0] + size[2]) / 2; if (Math.abs(size[0] - size[2]) > 0.002) adjustments.push(`${id}：圓形物件寬與深取平均 ${cm(dia)}`); size[0] = size[2] = dia; }
    if (kind === 'shaft' || kind === 'spring') { const dia = (size[1] + size[2]) / 2; size[1] = size[2] = dia; }
    const rg = SIZE_RANGE[kind];
    const fixed = size.map((v, i) => r3(clamp(v, rg[i][0], rg[i][1])));
    if (fixed.some((v, i) => Math.abs(v - size[i]) > 0.0005)) adjustments.push(`${id}：尺寸 ${size.map(cm).join(' × ')} 超出${KIND_LABEL[kind]}的合理範圍，調整為 ${fixed.map(cm).join(' × ')}`);
    let pos = Array.isArray(raw.pos) && raw.pos.length >= 2 && isNum(Number(raw.pos[0])) && isNum(Number(raw.pos[1])) ? [Number(raw.pos[0]), Number(raw.pos[1])] : null;
    if (!pos) { pos = [0, 0]; adjustments.push(`${id}：缺少位置，暫放工作區中央`); }
    const yaw = isNum(Number(raw.yaw)) ? Number(raw.yaw) : 0;
    objs.push({ id, kind, label, color, size: fixed, pos: pos.map(r3), yaw: r3(yaw) });
  }
  // 拉回工作區（物件包圍盒須在桌面內）
  const hw = ws.size[0] / 2, hd = ws.size[1] / 2;
  for (const o of objs) {
    const b = objectAABB(o), ex = (b.hi[0] - b.lo[0]) / 2, ez = (b.hi[2] - b.lo[2]) / 2;
    const nx = r3(clamp(o.pos[0], -hw + ex, hw - ex)), nz = r3(clamp(o.pos[1], -hd + ez, hd - ez));
    if (nx !== o.pos[0] || nz !== o.pos[1]) { adjustments.push(`${o.id}：超出工作區，由 (${cm(o.pos[0])}, ${cm(o.pos[1])}) 移到 (${cm(nx)}, ${cm(nz)})`); o.pos = [nx, nz]; }
  }
  // 分開重疊的物件（在 x–z 平面沿重疊較小的方向推開；托盤是放置目的地，盡量不動它）
  const moved = new Map();
  for (let iter = 0; iter < 60; iter++) {
    let any = false;
    for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) {
      const a = objs[i], b = objs[j], A = objectAABB(a), B = objectAABB(b);
      const ox = Math.min(A.hi[0], B.hi[0]) - Math.max(A.lo[0], B.lo[0]) + GAP, oz = Math.min(A.hi[2], B.hi[2]) - Math.max(A.lo[2], B.lo[2]) + GAP;
      if (ox <= 0 || oz <= 0) continue;
      any = true;
      const mover = a.kind === 'tray' && b.kind !== 'tray' ? b : b.kind === 'tray' && a.kind !== 'tray' ? a : b;
      const other = mover === a ? b : a;
      const axis = ox < oz ? 0 : 1, sign = Math.sign(mover.pos[axis] - other.pos[axis]) || 1;
      const amt = (axis === 0 ? ox : oz) + 0.001;
      const before = moved.get(mover.id) || mover.pos.slice();
      mover.pos[axis] = r3(mover.pos[axis] + sign * amt);
      const mb = objectAABB(mover), ex = (mb.hi[0] - mb.lo[0]) / 2, ez = (mb.hi[2] - mb.lo[2]) / 2;
      mover.pos = [r3(clamp(mover.pos[0], -hw + ex, hw - ex)), r3(clamp(mover.pos[1], -hd + ez, hd - ez))];
      if (!moved.has(mover.id)) moved.set(mover.id, before);
    }
    if (!any) break;
  }
  for (const [id, before] of moved) {
    const o = objs.find((x) => x.id === id);
    adjustments.push(`${id}：與其他物件重疊，由 (${cm(before[0])}, ${cm(before[1])}) 移到 (${cm(o.pos[0])}, ${cm(o.pos[1])})`);
  }
  for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) {
    const A = objectAABB(objs[i]), B = objectAABB(objs[j]);
    if (A.lo[0] < B.hi[0] && A.hi[0] > B.lo[0] && A.lo[2] < B.hi[2] && A.hi[2] > B.lo[2]) errors.push(`${objs[i].id} 與 ${objs[j].id} 仍然重疊（工作區放不下），請手動調整位置`);
  }
  return { scene: { workspace: ws, objects: objs }, adjustments, errors };
}

const COLOR_WORDS = [
  [/紅|red/i, '#d6453d'], [/橘|orange/i, '#f08a24'], [/黃|yellow/i, '#e8c234'], [/綠|green/i, '#3daa5c'], [/藍|blue/i, '#2f6fff'],
  [/紫|purple|violet/i, '#8b5cf6'], [/粉|pink/i, '#ec6fa8'], [/白|white/i, '#e6e8ec'], [/黑|black/i, '#2a2e35'], [/銀|silver/i, '#c4ccd6'],
  [/灰|gr[ae]y/i, '#8d939c'], [/棕|褐|brown/i, '#8a5a3c'], [/金|gold/i, '#d4a73a'],
];
export function colorFromName(name, kind) {
  for (const [re, c] of COLOR_WORDS) if (re.test(String(name || ''))) return c;
  return kind === 'tray' ? '#8d939c' : '#9aa3ae';
}

/**
 * Step 1 影像辨識結果 → scene。
 * det = { objects: [{ label, kind, color, box_2d: [ymin, xmin, ymax, xmax]（0–1000）, size_cm: {width, depth, height} }] }
 * 影像位置以線性對應換算到工作區：影像左右 → x（−0.55…0.55 m），影像上下 → z（遠 −0.4…近 0.4 m）。
 */
export function sceneFromDetections(det) {
  const list = Array.isArray(det && det.objects) ? det.objects : [];
  const used = new Set();
  const objects = list.filter((o) => o && typeof o === 'object').map((o) => {
    const kind = KINDS.includes(String(o.kind)) ? String(o.kind) : 'box';
    const b = Array.isArray(o.box_2d) && o.box_2d.length === 4 && o.box_2d.every((v) => isNum(Number(v))) ? o.box_2d.map(Number) : [400, 400, 600, 600];
    const [y0, x0, y1, x1] = b.map((v) => clamp(v, 0, 1000));
    const cx = (x0 + x1) / 2000, cy = (y0 + y1) / 2000;
    const pos = [r3(-0.55 + 1.1 * cx), r3(-0.4 + 0.8 * cy)];
    const s = o.size_cm && typeof o.size_cm === 'object' ? o.size_cm : {};
    const fromBox = [1.1 * Math.abs(x1 - x0) / 1000, 0.8 * Math.abs(y1 - y0) / 1000];
    const w = isNum(Number(s.width)) && Number(s.width) > 0 ? Number(s.width) / 100 : fromBox[0];
    const d = isNum(Number(s.depth)) && Number(s.depth) > 0 ? Number(s.depth) / 100 : fromBox[1];
    const h = isNum(Number(s.height)) && Number(s.height) > 0 ? Number(s.height) / 100 : DEFAULT_SIZE[kind][1];
    let size = [w, h, d];
    if (kind === 'shaft' || kind === 'spring') size = [Math.max(w, d), h, h];
    return { id: sanitizeId(o.id || englishId(o.label, o.color, kind), used), kind, label: String(o.label || kind).slice(0, 40), color: colorFromName(o.color || o.label, kind), size, pos, yaw: 0 };
  });
  return { workspace: { mode: 'table', size: WORKSPACE.size.slice() }, objects };
}
function englishId(label, color, kind) {
  const c = COLOR_WORDS.find(([re]) => re.test(String(color || '') + String(label || '')));
  const names = { '#d6453d': 'red', '#f08a24': 'orange', '#e8c234': 'yellow', '#3daa5c': 'green', '#2f6fff': 'blue', '#8b5cf6': 'purple', '#ec6fa8': 'pink', '#e6e8ec': 'white', '#2a2e35': 'black', '#c4ccd6': 'silver', '#8d939c': 'gray', '#8a5a3c': 'brown', '#d4a73a': 'gold' };
  return (c ? names[c[1]] + '_' : '') + kind;
}

/** 內建齒輪／軸場景（沒有 scene 時使用；只給提示詞與介面列出物件用，幾何以 bt_check.js 的 SCENE 為準） */
export const BUILTIN_OBJECTS = [
  { id: 'gear_top_left', kind: 'gear', label: '左上齒輪' },
  { id: 'gear_bottom_left', kind: 'gear', label: '左下齒輪' },
  { id: 'gear_top_right', kind: 'gear', label: '右上齒輪' },
  { id: 'shaft_top', kind: 'shaft', label: '上方的軸' },
  { id: 'shaft_bottom', kind: 'shaft', label: '下方的軸' },
  { id: 'shaft_right', kind: 'shaft', label: '右側的軸' },
  { id: 'spring_top_left', kind: 'spring', label: '左上彈簧' },
  { id: 'spring_bottom_left', kind: 'spring', label: '左下彈簧' },
  { id: 'spring_top_right', kind: 'spring', label: '右上彈簧' },
  { id: 'spring_bottom_center', kind: 'spring', label: '下方中央彈簧' },
  { id: 'central_t_assembly', kind: 't_assembly', label: '中央 T 型組件（灰色盒體＋藍色圓柱）' },
];
/** 內建場景的放置區（料箱外；沙盒以地面標記顯示） */
export const BUILTIN_DROP_ZONES = [
  { id: 'drop_right', label: '右側放置區', center: [0.9, 0], size: [0.3, 0.6] },
  { id: 'drop_left', label: '左側放置區', center: [-0.9, 0], size: [0.3, 0.9] },
];

// ---------- 給 Step 4 提示詞與介面的抓取／放置建議（依 bt_check.js 的夾爪幾何） ----------
// 夾爪：兩指沿夾爪 X 方向閉合，最大半開口 0.25 m；指尖在 TCP 下方 0.025 m，所以 TCP 高度至少要比桌面高 0.025 m 以上。
export const GRIPPER = { max_half_open_m: 0.25, finger_below_tcp_m: 0.025, clearance_m: 0.02, safe_height_m: 0.7, grasp_margin_m: 0.03 };

// 手指底端在 TCP 下方 0.025 m，TCP 至少要在桌面上方 0.035 m（留 1 cm 間隙）；抓取點可高出物件頂端最多 0.03 m（與預檢、沙盒判定相同）
export const MIN_TCP_Y = TABLE_TOP + 0.035;
/** 建議的抓取姿態：TCP 在物件中心高度（薄物件時提高到 MIN_TCP_Y，避免手指碰桌面），兩指沿物件較窄的水平方向閉合 */
export function graspHint(o, rotOverride) {
  const b = objectAABB(o);
  const cy = (b.lo[1] + b.hi[1]) / 2;
  const y = r3(Math.max(cy, MIN_TCP_Y));
  const wx = b.hi[0] - b.lo[0], wz = b.hi[2] - b.lo[2];
  const rot = Array.isArray(rotOverride) ? rotOverride.slice() : wx <= wz ? [0, 0, 0] : [0, 1.57, 0];   // 繞 y 轉 90° → 改沿 z 方向閉合
  return { offset_xyz: [o.pos[0], y, o.pos[1]], rot_euler: rot, grasp_height_above_bottom_m: r3(y - b.lo[1]) };
}

/**
 * 可以「放在上面」的範圍（placed_on 用）：方塊取頂面（四周內縮 0.5 cm）；托盤取內側可放置區域。其他形狀回傳 null（無法檢查）。
 * 回傳 { lo, hi（只看 x、z）, top（放上去後物件底部的高度）, clear（放開時物件底部至少要高於的高度）, container }
 */
export const SUPPORT_KINDS = ['box', 'tray'];
export function supportArea(o) {
  if (!o) return null;
  if (o.kind === 'tray') { const a = containerArea(o); return { lo: a.lo, hi: a.hi, top: a.floorTop, clear: a.top, container: true }; }
  if (o.kind !== 'box') return null;
  const b = objectAABB(o), m = 0.005;
  return { lo: [b.lo[0] + m, b.hi[1], b.lo[2] + m], hi: [b.hi[0] - m, b.hi[1], b.hi[2] - m], top: b.hi[1], clear: b.hi[1], container: false };
}

/**
 * 建議的放置點：放進托盤或放到方塊上時，取可放置範圍內的點（預設中心；at＝[0–1, 0–1] 為範圍內的相對位置），
 * 高度讓物件底部高於托盤壁頂／方塊頂面 1.5 cm。其他目的地回傳 null。
 */
export function dropHint(o, dest, rot, at = [0.5, 0.5]) {
  const area = supportArea(dest);
  if (!area) return null;
  const g = graspHint(o, rot);
  return [r3(area.lo[0] + (area.hi[0] - area.lo[0]) * at[0]), r3(area.clear + 0.015 + g.grasp_height_above_bottom_m), r3(area.lo[2] + (area.hi[2] - area.lo[2]) * at[1])];
}
/** 放在桌面空位時的放置高度（物件底部離桌面 1.5 cm） */
export function tableDropY(o, rot) { return r3(TABLE_TOP + 0.015 + graspHint(o, rot).grasp_height_above_bottom_m); }
