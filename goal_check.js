// 語意目標可追溯：goal_clauses ↔ BT 節點對應、依模擬結果判定每個子句是否達成
// 主程式（Step 4「語意目標追溯」卡片）與 3D 沙盒（目標文字條、報告「目標達成對照」）共用。
//
// goal_clause 格式：
//   { "id": "G1", "clause": "鎖定中央藍色圓柱體", "intent": "目標物辨識",
//     "maps_to": ["Target=central_t_assembly"], "check": { "type": "target_placed", "target": "central_t_assembly" } }
// maps_to：Target=<物件>（該任務的 FindGraspPoint）、<欄位>@<物件>（該任務的某欄位，如 rot_euler@shaft_top）、
//          <欄位>@*（每個任務的該欄位）、Sequence（整棵行為樹的執行順序）
// check.type：target_placed {target} · no_collision · cycle_time_max {seconds} · order_before {before, after}
//   v5.1 新增：placed_in {target, container}（放進托盤／容器）· not_touched {object}（執行期間夾爪與搬運中的物件不得碰觸）
//              not_moved {object, tolerance_m?}（結束時位移不超過容許值，預設 2 cm）

//   v5.2 新增：placed_on {target, support}（放在某物件頂面上；support 限方塊或托盤，其他形狀為「無法檢查」）
//   v5.2.2：placed_in／placed_on 一律以沙盒結束時物件的實際最終位置（ctx.bounds 包圍盒：中心 x、z 與底部高度）判定；
//           not_touched 可帶 also_not_moved（與 not_moved 合併成一條時）
// 子句狀態：pass 達成 · fail 未達成 · pending 執行中 · unknown 無法檢查（引用場景中找不到的東西、沙盒無法模擬的要求）
export const CHECK_TYPES = ['target_placed', 'placed_in', 'placed_on', 'not_touched', 'not_moved', 'order_before', 'cycle_time_max', 'no_collision'];
export const CHECK_LABEL = { target_placed: '放到指定位置', placed_in: '放進容器', placed_on: '放在上面', not_touched: '不得碰觸', not_moved: '不得移動', order_before: '先後順序', cycle_time_max: '時間上限', no_collision: '全程不碰撞' };

/** 子句 check 引用到的物件 id */
export function clauseObjects(ck) {
  if (!ck || typeof ck !== 'object') return [];
  return ['target', 'container', 'support', 'object', 'before', 'after'].map((k) => ck[k]).filter((v) => typeof v === 'string' && v);
}

/** 依 check 自動產生 maps_to（子句 ↔ BT 對應），不依賴模型輸出 */
export function autoMapsTo(ck) {
  switch (ck && ck.type) {
    case 'target_placed': return [`Target=${ck.target}`, `drop_xyz@${ck.target}`];
    case 'placed_in': case 'placed_on': return [`Target=${ck.target}`, `drop_xyz@${ck.target}`];
    case 'not_touched': case 'not_moved': return ['offset_xyz@*', 'rot_euler@*'];
    case 'order_before': return [`Target=${ck.before}`, `Target=${ck.after}`, 'Sequence'];
    case 'cycle_time_max': return ['Sequence'];
    case 'no_collision': return ['rot_euler@*'];
    default: return [];
  }
}

/** BT 中的 FindGraspPoint 葉節點（依執行順序，1 起算） */
export function btLeaves(bt) {
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.Node === 'FindGraspPoint') out.push(n);
    (Array.isArray(n.Nodes) ? n.Nodes : []).forEach(walk);
  };
  walk(bt);
  return out;
}

/** 從 Step 2 JSON 取出 goal_clauses（沒有則回傳 null＝未拆解） */
export function readClauses(understanding) {
  const c = understanding && understanding.goal_clauses;
  return Array.isArray(c) && c.length ? c : null;
}

