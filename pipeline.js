// GDO 試用版 v5.1：Gemini 呼叫、錯誤說明、各步驟輸出的程式檢查（不碰畫面）
// 金鑰只由呼叫端傳入（取自頁面輸入欄），只放在 x-goog-api-key 標頭，只送往 generativelanguage.googleapis.com。

import { normalizeScene, sceneFromDetections, BUILTIN_OBJECTS } from './scene.js';
import { staticCheck } from './bt_check.js';
import { CHECK_TYPES, autoMapsTo, clauseObjects } from './goal_check.js';
import { SCENE_SCHEMA, GOAL_SCHEMA, PLAN_SCHEMA, BT_SCHEMA, scenePrompt, goalPrompt, planPrompt, btPrompt } from './prompts.js';

export const MAX_CORRECTIONS = 2;        // Step 3、4 合計最多修正 2 輪
const MAX_RESPONSE_CHARS = 200000;       // 模型回應大小上限
const TIMEOUT_MS = 90000;

export class GeminiError extends Error {
  constructor(kind, message, hint) { super(message); this.name = 'GeminiError'; this.kind = kind; this.hint = hint; }
}
const ERR = {
  key: ['金鑰無效或沒有權限', '請確認 API Key 是否正確、是否已在 Google AI Studio 啟用。'],
  quota: ['額度不足或呼叫太頻繁（HTTP 429）', '請稍候一分鐘再試，或到 Google AI Studio 查看用量與額度。'],
  model: ['找不到這個模型（HTTP 404）', '請在「Gemini Model」改選其他模型。'],
  server: ['Google 服務暫時發生錯誤', '請稍後再試；持續發生可改選其他模型。'],
  timeout: ['呼叫逾時（超過 90 秒沒有回應）', '請再試一次；影像太大時可先縮小再上傳。'],
  blocked: ['回應被 Google 的安全機制擋下', '請修改目標文字或換一張照片後再試。'],
  badjson: ['模型回傳的內容不是合法 JSON', '請再試一次；仍失敗時可改選其他模型，或手動編輯 JSON。'],
  empty: ['模型沒有回傳內容', '請再試一次，或改選其他模型。'],
  network: ['無法連線到 Google', '請確認網路連線，或稍後再試。'],
  cancel: ['已取消', ''],
  bad: ['請求格式錯誤（HTTP 400）', '請改選其他模型或稍後再試。'],
};
const mk = (kind, extra) => new GeminiError(kind, ERR[kind][0] + (extra ? `：${extra}` : ''), ERR[kind][1]);

/**
 * 呼叫 Gemini generateContent，要求以 JSON 結構化輸出（generationConfig.responseMimeType＋responseJsonSchema）。
 * image：{ mimeType, data(base64) } 或 null。回傳解析後的 JSON 物件。
 */
export async function callGemini({ apiKey, model, prompt, image = null, schema = null, signal = null, timeoutMs = TIMEOUT_MS, fetchImpl = fetch }) {
  if (!apiKey) throw mk('key', '未輸入 API Key');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const parts = [{ text: prompt }];
  if (image) parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
  const body = { contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', ...(schema ? { responseJsonSchema: schema } : {}) } };
  const ctl = new AbortController();
  let timedOut = false;
  const tm = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) { if (signal.aborted) ctl.abort(); else signal.addEventListener('abort', onAbort); }
  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(body), signal: ctl.signal });
  } catch (e) {
    if (timedOut) throw mk('timeout');
    if (signal && signal.aborted) throw mk('cancel');
    throw mk('network');
  } finally {
    clearTimeout(tm);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  let text = '';
  try { text = await res.text(); } catch { text = ''; }
  if (!res.ok) {
    const msg = (() => { try { const j = JSON.parse(text); return String((j.error && (j.error.message || j.error.status)) || ''); } catch { return ''; } })().slice(0, 160);
    if (res.status === 400 && /api[_ ]?key/i.test(msg + text)) throw mk('key', msg);
    if (res.status === 401 || res.status === 403) throw mk('key', `HTTP ${res.status}`);
    if (res.status === 404) throw mk('model', model);
    if (res.status === 429) throw mk('quota');
    if (res.status >= 500) throw mk('server', `HTTP ${res.status}`);
    throw mk('bad', msg);
  }
  let data;
  try { data = JSON.parse(text); } catch { throw mk('badjson'); }
  if (data && data.promptFeedback && data.promptFeedback.blockReason) throw mk('blocked', data.promptFeedback.blockReason);
  const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
  if (!cand) throw mk('empty');
  if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION', 'IMAGE_SAFETY'].includes(cand.finishReason)) throw mk('blocked', cand.finishReason);
  const out = (cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : []).map((p) => (typeof p.text === 'string' ? p.text : '')).join('').trim();
  if (!out) throw mk('empty');
  if (out.length > MAX_RESPONSE_CHARS) throw mk('badjson', '回應過長');
  try { return JSON.parse(out); } catch { /* 有些模型會包一層 ```json */ }
  const m = out.match(/\{[\s\S]*\}/);
  if (!m) throw mk('badjson');
  try { return JSON.parse(m[0]); } catch { throw mk('badjson'); }
}

