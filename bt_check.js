// GDO BT 靜態預檢（不跑物理，只看 BT 與初始場景幾何）
// 概念參考：AIRLab-POLIMI/BTGenBot 的 bt_validator（先做靜態檢查，再進模擬）。程式為 GDO 自行實作。
// 主程式（index.html）與 3D 沙盒（preview.js）共用同一份規則。
// v5.1：BT 帶 _scene（scene.js 格式）時改用該場景的物件與桌面；沒有 _scene 時使用下方內建場景，規則與 v5.0.1 相同。
import { normalizeScene, objectAABB, containerArea, TABLE_TOP } from './scene.js';

// 初始場景：物件參考點與包圍盒（與 preview.js 的 OBJECT_DEFS 一致，於沙盒實測取得）
export const SCENE = {
  gear_top_left:        { lo: [-0.52, 0.02, -0.40], hi: [-0.28, 0.05, -0.16] },
  gear_bottom_left:     { lo: [-0.52, 0.02, 0.16], hi: [-0.28, 0.05, 0.40] },
  gear_top_right:       { lo: [0.28, 0.02, -0.40], hi: [0.52, 0.05, -0.16] },
  shaft_top:            { lo: [-0.20, 0.02, -0.405], hi: [0.20, 0.07, -0.355] },
  shaft_bottom:         { lo: [-0.20, 0.02, 0.355], hi: [0.20, 0.07, 0.405] },
  shaft_right:          { lo: [0.395, 0.02, -0.10], hi: [0.445, 0.07, 0.30] },
  spring_top_left:      { lo: [-0.22, 0.02, -0.275], hi: [-0.14, 0.097, -0.025] },
  spring_bottom_left:   { lo: [-0.22, 0.02, 0.025], hi: [-0.14, 0.097, 0.275] },
  spring_top_right:     { lo: [0.18, 0.02, -0.275], hi: [0.26, 0.097, -0.025] },
  spring_bottom_center: { lo: [-0.025, 0.02, 0.18], hi: [0.225, 0.10, 0.26] },
  central_t_assembly:   { lo: [-0.125, 0.02, -0.15], hi: [0.18, 0.22, 0.15] },
};

// 料箱四面牆與箱底（AABB）
const WALLS = {
  bin_wall_n: { lo: [-0.6, 0, -0.46], hi: [0.6, 0.3, -0.44] },
  bin_wall_s: { lo: [-0.6, 0, 0.44], hi: [0.6, 0.3, 0.46] },
  bin_wall_w: { lo: [-0.61, 0, -0.45], hi: [-0.59, 0.3, 0.45] },
  bin_wall_e: { lo: [0.59, 0, -0.45], hi: [0.61, 0.3, 0.45] },
  bin_floor: { lo: [-0.6, 0, -0.45], hi: [0.6, 0.02, 0.45] },
};
const BIN = { lo: [-0.6, 0, -0.45], hi: [0.6, 0.3, 0.45] };
// 桌面模式（有 _scene 時）：只有桌面，沒有料箱牆
const TABLE = { table: { lo: [-0.6, 0, -0.45], hi: [0.6, TABLE_TOP, 0.45] } };

/** 取得預檢用的場景：{ boxes: {id: {lo, hi}}, walls, scene（正規化後的 scene 或 null）, containers: {id: area} } */
export function checkScene(bt) {
  const raw = bt && typeof bt === 'object' && bt._scene && typeof bt._scene === 'object' && Array.isArray(bt._scene.objects) ? bt._scene : null;
  if (!raw) return { boxes: SCENE, walls: WALLS, scene: null, containers: {}, trays: [] };
  const { scene } = normalizeScene(raw);
  const boxes = {}, containers = {}, trays = [];
  for (const o of scene.objects) {
    if (o.kind !== 'tray') { boxes[o.id] = objectAABB(o); continue; }
    // 托盤以底板＋四面壁表示（中間是空的，可以放東西進去）
    const b = objectAABB(o), a = containerArea(o), t = 0.012;
    containers[o.id] = a;
    trays.push([o.id, { lo: b.lo, hi: [b.hi[0], a.floorTop, b.hi[2]] }], [o.id, { lo: b.lo, hi: [b.lo[0] + t, b.hi[1], b.hi[2]] }], [o.id, { lo: [b.hi[0] - t, b.lo[1], b.lo[2]], hi: b.hi }],
      [o.id, { lo: b.lo, hi: [b.hi[0], b.hi[1], b.lo[2] + t] }], [o.id, { lo: [b.lo[0], b.lo[1], b.hi[2] - t], hi: b.hi }]);
  }
  return { boxes, walls: TABLE, scene, containers, trays };
}
// 夾爪幾何（相對 TCP，與 preview.js 相同）：掌半寬 0.08 × 0.02 × 0.04，中心在 TCP 上方 0.11 m；
// 手指半寬 0.009 × 0.0575 × 0.03，接近時張開 = min(0.25, 目標沿夾爪 X 半寬 + 0.02)
const PALM = { c: [0, 0.11, 0], h: [0.08, 0.02, 0.04] };
const FINGER_H = [0.009, 0.0575, 0.03], FINGER_CY = 0.0325;
const TCP_MARGIN = 0.03;   // 與沙盒判定 MISS 的包圍盒餘量相同
const SAFE_Y = 0.7;        // 夾爪在安全高度水平移動，再垂直下降

