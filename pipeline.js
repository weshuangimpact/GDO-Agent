// GDO 試用版 v5.2：Gemini 呼叫（自動重試、自動換模型）、錯誤說明、各步驟輸出的程式檢查（不碰畫面）
// 金鑰只由呼叫端傳入（取自頁面輸入欄），只放在 x-goog-api-key 標頭，只送往 generativelanguage.googleapis.com。

import { normalizeScene, sceneFromDetections, BUILTIN_OBJECTS } from './scene.js';
import { staticCheck, suggestBT, ungraspable } from './bt_check.js';
import { CHECK_TYPES, autoMapsTo, clauseObjects } from './goal_check.js';
import { SCENE_SCHEMA, GOAL_SCHEMA, PLAN_SCHEMA, BT_SCHEMA, scenePrompt, goalPrompt, planPrompt, btPrompt, movesFromPlan } from './prompts.js';

export const MAX_CORRECTIONS = 2;        // Step 3、4 合計最多修正 2 輪
const MAX_RESPONSE_CHARS = 200000;       // 模型回應大小上限
const TIMEOUT_MS = 90000;
export const STEP1_TIMEOUT_MS = 120000;   // Step 1 含影像，預設 120 秒（頁面可調）

export class GeminiError extends Error {
  constructor(kind, message, hint) { super(message); this.name = 'GeminiError'; this.kind = kind; this.hint = hint; }
}
const ERR = {
  key: ['金鑰無效或沒有權限', '請確認 API Key 是否正確、是否已在 Google AI Studio 啟用。'],
  quota: ['額度不足或呼叫太頻繁（HTTP 429）', '請稍候一分鐘再試，或到 Google AI Studio 查看用量與額度。'],
  model: ['找不到這個模型（HTTP 404）', '請在「Gemini Model」改選其他模型。'],
  server: ['Google 服務暫時發生錯誤', '請稍後再試；持續發生可改選其他模型。'],
  timeout: ['呼叫逾時（等待太久沒有回應）', '請再試一次；影像太大時可先縮小再上傳，或在「進階」調高 Step 1 逾時秒數。'],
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
    if (res.status >= 500) throw mk('server', `HTTP ${res.status}`);   // 含 503 忙碌、529 過載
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

// ---------------------------------------------------------------- 自動重試與自動換模型
// 503／429／529（含其他 5xx）、逾時、網路錯誤：同一模型最多重試 3 次（約 2、5、10 秒，加少量隨機）；
// 仍失敗且允許自動換模型 → 依模型清單順序改用下一個模型再試一輪（同一把金鑰）；全部失敗才拋出錯誤。
// 401／403／400、找不到模型、安全機制、格式錯誤不重試（找不到模型時允許換模型）。
export const RETRY_DELAYS_MS = [2000, 5000, 10000];
const RETRYABLE = new Set(['server', 'quota', 'timeout', 'network']);
function waitMs(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(mk('cancel'));
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', on); resolve(); }, ms);
    const on = () => { clearTimeout(t); reject(mk('cancel')); };
    if (signal) signal.addEventListener('abort', on, { once: true });
  });
}
/**
 * opts：callGemini 的參數，另加 models（模型清單，依序）、autoSwitch（預設 true）、onStatus(文字)、retryDelays、onModel(實際使用的模型)
 * 回傳 { data, model（實際使用的模型）, switched: [{ from, to, reason }], retries }
 */
