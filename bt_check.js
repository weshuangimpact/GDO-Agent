// GDO BT 靜態預檢（不跑物理，只看 BT 與初始場景幾何）
// 概念參考：AIRLab-POLIMI/BTGenBot 的 bt_validator（先做靜態檢查，再進模擬）。程式為 GDO 自行實作。
// 主程式（index.html）與 3D 沙盒（preview.js）共用同一份規則。
// v5.1：BT 帶 _scene（scene.js 格式）時改用該場景的物件與桌面；沒有 _scene 時使用下方內建場景，規則與 v5.0.1 相同。
import { normalizeScene, objectAABB, containerArea, supportArea, graspHint, dropHint, tableDropY, TABLE_TOP, WORKSPACE } from './scene.js';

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
export function staticCheck(bt, opts = {}) {
  const env = checkScene(bt);
  // v5.2.2：子目標指定的目的地（放進容器 placed_in／放在上面 placed_on）→ 該物件最後一次的放置點必須落在目的地的可放置範圍內
  const dests = destinationsOf(opts && Array.isArray(opts.clauses) ? opts.clauses : bt && bt._goal && Array.isArray(bt._goal.clauses) ? bt._goal.clauses : null);
  const WALLS = env.walls, sceneMode = !!env.scene;
  const kindOf = (id) => (env.scene ? (env.scene.objects.find((o) => o.id === id) || {}).kind : null);
  const items = [];
  // 同一個問題只列一次（托盤由底板＋四面壁組成，同一個托盤的多個部件會產生相同訊息）
  const add = (level, task, rule, text) => { if (!items.some((x) => x.level === level && x.text === text)) items.push({ level, task, rule, text }); };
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
  // 目的地範圍：托盤取內側可放置區域、方塊取頂面（依推演後的場景）；c＝放開後物件中心的 x、z
  function destCheck(k, id, c) {
    const d = dests.get(id);
    let a = null;
    if (d.type === 'placed_in') a = env.containers[d.dest] || null;
    else if (env.containers[d.dest]) a = env.containers[d.dest];
    else if (kindOf(d.dest) === 'box' && scene[d.dest]) a = { lo: scene[d.dest].lo, hi: scene[d.dest].hi };
    if (!a) return;
    const inside = c[0] > a.lo[0] && c[0] < a.hi[0] && c[1] > a.lo[2] && c[1] < a.hi[2];
    const r = (v) => (v * 100).toFixed(0);
    if (inside) add('ok', k, '目的地', `任務 #${k}：${id} 的放置點在子目標指定的 ${d.dest} 範圍內`);
    else add('err', k, '目的地', `任務 #${k}：${id} 的放置點 (x ${r(c[0])}, z ${r(c[1])}) cm 不在子目標指定的 ${d.dest} ${d.type === 'placed_in' ? '可放置區域' : '頂面'}內（x ${r(a.lo[0])}～${r(a.hi[0])}、z ${r(a.lo[2])}～${r(a.hi[2])} cm）→ 放開後會落在 ${d.dest} 外，請改 drop_xyz`);
  }
  const lastIdx = new Map();
  nodes.forEach((n, i) => lastIdx.set(String(n.Target ?? ''), i));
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
    if (!graspOK && sceneMode && dests.has(id) && lastIdx.get(id) === i) destCheck(k, id, [dp[0], dp[2]]);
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
      if (sceneMode && dests.has(id) && lastIdx.get(id) === i) destCheck(k, id, cxz);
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
        // 放到方塊上（placed_on）：放置點中心在某個方塊頂面範圍內 → 以頂面為落點，物件須完全在頂面範圍內
        if (!cid) {
          const sid = Object.keys(scene).find((s2) => s2 !== id && kindOf(s2) === 'box' && cxz[0] > scene[s2].lo[0] && cxz[0] < scene[s2].hi[0] && cxz[1] > scene[s2].lo[2] && cxz[1] < scene[s2].hi[2]);
          if (sid) {
            const sb = scene[sid];
            floor = sb.hi[1];
            if (lo[0] < sb.lo[0] - 0.005 || hi[0] > sb.hi[0] + 0.005 || lo[2] < sb.lo[2] - 0.005 || hi[2] > sb.hi[2] + 0.005) add('err', k, '放置點', `任務 #${k}：${id} 放到 ${sid} 上時超出頂面範圍（物件太大或放置點太靠邊）`);
            else add('ok', k, '放置點', `任務 #${k}：${id} 放在 ${sid} 的頂面上`);
            if (lo[1] < sb.hi[1] + 0.005) add('err', k, '放置點', `任務 #${k}：放開時 ${id} 底部 y=${+lo[1].toFixed(3)} 低於 ${sid} 頂面 ${+sb.hi[1].toFixed(3)} m → 會撞到 ${sid}，請提高 drop_xyz 的 y`);
          }
        }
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

/** 子目標 → { 物件 id → { type, dest } }（只取 placed_in、placed_on） */
function destinationsOf(clauses) {
  const m = new Map();
  for (const c of Array.isArray(clauses) ? clauses : []) {
    const ck = c && c.check;
    if (!ck || !ck.target) continue;
    if (ck.type === 'placed_in' && ck.container) m.set(ck.target, { type: 'placed_in', dest: ck.container });
    else if (ck.type === 'placed_on' && ck.support) m.set(ck.target, { type: 'placed_on', dest: ck.support });
  }
  return m;
}

// ---------------------------------------------------------------- 程式計算的建議抓取點與放置點
// 每一個建議都先用 staticCheck 驗過（與預檢同一套規則），保證「程式自己算的建議值」不會被自己的預檢判錯。
const GRID = [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.3], [0.7, 0.7], [0.3, 0.7], [0.7, 0.3]];
const wrapBT = (leaves, scene) => ({ Action: 'Sequence', Nodes: leaves.map((l) => ({ Node: 'Sequence', Nodes: [l] })), _scene: scene });
const errsOf = (bt) => staticCheck(bt).items.filter((x) => x.level === 'err');
const GRASP_RULES = ['抓取點', '偏移', '碰撞', '干涉', 'Target', '參數'];
/** 放置點候選：托盤／方塊頂面內的格點；桌面時為空位格點；內建場景回傳 [] */
function dropCandidates(o, dest, rot, scene) {
  if (dest) return GRID.map((at) => dropHint(o, dest, rot, at)).filter(Boolean);
  if (!scene) return [];
  const y = tableDropY(o, rot), out = [];
  const [W, D] = WORKSPACE.size;
  for (const fz of [0.15, 0.85, 0.5, 0.3, 0.7]) for (const fx of [0.15, 0.85, 0.3, 0.7, 0.5]) out.push([+(-W / 2 + W * fx).toFixed(3), y, +(-D / 2 + D * fz).toFixed(3)]);
  return out;
}
/**
 * 依搬移清單算出整棵行為樹：moves = [{ object, destination（托盤／方塊 id，或 null＝桌面空位）}]
 * 每一步都試兩種夾爪方向與多個放置點，挑第一個讓「到目前為止的整棵樹」通過 staticCheck 的組合。
 * 回傳 { ok, bt, problems: [文字] }；做不到的步驟列在 problems，該步驟不放進行為樹。
 */