function num3(v) {
  if (!Array.isArray(v) || v.length < 3) return null;
  const r = v.slice(0, 3).map(Number);
  return r.every(Number.isFinite) ? r : null;
}

function collect(bt) {
  const out = [];
  const visit = (n, depth) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((c) => visit(c, depth)); return; }
    if (n.Node === 'FindGraspPoint') { out.push(n); return; }
    if (Array.isArray(n.Nodes)) n.Nodes.forEach((c) => visit(c, depth + 1));
    if (Array.isArray(n.children)) n.children.forEach((c) => visit(c, depth + 1));
  };
  visit(bt, 0);
  return out;
}

// Euler XYZ（與 three.js 相同順序）→ 旋轉矩陣
function rotMat([a, b, c]) {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  return [
    [cb * cc, -cb * sc, sb],
    [ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb],
    [sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb],
  ];
}

function boxAABB(tcp, m, part) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const l = [part.c[0] + sx * part.h[0], part.c[1] + sy * part.h[1], part.c[2] + sz * part.h[2]];
    for (let i = 0; i < 3; i++) {
      const v = tcp[i] + m[i][0] * l[0] + m[i][1] * l[1] + m[i][2] * l[2];
      lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v);
    }
  }
  return { lo, hi };
}

const overlap = (a, b) => [0, 1, 2].every((i) => a.lo[i] < b.hi[i] && a.hi[i] > b.lo[i]);
const cm = (v) => (v * 100).toFixed(1) + ' cm';

/**
 * 抓取點相對物件中心的偏移（預檢與沙盒共用；m＝夾爪姿態旋轉矩陣，第 0 欄＝閉合方向、第 2 欄＝手指厚度方向）
 * box：物件 AABB {lo, hi}；tcp：抓取點。回傳 s／p 與各自上限（公尺）。
 */
export function graspOffset(box, tcp, m) {
  const c = [0, 1, 2].map((a) => (box.lo[a] + box.hi[a]) / 2);
  const d = [0, 1, 2].map((a) => tcp[a] - c[a]);
  const half = [0, 1, 2].map((a) => (box.hi[a] - box.lo[a]) / 2);
  const col = (j) => [m[0][j], m[1][j], m[2][j]];
  const ax = col(0), az = col(2);
  const hx = Math.max(0.012, [0, 1, 2].reduce((s, a) => s + Math.abs(ax[a]) * half[a], 0));
  const hz = [0, 1, 2].reduce((s, a) => s + Math.abs(az[a]) * half[a], 0);
  const open = Math.min(0.25, hx + 0.02);
  return {
    s: Math.abs(d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]), sLim: Math.max(0, open - hx),
    p: Math.abs(d[0] * az[0] + d[1] * az[1] + d[2] * az[2]), pLim: hz / 2,
  };
}

/**
 * 回傳 { items: [{ level: 'ok'|'warn'|'err', task: number|null, rule, text }], errors, warnings, tasks }
 * 依任務順序推演場景（已完成任務的 Target 移到 drop_xyz），後續任務的檢查都用推演後的場景。
 * err  = 預檢未通過：Target 不存在、格式錯誤、抓取點不在物件內、夾爪下降時碰到料箱牆或其他物件、放置點超出範圍
 * warn = 預檢仍通過，但列出提醒：重複 Target、缺少 drop_xyz（用預設值）、放置點在料箱內、互相太近或放置後重疊
 */