// ---------------------------------------------------------------- 場景
/** Step 1 的輸出（編輯器內容）→ { scene（桌面模式）或 null（內建場景）, builtin } */
export function readScene(v) {
  if (!v || typeof v !== 'object') return { scene: null, builtin: false, legacy: true };
  if (v.builtin === true) return { scene: null, builtin: true, legacy: false };
  if (Array.isArray(v.objects) && v.objects.length && v.objects.every((o) => o && typeof o === 'object' && Array.isArray(o.pos))) return { scene: normalizeScene(v).scene, builtin: false, legacy: false };
  return { scene: null, builtin: false, legacy: true };   // v5.0.1 範例格式（environment_entities…）
}
export function sceneIds(scene) { return scene ? scene.objects.map((o) => o.id) : BUILTIN_OBJECTS.map((o) => o.id); }

/** Step 1：Gemini 影像辨識 → 編輯器用的 JSON（scene＋目標物件＋調整紀錄） */
export async function runStep1(opts) {
  const det = await callGemini({ ...opts, prompt: scenePrompt(opts.goal), image: opts.image, schema: SCENE_SCHEMA });
  const raw = sceneFromDetections(det);
  const { scene, adjustments, errors } = normalizeScene(raw);
  const byLabel = (l) => { if (!l) return null; const i = (det.objects || []).findIndex((o) => o && o.label === l); return i >= 0 && raw.objects[i] ? raw.objects[i].id : null; };
  return { ...scene, target_object: byLabel(det.target_label), destination: byLabel(det.destination_label), adjustments, ...(errors.length ? { scene_errors: errors } : {}) };
}

// ---------------------------------------------------------------- Step 2
/** 檢查並整理子句：只保留引用到場景中存在物件的子句；maps_to 由程式依 check 產生 */
export function checkUnderstanding(u, scene) {
  const ids = new Set(sceneIds(scene));
  const trays = new Set(scene ? scene.objects.filter((o) => o.kind === 'tray').map((o) => o.id) : []);
  const problems = [], notFound = [];
  const out = { task_summary: String((u && u.task_summary) || '').slice(0, 400), failure_modes: Array.isArray(u && u.failure_modes) ? u.failure_modes.slice(0, 6).map((x) => String(x).slice(0, 200)) : [], goal_clauses: [], not_found: [] };
  for (const nf of Array.isArray(u && u.not_found) ? u.not_found : []) if (String(nf).trim()) notFound.push(String(nf).slice(0, 60));
  const modelNotFound = notFound.length > 0;
  let n = 0;
  for (const c of Array.isArray(u && u.goal_clauses) ? u.goal_clauses : []) {
    if (!c || typeof c !== 'object' || !c.check || !CHECK_TYPES.includes(c.check.type)) { problems.push(`略過格式不符的子句：${JSON.stringify(c).slice(0, 80)}`); continue; }
    const ck = { type: c.check.type };
    for (const k of ['target', 'container', 'object', 'before', 'after']) if (typeof c.check[k] === 'string' && c.check[k]) ck[k] = c.check[k];
    if (ck.type === 'cycle_time_max') { const s = Number(c.check.seconds); if (!(s > 0)) { problems.push(`略過子句「${c.clause}」：時間上限不是正數`); continue; } ck.seconds = s; }
    const missing = clauseObjects(ck).filter((id) => !ids.has(id));
    if (missing.length) { if (!modelNotFound) missing.forEach((id) => notFound.push(id)); problems.push(`子句「${String(c.clause).slice(0, 40)}」引用了場景中沒有的 ${missing.join('、')}，已略過`); continue; }
    if (ck.type === 'placed_in' && !trays.has(ck.container)) { problems.push(`子句「${String(c.clause).slice(0, 40)}」的容器 ${ck.container} 不是托盤／容器，已略過`); continue; }
    if (ck.type === 'placed_in' && !scene) { problems.push('內建場景沒有托盤，改用放置區'); ck.type = 'target_placed'; delete ck.container; }
    if ((ck.type === 'placed_in' || ck.type === 'target_placed') && trays.has(ck.target)) { problems.push(`子句「${String(c.clause).slice(0, 40)}」要搬的是托盤，已略過`); continue; }
    if (['placed_in', 'target_placed'].includes(ck.type) && !ck.target) { problems.push(`子句「${String(c.clause).slice(0, 40)}」缺少要搬的物件，已略過`); continue; }
    n++;
    out.goal_clauses.push({ id: `G${n}`, clause: String(c.clause || '').slice(0, 80), intent: ck.type, maps_to: autoMapsTo(ck), check: ck });
  }
  out.not_found = [...new Set(notFound)];
  if (!out.goal_clauses.length) problems.push('沒有任何可檢查的子目標');
  return { understanding: out, problems, notFound: out.not_found };
}

export async function runStep2(opts) {
  const u = await callGemini({ ...opts, prompt: goalPrompt(opts.goal, opts.scene), schema: GOAL_SCHEMA });
  return checkUnderstanding(u, opts.scene);
}