export async function callWithRetry(opts) {
  const list = Array.isArray(opts.models) && opts.models.length ? opts.models : [opts.model];
  const start = Math.max(0, list.indexOf(opts.model));
  const order = [opts.model, ...list.slice(start + 1), ...list.slice(0, start)].filter((m, i, a) => m && a.indexOf(m) === i);
  const models = opts.autoSwitch === false ? [opts.model] : order;
  const delays = Array.isArray(opts.retryDelays) ? opts.retryDelays : RETRY_DELAYS_MS;
  const say = (t) => { if (typeof opts.onStatus === 'function') opts.onStatus(t); };
  const switched = [];
  let retries = 0, last = null;
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const data = await callGemini({ ...opts, model });
        return { data, model, switched, retries };
      } catch (e) {
        last = e;
        if (!(e instanceof GeminiError) || e.kind === 'cancel') throw e;
        if (e.kind === 'model') break;                       // 這個模型不能用 → 直接換下一個
        if (!RETRYABLE.has(e.kind)) throw e;
        if (attempt === delays.length) break;
        retries++;
        say(`服務忙碌（${e.message}），第 ${attempt + 1} 次重試…`);
        await waitMs(delays[attempt] + Math.round(Math.random() * Math.min(500, delays[attempt] * 0.25)), opts.signal);
      }
    }
    if (mi + 1 < models.length) {
      switched.push({ from: model, to: models[mi + 1], reason: last ? last.message : '' });
      say(`${model} 忙碌，已改用 ${models[mi + 1]}`);
      if (typeof opts.onModel === 'function') opts.onModel(models[mi + 1]);
    }
  }
  const tried = models.join('、');
  const err = new GeminiError(last ? last.kind : 'server', `${last ? last.message : '呼叫失敗'}（${retries ? '已重試，' : ''}試過的模型：${tried}）`,
    opts.autoSwitch === false ? '可開啟「自動換模型」，或改選其他模型、稍後再試。' : '所有模型都暫時無法使用，請稍後再試。');
  throw err;
}
const call = async (opts, extra) => { const r = await callWithRetry({ ...opts, ...extra }); if (typeof opts.onUsed === 'function') opts.onUsed(r); return r.data; };
export { call as callAI };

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
  const det = await call({ timeoutMs: STEP1_TIMEOUT_MS, ...opts }, { prompt: scenePrompt(opts.goal), image: opts.image, schema: SCENE_SCHEMA });
  return sceneJsonFromDetections(det);
}
/** Step 1 辨識結果 → 編輯器 JSON：場景＋目標物件＋調整紀錄＋夾爪無法夾取的物件 */
export function sceneJsonFromDetections(det) {
  const raw = sceneFromDetections(det);
  const { scene, adjustments, errors } = normalizeScene(raw);
  const byLabel = (l) => { if (!l) return null; const i = (det.objects || []).findIndex((o) => o && o.label === l); return i >= 0 && raw.objects[i] ? raw.objects[i].id : null; };
  const ug = ungraspable(scene);
  return { ...scene, target_object: byLabel(det.target_label), destination: byLabel(det.destination_label), adjustments, ...(Object.keys(ug).length ? { ungraspable: ug } : {}), ...(errors.length ? { scene_errors: errors } : {}) };
}

// ---------------------------------------------------------------- Step 2
/** 使用者目標切成幾段要求（逗號、句號、分號），用來檢查模型有沒有漏交代 */
export function goalSegments(goal) {
  return String(goal || '').split(/[，,。；;！!？?\n]+/).map((x) => x.trim()).filter((x) => x.length >= 2);
}
const chars = (t) => new Set(String(t || '').replace(/[\s，,。；;、「」]/g, '').split(''));
function covers(seg, texts) {
  const a = chars(seg);
  if (!a.size) return true;
  return texts.some((t) => { const b = chars(t); let n = 0; for (const c of a) if (b.has(c)) n++; return n / a.size >= 0.5; });
}

/**
 * 檢查並整理 Step 2：
 * - 只保留引用到場景中存在物件的子句；maps_to 由程式依 check 產生
 * - 無法檢查（unverifiable）與場景中找不到（not_found）的要求一律保留下來，沙盒對照時計入分母
 * - 每一項要求都要有交代；模型漏掉的段落列為無法檢查並提示
 * - 模型改寫了使用者的要求（reinterpreted，或「找不到卻仍做成子目標」）→ 需要使用者按「接受這個改寫」
 */