/** 子句 → BT 對應：回傳 [{ ref, leaf(1 起算或 0=整棵樹), field, text, found }] */
export function traceClause(clause, bt) {
  const leaves = btLeaves(bt);
  const res = [];
  for (const ref of clause.maps_to || []) {
    if (ref === 'Sequence') { res.push({ ref, leaf: 0, field: null, text: `Sequence（${leaves.length} 個任務的執行順序）`, found: leaves.length > 0 }); continue; }
    let m = /^Target=(.+)$/.exec(ref);
    if (m) {
      const i = leaves.findIndex((l) => l.Target === m[1]);
      res.push({ ref, leaf: i + 1, field: 'Target', text: i >= 0 ? `#${i + 1} FindGraspPoint · Target=${m[1]}` : `找不到 Target=${m[1]}`, found: i >= 0 });
      continue;
    }
    m = /^(\w+)@(.+)$/.exec(ref);
    if (m) {
      const [, field, tg] = m;
      const idx = tg === '*' ? leaves.map((_, i) => i) : [leaves.findIndex((l) => l.Target === tg)];
      for (const i of idx) {
        const l = leaves[i];
        res.push({ ref, leaf: i + 1, field, text: l ? `#${i + 1} ${l.Target} · ${field}=${JSON.stringify(l[field])}` : `找不到 ${tg}`, found: !!l && l[field] !== undefined });
      }
      continue;
    }
    res.push({ ref, leaf: -1, field: null, text: `無法解析：${ref}`, found: false });
  }
  return res;
}

/**
 * 依模擬結果判定子句：tasks = [{ target, status, placed?, error, collisions(數字或陣列) , cycle? }]
 * done = 排程是否已結束（no_collision、cycle_time_max 結束後才判定達成；碰撞一發生就判定未達成）
 * 回傳 { id, clause, status: 'pass'|'fail'|'pending', evidence }
 */