// ---------------------------------------------------------------- Step 3
function forbiddenTargets(understanding) {
  const s = new Set();
  for (const c of (understanding && understanding.goal_clauses) || []) if (c.check && ['not_touched', 'not_moved'].includes(c.check.type) && c.check.object) s.add(c.check.object);
  return s;
}
function placeGoals(understanding) {
  return ((understanding && understanding.goal_clauses) || []).filter((c) => c.check && ['placed_in', 'target_placed'].includes(c.check.type));
}
/** 策略與子句是否一致：回傳錯誤清單（空＝一致） */
export function checkPlan(plan, understanding, scene) {
  const errs = [];
  const ids = new Set(sceneIds(scene));
  const steps = Array.isArray(plan && plan.steps) ? plan.steps : [];
  const moves = steps.filter((s) => s && s.action === 'move').sort((a, b) => (a.order || 0) - (b.order || 0));
  const forb = forbiddenTargets(understanding);
  if (!moves.length) errs.push('策略中沒有任何 move 步驟');
  for (const s of moves) {
    if (!ids.has(s.object)) errs.push(`move 的物件 ${s.object} 不在場景中`);
    if (forb.has(s.object)) errs.push(`${s.object} 是「不得碰觸／不得移動」的物件，不能出現在 move`);
    if (scene && scene.objects.some((o) => o.id === s.object && o.kind === 'tray')) errs.push(`${s.object} 是托盤，不能搬`);
  }
  for (const c of placeGoals(understanding)) {
    const m = moves.find((s) => s.object === c.check.target);
    if (!m) errs.push(`子目標 ${c.id} 要放置 ${c.check.target}，但策略沒有搬它`);
    else if (c.check.type === 'placed_in' && m.destination !== c.check.container) errs.push(`子目標 ${c.id} 要放進 ${c.check.container}，策略卻放到 ${m.destination}`);
  }
  for (const c of ((understanding && understanding.goal_clauses) || []).filter((x) => x.check && x.check.type === 'order_before')) {
    const ia = moves.findIndex((s) => s.object === c.check.before), ib = moves.findIndex((s) => s.object === c.check.after);
    if (ia >= 0 && ib >= 0 && ia > ib) errs.push(`子目標 ${c.id} 要求先搬 ${c.check.before} 再搬 ${c.check.after}，策略順序相反`);
  }
  return errs;
}

// ---------------------------------------------------------------- Step 4
const isTriple = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
/** 行為樹的程式檢查：格式、Target、不得搬的物件、模擬前預檢錯誤。回傳 { errors, check } */
export function checkBT(bt, understanding, scene) {
  const errors = [];
  if (!bt || typeof bt !== 'object' || !Array.isArray(bt.Nodes)) return { errors: ['行為樹格式錯誤：缺少根層 Nodes 陣列'], check: null };
  const leaves = [];
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (n.Node === 'FindGraspPoint') leaves.push(n); (Array.isArray(n.Nodes) ? n.Nodes : []).forEach(walk); };
  walk(bt);
  if (!leaves.length) errors.push('找不到任何 FindGraspPoint 節點');
  const ids = new Set(sceneIds(scene));
  const forb = forbiddenTargets(understanding);
  leaves.forEach((l, i) => {
    const k = i + 1;
    if (!ids.has(l.Target)) errors.push(`任務 #${k}：Target「${l.Target}」不在場景中`);
    if (forb.has(l.Target)) errors.push(`任務 #${k}：「${l.Target}」是不得碰觸／不得移動的物件，不能當 Target`);
    for (const f of ['offset_xyz', 'rot_euler', 'drop_xyz']) if (!isTriple(l[f])) errors.push(`任務 #${k}：${f} 必須是 3 個數值`);
  });
  for (const c of placeGoals(understanding)) if (!leaves.some((l) => l.Target === c.check.target)) errors.push(`子目標 ${c.id} 要放置 ${c.check.target}，行為樹中沒有這個 Target`);
  const withScene = scene ? { ...bt, _scene: scene } : bt;
  const chk = staticCheck(withScene);
  for (const it of chk.items) if (it.level === 'err' && !errors.some((e) => e.includes(it.text))) errors.push(it.text);
  return { errors, check: chk };
}

/** Step 4 輸出整理：只留行為樹欄位，附上 _scene（桌面模式） */
export function cleanBT(bt, scene) {
  const out = { Action: 'Sequence', Nodes: [] };
  const leaves = [];
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (n.Node === 'FindGraspPoint') leaves.push(n); (Array.isArray(n.Nodes) ? n.Nodes : []).forEach(walk); };
  walk(bt);
  for (const l of leaves) out.Nodes.push({ Node: 'Sequence', Nodes: [{ Node: 'FindGraspPoint', Target: String(l.Target ?? ''), offset_xyz: l.offset_xyz, rot_euler: l.rot_euler, drop_xyz: l.drop_xyz }] });
  if (scene) out._scene = scene;
  return out;
}

export { planPrompt, btPrompt, PLAN_SCHEMA, BT_SCHEMA };
