// 語意目標可追溯：goal_clauses ↔ BT 節點對應、依模擬結果判定每個子句是否達成
// 主程式（Step 4「語意目標追溯」卡片）與 3D 沙盒（目標文字條、報告「目標達成對照」）共用。
//
// goal_clause 格式：
//   { "id": "G1", "clause": "鎖定中央藍色圓柱體", "intent": "目標物辨識",
//     "maps_to": ["Target=central_t_assembly"], "check": { "type": "target_placed", "target": "central_t_assembly" } }
// maps_to：Target=<物件>（該任務的 FindGraspPoint）、<欄位>@<物件>（該任務的某欄位，如 rot_euler@shaft_top）、
//          <欄位>@*（每個任務的該欄位）、Sequence（整棵行為樹的執行順序）
// check.type：target_placed {target} · no_collision · cycle_time_max {seconds} · order_before {before, after}

export const CHECK_TYPES = ['target_placed', 'no_collision', 'cycle_time_max', 'order_before'];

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
export function evalClause(clause, tasks, done, totalTime) {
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
    default:
      return r('fail', `不支援的 check.type：${ck.type}`);
  }
}

export function evalGoal(clauses, tasks, done, totalTime) {
  if (!clauses) return null;
  const items = clauses.map((c) => evalClause(c, tasks, done, totalTime));
  return { met: items.filter((x) => x.status === 'pass').length, total: items.length, items };
}