export function checkUnderstanding(u, scene, goal = '') {
  const ids = new Set(sceneIds(scene));
  const kindOf = (id) => (scene ? (scene.objects.find((o) => o.id === id) || {}).kind : null);
  const trays = new Set(scene ? scene.objects.filter((o) => o.kind === 'tray').map((o) => o.id) : []);
  const problems = [], notFound = [], unverifiable = [];
  const S = (x, n) => String(x ?? '').slice(0, n);
  const out = { task_summary: S(u && u.task_summary, 400), failure_modes: Array.isArray(u && u.failure_modes) ? u.failure_modes.slice(0, 6).map((x) => S(x, 200)) : [], goal_clauses: [], not_found: [], unverifiable: [], reinterpreted: [], requirements: [] };
  for (const nf of Array.isArray(u && u.not_found) ? u.not_found : []) if (String(nf).trim()) notFound.push(S(nf, 60));
  for (const x of Array.isArray(u && u.unverifiable) ? u.unverifiable : []) if (x && String(x.requirement || '').trim()) unverifiable.push({ text: S(x.requirement, 80), reason: S(x.reason || '沙盒無法檢查', 160) });
  const modelNotFound = notFound.length > 0;
  const idMap = {};   // 模型給的子句 id → 程式重新編號後的 id
  let n = 0;
  for (const c of Array.isArray(u && u.goal_clauses) ? u.goal_clauses : []) {
    const label = S(c && c.clause, 40);
    if (!c || typeof c !== 'object' || !c.check || !CHECK_TYPES.includes(c.check.type)) { problems.push(`略過格式不符的子句：${JSON.stringify(c).slice(0, 80)}`); continue; }
    const ck = { type: c.check.type };
    for (const k of ['target', 'container', 'support', 'object', 'before', 'after']) if (typeof c.check[k] === 'string' && c.check[k]) ck[k] = c.check[k];
    if (ck.type === 'cycle_time_max') { const s2 = Number(c.check.seconds); if (!(s2 > 0)) { problems.push(`略過子句「${label}」：時間上限不是正數`); continue; } ck.seconds = s2; }
    const missing = clauseObjects(ck).filter((id) => !ids.has(id));
    if (missing.length) {
      if (!modelNotFound) missing.forEach((id) => notFound.push(id));
      unverifiable.push({ text: S(c.clause, 80), reason: `引用了場景中沒有的 ${missing.join('、')}` });
      problems.push(`子句「${label}」引用了場景中沒有的 ${missing.join('、')}，列為無法檢查`); continue;
    }
    if (ck.type === 'placed_in' && !trays.has(ck.container)) {
      if (kindOf(ck.container) === 'box') { ck.type = 'placed_on'; ck.support = ck.container; delete ck.container; problems.push(`子句「${label}」的 ${ck.support} 是方塊，改為「放在上面」（placed_on）`); }
      else { unverifiable.push({ text: S(c.clause, 80), reason: `${ck.container} 不是托盤／容器，沙盒無法判定「放進去」` }); problems.push(`子句「${label}」的容器 ${ck.container} 不是托盤／容器，列為無法檢查`); continue; }
    }
    if (ck.type === 'placed_on' && !['box', 'tray'].includes(kindOf(ck.support))) { unverifiable.push({ text: S(c.clause, 80), reason: `${ck.support || '(未指定)'} 不是方塊或托盤，沙盒無法判定「放在上面」` }); problems.push(`子句「${label}」的 ${ck.support} 不是方塊或托盤，列為無法檢查`); continue; }
    if (ck.type === 'placed_in' && !scene) { problems.push('內建場景沒有托盤，改用放置區'); ck.type = 'target_placed'; delete ck.container; }
    if (['placed_in', 'placed_on', 'target_placed'].includes(ck.type) && trays.has(ck.target)) { problems.push(`子句「${label}」要搬的是托盤，已略過`); continue; }
    if (['placed_in', 'placed_on', 'target_placed'].includes(ck.type) && !ck.target) { problems.push(`子句「${label}」缺少要搬的物件，已略過`); continue; }
    n++;
    if (c.id) idMap[String(c.id)] = `G${n}`;
    out.goal_clauses.push({ id: `G${n}`, clause: S(c.clause, 80), intent: ck.type, maps_to: autoMapsTo(ck), check: ck });
  }
  // 改寫：模型自己寫明的
  for (const x of Array.isArray(u && u.reinterpreted) ? u.reinterpreted : []) if (x && String(x.original || '').trim()) out.reinterpreted.push({ original: S(x.original, 80), changed_to: S(x.changed_to, 80), reason: S(x.reason, 160) });
  // 每一項要求的交代
  const reqs = Array.isArray(u && u.requirements) ? u.requirements : [];
  for (const r of reqs) {
    if (!r || !String(r.text || '').trim()) continue;
    const item = { text: S(r.text, 80), handled_by: ['clause', 'unverifiable', 'not_found'].includes(r.handled_by) ? r.handled_by : 'unverifiable' };
    if (item.handled_by === 'clause') {
      const cids = (Array.isArray(r.clause_ids) ? r.clause_ids : []).map((x) => idMap[String(x)]).filter(Boolean);
      if (!cids.length) { item.handled_by = 'unverifiable'; item.reason = '對應的子目標已被程式略過'; if (!unverifiable.some((v) => v.text === item.text)) unverifiable.push({ text: item.text, reason: item.reason }); }
      else item.clause_ids = cids;
      // 「場景中找不到」的東西卻被做成子目標 → 視為改寫，需要使用者確認
      const nfHit = notFound.find((w) => w && item.text.includes(w));
      if (item.clause_ids && nfHit && !out.reinterpreted.some((x) => x.original === item.text)) out.reinterpreted.push({ original: item.text, changed_to: item.clause_ids.map((id) => out.goal_clauses.find((g) => g.id === id).clause).join('；'), reason: `場景中找不到「${nfHit}」，子目標改用其他物件代替` });
    } else {
      item.reason = S(r.reason || (item.handled_by === 'not_found' ? '場景中找不到' : '沙盒無法檢查'), 160);
      if (item.handled_by === 'unverifiable' && !unverifiable.some((v) => v.text === item.text)) unverifiable.push({ text: item.text, reason: item.reason });
    }
    out.requirements.push(item);
  }
  // 模型漏交代的段落（以使用者原文的逗號、句號切段比對）
  if (goal) {
    const texts = [...out.requirements.map((r) => r.text), ...out.goal_clauses.map((c) => c.clause), ...unverifiable.map((v) => v.text), ...notFound];
    for (const seg of goalSegments(goal)) if (!covers(seg, texts)) { unverifiable.push({ text: S(seg, 80), reason: '模型沒有交代這項要求，程式列為無法檢查' }); problems.push(`模型漏了「${S(seg, 30)}」，已列為無法檢查`); }
  }
  out.not_found = [...new Set(notFound)];
  // 找不到的東西也計入「無法檢查」（沙盒對照時列在分母）
  for (const w of out.not_found) if (!unverifiable.some((v) => v.text.includes(w))) unverifiable.push({ text: w, reason: '場景中找不到' });
  out.unverifiable = unverifiable.slice(0, 12);
  if (!out.goal_clauses.length) problems.push('沒有任何可檢查的子目標');
  return { understanding: out, problems, notFound: out.not_found, needsAccept: out.reinterpreted.length > 0 };
}