export function evalClause(clause, tasks, done, totalTime, ctx = {}) {
  const nm = (id) => (ctx.labels && ctx.labels[id] ? `${ctx.labels[id]}（${id}）` : id);
  const touchedBy = (obj) => { for (let i = 0; i < tasks.length; i++) { const cs = Array.isArray(tasks[i].collisions) ? tasks[i].collisions : []; const c = cs.find((x) => x && (x.a === obj || x.b === obj)); if (c) return { i, c }; } return null; };
  const ck = clause.check || {};
  const col = (t) => (Array.isArray(t.collisions) ? t.collisions.length : t.collisions || 0);
  const placed = (t) => t && (t.placed === true || t.status === 'ok');
  const find = (tg) => tasks.find((t) => t.target === tg);
  const r = (status, evidence) => ({ id: clause.id, clause: clause.clause, status, evidence });
  switch (ck.type) {
    case 'target_placed': {
      const t = find(ck.target);
      if (!t) return r('fail', `BT 中沒有 ${ck.target}`);
      if (placed(t)) return r('pass', `${ck.target} 放置成功，誤差 ${((t.error || 0) * 100).toFixed(1)} cm`);
      if (['miss', 'offset', 'skip'].includes(t.status)) return r('fail', `${ck.target} ${t.status === 'miss' ? '夾取失敗' : t.status === 'skip' ? '任務略過' : '放置偏差'}`);
      return r(done ? 'fail' : 'pending', `${ck.target} 尚未完成`);
    }
    case 'no_collision': {
      const n = tasks.reduce((a, t) => a + col(t), 0);
      if (n > 0) return r('fail', `碰撞 ${n} 次`);
      return r(done ? 'pass' : 'pending', done ? '碰撞 0 次' : '目前碰撞 0 次');
    }
    case 'cycle_time_max': {
      const lim = Number(ck.seconds);
      if (!done) return r('pending', `上限 ${lim} s`);
      return r(totalTime <= lim ? 'pass' : 'fail', `總週期 ${(+totalTime).toFixed(1)} s ${totalTime <= lim ? '≤' : '>'} ${lim} s`);
    }
    case 'order_before': {
      const ia = tasks.findIndex((t) => t.target === ck.before), ib = tasks.findIndex((t) => t.target === ck.after);
      if (ia < 0 || ib < 0) return r('fail', `BT 中缺少 ${ia < 0 ? ck.before : ck.after}`);
      if (ia > ib) return r('fail', `${ck.after} 排在 ${ck.before} 之前`);
      const a = tasks[ia], b = tasks[ib];
      if (placed(a) && placed(b)) return r('pass', `任務 #${ia + 1} ${ck.before} 先完成，再完成 #${ib + 1} ${ck.after}`);
      if (['miss', 'offset', 'skip'].includes(a.status) || ['miss', 'offset', 'skip'].includes(b.status)) return r('fail', `${placed(a) ? ck.after : ck.before} 未完成`);
      return r(done ? 'fail' : 'pending', placed(a) ? `${ck.before} 已移開，等待 ${ck.after}` : `等待 ${ck.before} 先完成`);
    }
    case 'placed_in': {
      const t = find(ck.target);
      if (!t) return r('fail', `BT 中沒有搬移 ${nm(ck.target)}`);
      const area = ctx.containers && ctx.containers[ck.container];
      if (!area) return r('fail', `場景中沒有容器 ${nm(ck.container)}`);
      if (['miss', 'skip'].includes(t.status)) return r('fail', `${nm(ck.target)} ${t.status === 'miss' ? '夾取失敗' : '任務略過'}`);
      if (t.status === 'pending' || t.status === 'running') return r(done ? 'fail' : 'pending', `${nm(ck.target)} 尚未放置`);
      // v5.2.2：一律看沙盒中物件的實際最終位置（包圍盒中心的 x、z 在可放置區域內，且底部停在托盤底板上），不看指令座標
      const f = finalOf(ctx, ck.target);
      if (!f) return r(done ? 'fail' : 'pending', `${nm(ck.target)} 沒有最終位置紀錄`);
      const floor = area.floorTop != null ? area.floorTop : null;
      const inXZ = f.c[0] > area.lo[0] && f.c[0] < area.hi[0] && f.c[2] > area.lo[2] && f.c[2] < area.hi[2];
      const onFloor = f.bottom == null || floor == null ? f.c[1] < area.top + 0.05 : f.bottom > floor - 0.015 && f.bottom < floor + 0.02;
      if (inXZ && onFloor) return r('pass', `${nm(ck.target)} 最終停在 ${nm(ck.container)} 內（${posText(f)}）`);
      return r(done || t.status ? 'fail' : 'pending', !inXZ ? `${nm(ck.target)} 最終位置（${posText(f)}）不在 ${nm(ck.container)} 可放置區域內` : `${nm(ck.target)} 在 ${nm(ck.container)} 範圍上方，但底部高度 ${(f.bottom * 100).toFixed(1)} cm 沒有停在底板（${(floor * 100).toFixed(1)} cm）上`);
    }
    case 'placed_on': {
      const t = find(ck.target);
      if (!t) return r('fail', `BT 中沒有搬移 ${nm(ck.target)}`);
      const area = ctx.supports && ctx.supports[ck.support];
      if (!area) return r('unknown', `${nm(ck.support)} 不是方塊或托盤，沙盒無法判定「放在上面」`);
      if (['miss', 'skip'].includes(t.status)) return r('fail', `${nm(ck.target)} ${t.status === 'miss' ? '夾取失敗' : '任務略過'}`);
      if (t.status === 'pending' || t.status === 'running') return r(done ? 'fail' : 'pending', `${nm(ck.target)} 尚未放置`);
      const f = finalOf(ctx, ck.target);
      if (!f) return r(done ? 'fail' : 'pending', `${nm(ck.target)} 沒有最終位置紀錄`);
      const inXZ = f.c[0] > area.lo[0] && f.c[0] < area.hi[0] && f.c[2] > area.lo[2] && f.c[2] < area.hi[2];
      const onTop = f.bottom == null ? f.c[1] > area.top - 0.005 : f.bottom > area.top - 0.01 && f.bottom < area.top + 0.02;
      if (inXZ && onTop) return r('pass', `${nm(ck.target)} 最終停在 ${nm(ck.support)} ${area.container ? '可放置區域' : '頂面'}上（${posText(f)}）`);
      return r(done || t.status ? 'fail' : 'pending', !inXZ ? `${nm(ck.target)} 最終位置（${posText(f)}）不在 ${nm(ck.support)} ${area.container ? '可放置區域' : '頂面'}範圍內` : `${nm(ck.target)} 在 ${nm(ck.support)} 範圍上方，但底部高度 ${(f.bottom * 100).toFixed(1)} cm 沒有停在${area.container ? '底板' : '頂面'}（${(area.top * 100).toFixed(1)} cm）上`);
    }
    case 'not_touched': {
      const h = touchedBy(ck.object);
      if (h) return r('fail', `任務 #${h.i + 1} 執行時 ${h.c.a === ck.object ? nm(h.c.b) : nm(h.c.a)} 碰到 ${nm(ck.object)}（${h.c.phase}）`);
      if (ck.also_not_moved) {   // v5.2.2：「不得碰觸」與「不得移動」合併成一條時兩項都檢查
        const tol = Number.isFinite(Number(ck.tolerance_m)) && Number(ck.tolerance_m) > 0 ? Number(ck.tolerance_m) : 0.02;
        if (tasks.some((t) => t.target === ck.object)) return r('fail', `BT 搬移了不得移動的 ${nm(ck.object)}`);
        const d = ctx.moved ? ctx.moved[ck.object] : undefined;
        if (d !== undefined && d > tol) return r('fail', `${nm(ck.object)} 被移動 ${(d * 100).toFixed(1)} cm（容許 ${(tol * 100).toFixed(0)} cm）`);
        if (d === undefined && done) return r('fail', `沒有 ${nm(ck.object)} 的位置紀錄`);
        return r(done ? 'pass' : 'pending', `${done ? '執行期間' : '目前'}未碰觸 ${nm(ck.object)}，位移 ${((d || 0) * 100).toFixed(1)} cm（容許 ${(tol * 100).toFixed(0)} cm）`);
      }
      return r(done ? 'pass' : 'pending', done ? `執行期間未碰觸 ${nm(ck.object)}` : `目前未碰觸 ${nm(ck.object)}`);
    }
    case 'not_moved': {
      const tol = Number.isFinite(Number(ck.tolerance_m)) ? Number(ck.tolerance_m) : 0.02;
      if (tasks.some((t) => t.target === ck.object)) return r('fail', `BT 搬移了不得移動的 ${nm(ck.object)}`);
      const d = ctx.moved ? ctx.moved[ck.object] : undefined;
      if (d === undefined) return r(done ? 'fail' : 'pending', `沒有 ${nm(ck.object)} 的位置紀錄`);
      if (d > tol) return r('fail', `${nm(ck.object)} 被移動 ${(d * 100).toFixed(1)} cm（容許 ${(tol * 100).toFixed(0)} cm）`);
      return r(done ? 'pass' : 'pending', `${nm(ck.object)} 位移 ${(d * 100).toFixed(1)} cm（容許 ${(tol * 100).toFixed(0)} cm）`);
    }
    default:
      return r('fail', `不支援的 check.type：${ck.type}`);
  }
}