export function suggestBT(scene, moves) {
  const leaves = [], problems = [];
  for (const mv of moves || []) {
    const o = scene.objects.find((x) => x.id === mv.object);
    const dest = mv.destination ? scene.objects.find((x) => x.id === mv.destination) : null;
    if (!o) { problems.push(`場景中沒有 ${mv.object}`); continue; }
    if (o.kind === 'tray') { problems.push(`${o.label}（${o.id}）是托盤／容器，不能搬`); continue; }
    if (mv.destination && !supportArea(dest)) { problems.push(`${mv.destination} 不是托盤或方塊，程式無法計算放在它上面的位置`); continue; }
    const pref = graspHint(o).rot_euler, rots = [pref, pref[1] ? [0, 0, 0] : [0, 1.57, 0]];
    let found = null, best = null;
    for (const rot of rots) {
      const g = graspHint(o, rot);
      for (const drop of dropCandidates(o, dest, rot, scene)) {
        const leaf = { Node: 'FindGraspPoint', Target: o.id, offset_xyz: g.offset_xyz, rot_euler: rot, drop_xyz: drop };
        const errs = errsOf(wrapBT([...leaves, leaf], scene)).filter((e) => e.task === leaves.length + 1 || e.task === null);
        if (!errs.length) { found = leaf; break; }
        if (!best || errs.length < best.length) best = errs;
      }
      if (found) break;
    }
    if (found) leaves.push(found);
    else {
      const grasp = best && best.every((e) => GRASP_RULES.includes(e.rule) && !/放置/.test(e.text));
      problems.push(grasp ? `「${o.label}」（${o.id}）夾爪無法夾取：${best[0].text}` : `「${o.label}」（${o.id}）${dest ? `放不進／放不上「${dest.label}」` : '在桌面上找不到空位放置'}：${best ? best[0].text : ''}`);
    }
  }
  const bt = wrapBT(leaves, scene);
  delete bt._scene;
  return { ok: !problems.length && leaves.length > 0, bt, problems };
}
/**
 * 物件本身能不能夾（只看物件與桌面，不看鄰近物件）：回傳 { id: 原因 }，可夾的物件不列出。
 * 原因用於 Step 1 標示「此物件太薄／太大，夾爪無法夾取」。
 */
export function ungraspable(scene) {
  const out = {};
  for (const o of scene.objects) {
    if (o.kind === 'tray' || o.kind === 't_assembly') continue;
    const solo = { workspace: scene.workspace, objects: [{ ...o, pos: [0, 0] }] };
    const okRot = [graspHint(o).rot_euler, [0, 0, 0], [0, 1.57, 0]].some((rot) => {
      const g = graspHint(solo.objects[0], rot);
      return !errsOf(wrapBT([{ Node: 'FindGraspPoint', Target: o.id, offset_xyz: g.offset_xyz, rot_euler: rot, drop_xyz: [0.9, 0.15, 0] }], solo)).length;
    });
    if (!okRot) {
      const b = objectAABB(o), w = Math.min(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2]);
      out[o.id] = w > 0.4 ? `此物件太大（最窄 ${cm(w)}），夾爪無法夾取` : `此物件太薄或太小，夾爪無法夾取`;
    }
  }
  return out;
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