export async function runStep2(opts) {
  const u = await call(opts, { prompt: goalPrompt(opts.goal, opts.scene), schema: GOAL_SCHEMA });
  return checkUnderstanding(u, opts.scene, opts.goal);
}

// ---------------------------------------------------------------- Step 3
function forbiddenTargets(understanding) {
  const s = new Set();
  for (const c of (understanding && understanding.goal_clauses) || []) if (c.check && ['not_touched', 'not_moved'].includes(c.check.type) && c.check.object) s.add(c.check.object);
  return s;
}
function placeGoals(understanding) {
  return ((understanding && understanding.goal_clauses) || []).filter((c) => c.check && ['placed_in', 'placed_on', 'target_placed'].includes(c.check.type));
}
/** 策略去重：同一物件、同一動作只留第一筆；回傳 { plan, removed } */
export function cleanPlan(plan) {
  const steps = Array.isArray(plan && plan.steps) ? plan.steps : [];
  const seen = new Set(), kept = [], removed = [];
  for (const st of steps.slice().sort((a, b) => (a.order || 0) - (b.order || 0))) {
    if (!st || typeof st !== 'object') continue;
    const k = `${st.action}|${st.object}`;
    if (seen.has(k)) { removed.push(`${st.object}（${st.action}）`); continue; }
    seen.add(k); kept.push(st);
  }
  kept.forEach((st, i) => { st.order = i + 1; });
  return { plan: { ...(plan || {}), steps: kept }, removed };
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
    if (!ids.has(s.object)) errs.push(`move 的物件 ${s.object} 不在場景中（Step 1 重新產生後物件 id 可能已改變，請重新產生 Step 2）`);
    if (forb.has(s.object)) errs.push(`${s.object} 是「不得碰觸／不得移動」的物件，不能出現在 move`);
    if (scene && scene.objects.some((o) => o.id === s.object && o.kind === 'tray')) errs.push(`${s.object} 是托盤，不能搬`);
  }
  for (const c of placeGoals(understanding)) {
    const m = moves.find((s) => s.object === c.check.target);
    if (!m) errs.push(`子目標 ${c.id} 要放置 ${c.check.target}，但策略沒有搬它`);
    else if (c.check.type === 'placed_in' && m.destination !== c.check.container) errs.push(`子目標 ${c.id} 要放進 ${c.check.container}，策略卻放到 ${m.destination}`);
    else if (c.check.type === 'placed_on' && m.destination !== c.check.support) errs.push(`子目標 ${c.id} 要放在 ${c.check.support} 上，策略卻放到 ${m.destination}`);
  }
  for (const c of ((understanding && understanding.goal_clauses) || []).filter((x) => x.check && x.check.type === 'order_before')) {
    const ia = moves.findIndex((s) => s.object === c.check.before), ib = moves.findIndex((s) => s.object === c.check.after);
    if (ia >= 0 && ib >= 0 && ia > ib) errs.push(`子目標 ${c.id} 要求先搬 ${c.check.before} 再搬 ${c.check.after}，策略順序相反`);
  }
  return [...new Set(errs)];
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
    if (!ids.has(l.Target)) errors.push(`任務 #${k}：Target「${l.Target}」不在場景中（Step 1 重新產生後物件 id 可能已改變，請依序重新產生 Step 2–4）`);
    if (forb.has(l.Target)) errors.push(`任務 #${k}：「${l.Target}」是不得碰觸／不得移動的物件，不能當 Target`);
    for (const f of ['offset_xyz', 'rot_euler', 'drop_xyz']) if (!isTriple(l[f])) errors.push(`任務 #${k}：${f} 必須是 3 個數值`);
  });
  for (const c of placeGoals(understanding)) if (!leaves.some((l) => l.Target === c.check.target)) errors.push(`子目標 ${c.id} 要放置 ${c.check.target}，行為樹中沒有這個 Target`);
  const withScene = scene ? { ...bt, _scene: scene } : bt;
  const chk = staticCheck(withScene);
  for (const it of chk.items) if (it.level === 'err' && !errors.some((e) => e.includes(it.text))) errors.push(it.text);
  return { errors: [...new Set(errors)], check: chk };
}