/** 物件的實際最終位置：ctx.bounds（沙盒的世界座標包圍盒）優先，否則用 ctx.final 的參考點；回傳 { c: 中心 [x,y,z], bottom: 底部高度或 null } */
function finalOf(ctx, id) {
  const b = ctx && ctx.bounds && ctx.bounds[id];
  if (b && Array.isArray(b.lo) && Array.isArray(b.hi)) return { c: [(b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2], bottom: b.lo[1] };
  const p = ctx && ctx.final && ctx.final[id];
  return Array.isArray(p) ? { c: p, bottom: null } : null;
}
const posText = (f) => `x ${(f.c[0] * 100).toFixed(0)}、z ${(f.c[2] * 100).toFixed(0)} cm${f.bottom != null ? `，底部高度 ${(f.bottom * 100).toFixed(1)} cm` : ''}`;

/**
 * 整體目標對照。ctx.unverifiable = [{ text, reason }]（Step 2 列為無法檢查或場景中找不到的要求）一律計入分母、狀態 unknown。
 * ctx.runFailed（沙盒 FAIL：碰撞或任務失敗）或 ctx.precheckFailed（預檢未通過）時，不算「全部達成」，blocked 寫明原因。
 * 回傳 { met, failed, unknown, total, all_met, blocked, items }
 */
export function evalGoal(clauses, tasks, done, totalTime, ctx = {}) {
  const extra = Array.isArray(ctx && ctx.unverifiable) ? ctx.unverifiable : [];
  if (!clauses && !extra.length) return null;
  const items = (clauses || []).map((c) => evalClause(c, tasks, done, totalTime, ctx));
  extra.forEach((u, i) => items.push({ id: `U${i + 1}`, clause: String(u.text || '').slice(0, 80), status: 'unknown', evidence: String(u.reason || '無法檢查').slice(0, 160) }));
  const met = items.filter((x) => x.status === 'pass').length, failed = items.filter((x) => x.status === 'fail').length, unknown = items.filter((x) => x.status === 'unknown').length;
  const blocked = ctx && ctx.precheckFailed ? '預檢未通過' : ctx && ctx.runFailed ? `行為樹 FAIL（${ctx.runFailed}）` : '';
  return { met, failed, unknown, total: items.length, all_met: !!done && met === items.length && !blocked, blocked, items };
}

/** 目標對照的一行摘要：「達成 a／未達成 b／無法檢查 c（共 m 條）」，有 blocked 時加註不算全部達成 */
export function goalSummary(g) {
  if (!g) return '';
  const f = g.failed ?? (g.total - g.met), u = g.unknown || 0;
  return `達成 ${g.met}／未達成 ${f}／無法檢查 ${u}（共 ${g.total} 條）${g.blocked ? `；${g.blocked}，目標不算全部達成` : ''}`;
}