export function staticCheck(bt) {
  const env = checkScene(bt);
  const WALLS = env.walls, sceneMode = !!env.scene;
  const kindOf = (id) => (env.scene ? (env.scene.objects.find((o) => o.id === id) || {}).kind : null);
  const items = [];
  const add = (level, task, rule, text) => items.push({ level, task, rule, text });
  if (!bt || typeof bt !== 'object' || Array.isArray(bt)) {
    add('err', null, '結構', 'BT 必須是 JSON 物件');
    return finish(items, 0);
  }
  if (!Array.isArray(bt.Nodes)) add('err', null, '結構', '缺少根層 Nodes 陣列');
  const nodes = collect(bt);
  if (!nodes.length) add('err', null, '結構', '找不到任何 FindGraspPoint 節點');
  else add('ok', null, '結構', `找到 ${nodes.length} 個 FindGraspPoint 節點`);

  // 依任務順序推演場景：每完成一個任務，該 Target 從原位置移除，改以 drop_xyz 位置加入；後續任務都用推演後的場景
  const scene = Object.fromEntries(Object.entries(env.boxes).map(([k, b]) => [k, { lo: b.lo.slice(), hi: b.hi.slice(), moved: 0 }]));
  const seen = new Map();
  const drops = [];
  nodes.forEach((n, i) => {
    const k = i + 1;
    const id = String(n.Target ?? '');
    const box = scene[id];
    const tcp = num3(n.offset_xyz), rot = num3(n.rot_euler) || [0, 0, 0], drop = num3(n.drop_xyz);
    if (sceneMode && kindOf(id) === 'tray') { add('err', k, 'Target', `任務 #${k}：「${id}」是托盤／容器（放置目的地），不能當 Target`); return; }
    if (!box) { add('err', k, 'Target', `任務 #${k}：場景中沒有 Target「${id || '(空白)'}」→ 沙盒會略過`); return; }
    if (seen.has(id)) add('warn', k, 'Target', `任務 #${k}：「${id}」與任務 #${seen.get(id)} 重複，第二次抓取時物件已被移到放置點`);
    else seen.set(id, k);
    if (!tcp) { add('err', k, '參數', `任務 #${k}：offset_xyz 需為 3 個數值`); return; }
    if (n.rot_euler !== undefined && !num3(n.rot_euler)) add('err', k, '參數', `任務 #${k}：rot_euler 格式錯誤（需為 3 個數值）`);
    if (n.drop_xyz !== undefined && !drop) add('err', k, '參數', `任務 #${k}：drop_xyz 格式錯誤（需為 3 個數值）`);
    else if (!drop) add('warn', k, '參數', `任務 #${k}：缺少 drop_xyz，將以預設 [0.9, 0.15, 0] 代替`);
    const where = box.moved ? `（已於任務 #${box.moved} 移到放置點）` : '';

    // 抓取點是否落在物件包圍盒內（與沙盒 MISS 判定同一規則；用推演後的場景）
    const out = [0, 1, 2].map((a) => Math.max(box.lo[a] - TCP_MARGIN - tcp[a], 0, tcp[a] - box.hi[a] - TCP_MARGIN));
    const graspOK = !out.some((d) => d > 0);
    if (!graspOK) {
      const why = out[1] > 0 && tcp[1] > box.hi[1] ? `抓取高度 y=${tcp[1]} 高於物件頂端 ${+box.hi[1].toFixed(3)} m（差 ${cm(tcp[1] - box.hi[1])}）` : `抓取點偏離物件包圍盒 ${cm(Math.hypot(...out))}`;
      add('err', k, '抓取點', `任務 #${k} ${id}${where}：${why} → 抓取點不在物件內，會抓空 (MISS)`);
    } else add('ok', k, '抓取點', `任務 #${k} ${id}${where}：抓取點在物件範圍內`);

    // 夾爪（掌 + 兩指，接近時的張開寬度）從安全高度下降到抓取姿態的掃掠範圍：不可碰到料箱牆或其他物件
    const m = rotMat(rot);
    const hx = [0, 1, 2].reduce((s2, a) => s2 + Math.abs(m[a][0]) * (box.hi[a] - box.lo[a]) / 2, 0);
    const open = Math.min(0.25, Math.max(0.012, hx) + 0.02), fx = open + FINGER_H[0];

    // 抓取點相對物件中心的偏移：與沙盒 graspOffset() 同一規則
    //  s＝沿夾爪閉合方向的偏移：超過「張開寬度 − 物件半寬」→ 兩指無法跨在物件兩側
    //  p＝垂直閉合方向（水平）的偏移：超過物件該方向半寬的一半 → 兩指夾在邊緣，夾持會滑脫
    if (graspOK) {
      const g = graspOffset(box, tcp, m);
      if (g.s > g.sLim + 0.002) add('err', k, '偏移', `任務 #${k} ${id}：抓取點沿夾爪閉合方向偏離物件中心 ${cm(g.s)}（上限 ${cm(g.sLim)}）→ 兩指無法跨在物件兩側，會抓空 (MISS)`);
      else if (g.p > g.pLim + 0.002) add('err', k, '偏移', `任務 #${k} ${id}：抓取點偏離物件中心線 ${cm(g.p)}（上限 ${cm(g.pLim)}，物件半寬的一半）→ 兩指夾在邊緣，夾持會滑脫 (MISS)`);
      else add('ok', k, '偏移', `任務 #${k} ${id}：兩指跨在物件兩側（閉合方向偏移 ${cm(g.s)}、中心線偏移 ${cm(g.p)}）`);
    }
    const parts = [['夾爪掌', PALM], ['手指', { c: [-fx, FINGER_CY, 0], h: FINGER_H }], ['手指', { c: [fx, FINGER_CY, 0], h: FINGER_H }]];
    const wallHits = [], objHits = [];
    for (const [pname, part] of parts) {
      const bb = boxAABB(tcp, m, part);
      bb.hi[1] = Math.max(bb.hi[1], SAFE_Y);   // 下降路徑（垂直掃掠）
      for (const [wname, w] of Object.entries(WALLS)) if (overlap(bb, w)) wallHits.push(`${pname}↔${wname}`);
      for (const [oid, ob] of [...Object.entries(scene), ...env.trays]) if (oid !== id && overlap(bb, ob)) objHits.push(`${pname}↔${oid}${ob.moved ? `（任務 #${ob.moved} 放置後）` : ''}`);
    }
    if (wallHits.length) add('err', k, '碰撞', `任務 #${k} ${id}：抓取姿態下 ${[...new Set(wallHits)].join('、')} 會重疊 → 建議調整 rot_euler 或抓取點`);
    else add('ok', k, '碰撞', sceneMode ? `任務 #${k} ${id}：夾爪下降不碰桌面` : `任務 #${k} ${id}：夾爪下降不碰料箱牆與箱底（bin_wall_*／bin_floor）`);
    if (objHits.length) add('err', k, '干涉', `任務 #${k} ${id}：夾爪下降時 ${[...new Set(objHits)].join('、')} 會干涉 → 先移走該物件或調整抓取姿態`);
    else add('ok', k, '干涉', `任務 #${k} ${id}：夾爪下降路徑不碰其他物件（依目前推演場景）`);

    const dp = drop || [0.9, 0.15, 0];
    if (drop) {
      const inBin = drop[0] > BIN.lo[0] && drop[0] < BIN.hi[0] && drop[2] > BIN.lo[2] && drop[2] < BIN.hi[2];
      if (Math.abs(drop[0]) > 2 || Math.abs(drop[2]) > 2) add('err', k, '放置點', `任務 #${k}：drop_xyz 超出工作範圍 |x|,|z| ≤ 2`);
      else if (inBin && !sceneMode) add('warn', k, '放置點', `任務 #${k}：放置點在料箱內，可能壓到其他物件`);
      for (const d of drops) {
        const dist = Math.hypot(drop[0] - d.p[0], drop[2] - d.p[2]);
        if (dist < 0.12) add('warn', k, '放置點', `任務 #${k}：放置點與任務 #${d.k} 只相距 ${cm(dist)}，可能堆疊`);
      }
      drops.push({ k, p: drop });
    }

    // 推演：抓得到的話，物件隨夾爪搬到放置點（夾爪由抓取姿態轉回 [0,0,0]，物件相對 TCP 的包圍盒一起旋轉），落到地面／箱底
    if (graspOK) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const cx of [box.lo[0], box.hi[0]]) for (const cy of [box.lo[1], box.hi[1]]) for (const cz of [box.lo[2], box.hi[2]]) {
        const r = [cx - tcp[0], cy - tcp[1], cz - tcp[2]];
        for (let a = 0; a < 3; a++) {
          const v = dp[a] + m[0][a] * r[0] + m[1][a] * r[1] + m[2][a] * r[2];   // R^T · r
          lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v);
        }
      }
      const cxz = [(lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2];
      let floor = cxz[0] > BIN.lo[0] && cxz[0] < BIN.hi[0] && cxz[1] > BIN.lo[2] && cxz[1] < BIN.hi[2] ? 0.02 : 0;
      if (sceneMode) {
        // 放進托盤／容器：物件須完全落在可放置區域內，放開時物件底部要高於托盤壁頂（不擦撞托盤壁）
        const cid = Object.keys(env.containers).find((c) => { const a = env.containers[c]; return cxz[0] > a.lo[0] && cxz[0] < a.hi[0] && cxz[1] > a.lo[2] && cxz[1] < a.hi[2]; });
        if (cid) {
          const a = env.containers[cid];
          floor = a.floorTop;
          if (lo[0] < a.lo[0] - 0.005 || hi[0] > a.hi[0] + 0.005 || lo[2] < a.lo[2] - 0.005 || hi[2] > a.hi[2] + 0.005) add('err', k, '放置點', `任務 #${k}：${id} 放進 ${cid} 時超出可放置區域（物件太大或放置點太靠邊）`);
          else add('ok', k, '放置點', `任務 #${k}：${id} 放在 ${cid} 的可放置區域內`);
          if (lo[1] < a.top + 0.005) add('err', k, '放置點', `任務 #${k}：放開時 ${id} 底部 y=${+lo[1].toFixed(3)} 低於 ${cid} 壁頂 ${+a.top.toFixed(3)} m → 會擦撞托盤壁，請提高 drop_xyz 的 y`);
        }
        // 放置下降時夾爪（張開）不可碰到其他物件
        const pHits = [];
        const pOpen = open + FINGER_H[0];
        for (const [pname, part] of [['夾爪掌', PALM], ['手指', { c: [-pOpen, FINGER_CY, 0], h: FINGER_H }], ['手指', { c: [pOpen, FINGER_CY, 0], h: FINGER_H }]]) {
          const bb = boxAABB(dp, rotMat([0, 0, 0]), part);
          bb.hi[1] = Math.max(bb.hi[1], SAFE_Y);
          for (const [oid, ob] of [...Object.entries(scene), ...env.trays]) if (oid !== id && overlap(bb, ob)) pHits.push(`${pname}↔${oid}`);
          for (const [wname, w] of Object.entries(WALLS)) if (overlap(bb, w)) pHits.push(`${pname}↔${wname}`);
        }
        if (pHits.length) add('err', k, '干涉', `任務 #${k} ${id}：放置時 ${[...new Set(pHits)].join('、')} 會碰撞 → 提高 drop_xyz 的 y 或換放置點`);
      }
      const dy = floor - lo[1];
      lo[1] += dy; hi[1] += dy;
      const nb = { lo, hi, moved: k };
      for (const [oid, ob] of [...Object.entries(scene), ...env.trays]) if (oid !== id && overlap(nb, ob)) add(sceneMode ? 'err' : 'warn', k, '放置點', sceneMode ? `任務 #${k}：${id} 放置時會壓到或撞到 ${oid} → 換一個空的放置點` : `任務 #${k}：${id} 放置後可能與 ${oid} 重疊`);
      scene[id] = nb;
    }
  });
  return finish(items, nodes.length);
}

function finish(items, tasks) {
  const errors = items.filter((x) => x.level === 'err').length;
  const warnings = items.filter((x) => x.level === 'warn').length;
  return { items, errors, warnings, tasks };
}

/** BT 結構樹（Groot / py_trees_js 風格的節點樹，給主程式預覽用）→ [{ depth, label, kind, detail }] */
export function btTree(bt) {
  const rows = [];
  const visit = (n, depth) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((c) => visit(c, depth)); return; }
    const kind = n.Node || n.Action || n.type || '(節點)';
    const isLeaf = !Array.isArray(n.Nodes) && !Array.isArray(n.children);
    let detail = '';
    if (n.Node === 'FindGraspPoint') detail = String(n.Target ?? '?');
    rows.push({ depth, kind, leaf: isLeaf, detail, target: n.Target });
    (n.Nodes || n.children || []).forEach((c) => visit(c, depth + 1));
  };
  visit(bt, 0);
  return rows;
}