/**
 * 兩輪修正仍失敗時：以策略的搬移清單＋程式算出的抓取點與放置點組成行為樹（由程式依幾何計算，非 AI 產生）。
 * 回傳 { bt（已附 _scene）, problems, errors（checkBT 結果）}；內建場景不支援。
 */
export function buildBTFromHints(scene, plan, understanding) {
  if (!scene) return { bt: null, problems: ['內建場景沒有提供程式計算的建議值，請手動編輯'], errors: [] };
  const { plan: p } = cleanPlan(plan);
  const r = suggestBT(scene, movesFromPlan(p));
  const bt = cleanBT(r.bt, scene);
  bt._source = '由程式依幾何計算，非 AI 產生';
  return { bt, problems: r.problems, errors: checkBT(bt, understanding, scene).errors };
}

/** Step 4 輸出整理：只留行為樹欄位；_scene 一律由程式附上（不採用模型回傳的版本） */
export function cleanBT(bt, scene) {
  const out = { Action: 'Sequence', Nodes: [] };
  const leaves = [];
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (n.Node === 'FindGraspPoint') leaves.push(n); (Array.isArray(n.Nodes) ? n.Nodes : []).forEach(walk); };
  walk(bt);
  for (const l of leaves) out.Nodes.push({ Node: 'Sequence', Nodes: [{ Node: 'FindGraspPoint', Target: String(l.Target ?? ''), offset_xyz: l.offset_xyz, rot_euler: l.rot_euler, drop_xyz: l.drop_xyz }] });
  if (scene) out._scene = scene;
  return out;
}

export { planPrompt, btPrompt, PLAN_SCHEMA, BT_SCHEMA, movesFromPlan };
