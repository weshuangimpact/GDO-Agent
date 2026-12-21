// GDO 試用版 v5.2.2：Gemini 呼叫（自動重試、自動換模型、schema 被拒時改用寬鬆格式、單次操作呼叫上限）、錯誤說明、各步驟輸出的程式檢查（不碰畫面）
// 金鑰只由呼叫端傳入（取自頁面輸入欄），只放在 x-goog-api-key 標頭，只送往 generativelanguage.googleapis.com。

import { normalizeScene, sceneFromDetections, BUILTIN_OBJECTS } from './scene.js';
import { staticCheck, suggestBT, ungraspable } from './bt_check.js';
import { CHECK_TYPES, autoMapsTo, clauseObjects } from './goal_check.js';
import { SCENE_SCHEMA, GOAL_SCHEMA, PLAN_SCHEMA, BT_SCHEMA, scenePrompt, goalPrompt, planPrompt, btPrompt, movesFromPlan } from './prompts.js';

export const MAX_CORRECTIONS = 2;        // Step 3、4 合計最多修正 2 輪
const MAX_RESPONSE_CHARS = 200000;       // 模型回應大小上限
const TIMEOUT_MS = 90000;
export const STEP1_TIMEOUT_MS = 120000;   // Step 1 含影像，預設 120 秒（頁面可調）
export const MAX_CALLS_PER_OP = 8;        // v5.2.1：按一次按鈕（一次操作）最多呼叫 Gemini 的總次數（含重試、換模型、寬鬆格式、修正）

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
  bad: ['請求被 Google 拒絕（HTTP 400）', '這類錯誤重試也不會成功，所以沒有重試、也沒有換模型；請展開下方「Google 回傳的原始訊息」查看原因。'],
  schema: ['Google 拒絕了這一步的回傳格式（HTTP 400，schema 太複雜）', '已自動改用寬鬆格式模式。'],
  format: ['模型回傳的 JSON 不符合這一步要求的格式', '請再試一次，或改選其他模型、手動編輯 JSON。'],
  budget: ['已達本次操作的呼叫上限', '為避免消耗過多額度，已停止。請稍後再按一次，或改選其他模型。'],
};
const mk = (kind, extra, raw) => { const e = new GeminiError(kind, ERR[kind][0] + (extra ? `：${extra}` : ''), ERR[kind][1]); if (raw) e.raw = raw; return e; };
// 400 的原因指向回傳格式（schema）本身 → 可以改用寬鬆格式再試；其他 400（金鑰、請求格式）不重試、不換模型
const SCHEMA_400 = /too many states|schema|constraint|unsupported|response_?json_?schema|response_?schema/i;
/** 單次操作的呼叫計數器（含重試、換模型、寬鬆格式、修正輪） */
export function newBudget(max = MAX_CALLS_PER_OP) { return { max, used: 0 }; }
// 本次工作階段（頁面開著的期間）內，哪些「模型｜步驟」已確定不能用 schema：之後直接用寬鬆格式，不再先撞一次 400
const schemaOff = new Set();
export function resetSchemaMemory() { schemaOff.clear(); }
export function schemaMemory() { return [...schemaOff]; }
/** 寬鬆格式模式：不送 responseJsonSchema，只要求 JSON，並把格式寫進提示詞（輸出由程式完整驗證） */
export function lenientPrompt(prompt, schema) {
  return `${prompt}\n【輸出格式】只輸出一個 JSON 物件，不要加任何說明文字或 \`\`\` 標記。JSON 的結構必須符合下列 JSON Schema（每個 required 欄位都要有；用不到的字串欄位填 ""，用不到的陣列填 []）：\n${JSON.stringify(schema)}`;
}

/**
 * 呼叫 Gemini generateContent，要求以 JSON 結構化輸出（generationConfig.responseMimeType＋responseJsonSchema）。
 * image：{ mimeType, data(base64) } 或 null。回傳解析後的 JSON 物件。
 */
export async function callGemini({ apiKey, model, prompt, image = null, schema = null, signal = null, timeoutMs = TIMEOUT_MS, fetchImpl = fetch, budget = null }) {
  if (!apiKey) throw mk('key', '未輸入 API Key');
  if (budget) { if (budget.used >= budget.max) throw mk('budget', `本次已呼叫 ${budget.used} 次（上限 ${budget.max} 次）`); budget.used++; }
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
    const full = (() => { try { const j = JSON.parse(text); return String((j.error && (j.error.message || j.error.status)) || ''); } catch { return ''; } })() || String(text || '').slice(0, 600);
    const raw = `HTTP ${res.status}：${full.slice(0, 1500)}`;   // Google 回傳的原始訊息（畫面上可展開）
    const msg = full.slice(0, 160);
    if (res.status === 400 && /api[_ ]?key/i.test(full)) throw mk('key', msg, raw);
    if (res.status === 401 || res.status === 403) throw mk('key', `HTTP ${res.status}`, raw);
    if (res.status === 404) throw mk('model', model, raw);
    if (res.status === 429) throw mk('quota', '', raw);
    if (res.status >= 500) throw mk('server', `HTTP ${res.status}`, raw);   // 含 503 忙碌、529 過載
    if (res.status === 400 && schema && SCHEMA_400.test(full)) throw mk('schema', '', raw);
    throw mk('bad', msg, raw);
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
function waitMs(ms, signal, onTick = null) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(mk('cancel'));
    const end = Date.now() + ms;
    const iv = typeof onTick === 'function' ? setInterval(() => onTick(Math.max(0, end - Date.now())), 1000) : 0;
    if (iv) onTick(ms);
    const t = setTimeout(() => { clearInterval(iv); if (signal) signal.removeEventListener('abort', on); resolve(); }, ms);
    const on = () => { clearTimeout(t); clearInterval(iv); reject(mk('cancel')); };
    if (signal) signal.addEventListener('abort', on, { once: true });
  });
}
// v5.2.2：本次工作階段（頁面開著期間）重試用完仍忙碌的模型，記住 10 分鐘；下一步先用其他模型，不再從忙碌的模型開始
export const BUSY_MEMORY_MS = 10 * 60 * 1000;
const busyUntil = new Map();
export function busyModels(now = Date.now()) { return [...busyUntil].filter(([, t]) => t > now).map(([m]) => m); }
/** 清除忙碌紀錄（不帶參數＝全部；使用者手動選了某個模型時清掉那一個） */
export function clearBusy(model) { if (model) busyUntil.delete(model); else busyUntil.clear(); }

/**
 * opts：callGemini 的參數，另加 models（模型清單，依序）、autoSwitch（預設 true）、onStatus(文字)、retryDelays、onModel(實際使用的模型)
 * 回傳 { data, model（實際使用的模型）, switched: [{ from, to, reason }], retries }
 */
export async function callWithRetry(opts) {
  const list = Array.isArray(opts.models) && opts.models.length ? opts.models : [opts.model];
  const start = Math.max(0, list.indexOf(opts.model));
  const order = [opts.model, ...list.slice(start + 1), ...list.slice(0, start)].filter((m, i, a) => m && a.indexOf(m) === i);
  const busy = new Set(busyModels());
  const free = order.filter((m) => !busy.has(m));
  const models = opts.autoSwitch === false ? [opts.model] : free.length ? [...free, ...order.filter((m) => busy.has(m))] : order;
  const delays = Array.isArray(opts.retryDelays) ? opts.retryDelays : RETRY_DELAYS_MS;
  const say = (t) => { if (typeof opts.onStatus === 'function') opts.onStatus(t); };
  const switched = [];
  let retries = 0, last = null, lenientUsed = false, schemaRejected = false;
  const memKey = (m) => `${m}|${opts.step || '?'}`;
  if (models[0] !== opts.model) {
    switched.push({ from: opts.model, to: models[0], reason: '本次工作階段先前忙碌' });
    say(`${opts.model} 先前忙碌（${Math.round(BUSY_MEMORY_MS / 60000)} 分鐘內），先改用 ${models[0]}`);
  }
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      const lenient = !!opts.schema && schemaOff.has(memKey(model));
      try {
        const data = await callGemini({ ...opts, model, ...(lenient ? { schema: null, prompt: lenientPrompt(opts.prompt, opts.schema) } : {}) });
        busyUntil.delete(model);
        return { data, model, switched, retries, lenient: lenient || lenientUsed, schemaRejected };
      } catch (e) {
        if (e instanceof GeminiError && e.kind === 'budget' && last) {   // 到上限：一併說明最後一次失敗的原因
          e.message += `。最後一次錯誤：${last.message}（試過的模型：${models.slice(0, mi + 1).join('、')}）`;
          e.hint = [last.hint, e.hint].filter(Boolean).join(' '); if (last.raw) e.raw = last.raw; e.lastKind = last.kind;
          throw e;
        }
        last = e;
        if (!(e instanceof GeminiError) || e.kind === 'cancel') throw e;
        if (e.kind === 'schema' && !lenient) {              // schema 被拒：同一次操作內改用寬鬆格式，同一個模型立刻再試（不算重試、不換模型）
          schemaOff.add(memKey(model)); lenientUsed = true; schemaRejected = true;
          say('Google 拒絕了這一步的回傳格式（schema），已改用寬鬆格式模式');
          if (typeof opts.onLenient === 'function') opts.onLenient(model, e);
          attempt--; continue;
        }
        if (e.kind === 'model') break;                       // 這個模型不能用 → 直接換下一個
        if (!RETRYABLE.has(e.kind)) throw e;
        if (attempt === delays.length) break;
        retries++;
        const wait = delays[attempt] + Math.round(Math.random() * Math.min(500, delays[attempt] * 0.25));
        // v5.2.2：等待重試時顯示倒數
        await waitMs(wait, opts.signal, (left) => say(`服務忙碌（${e.message}），${Math.ceil(left / 1000)} 秒後第 ${attempt + 1} 次重試…`));
      }
    }
    if (last && RETRYABLE.has(last.kind)) busyUntil.set(model, Date.now() + BUSY_MEMORY_MS);   // 重試用完仍忙碌 → 記住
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

// ---------------------------------------------------------------- 程式端格式驗證（schema 只留結構與必要 enum，其餘在這裡檢查）
// 選用欄位：缺少或為 null 時由程式補預設值，不算格式錯誤
const OPTIONAL_KEYS = new Set(['color', 'size_cm', 'target_label', 'destination_label', 'task_summary', 'failure_modes', 'not_found', 'requirements', 'reinterpreted', 'unverifiable',
  'clause_ids', 'reason', 'id', 'place', 'target', 'object', 'before', 'after', 'seconds', 'destination', 'strategy_summary', 'changed_to']);
/** 依 JSON Schema 子集（type、properties、required、enum、items）檢查；回傳錯誤清單（最多 12 條） */
export function validateShape(schema, v, path = '$', out = []) {
  if (out.length >= 12 || !schema) return out;
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const ok = (t) => t === 'null' ? v === null : t === 'array' ? Array.isArray(v) : t === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v)
    : t === 'integer' || t === 'number' ? typeof v === 'number' && Number.isFinite(v) : typeof v === t;
  if (types.length && !types.some(ok)) { out.push(`${path} 應為 ${types.join('/')}（收到 ${v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v}）`); return out; }
  if (schema.enum && !schema.enum.includes(v)) out.push(`${path} 的值「${String(v).slice(0, 30)}」不在允許的選項中（${schema.enum.join('、')}）`);
  if (Array.isArray(v) && schema.items) v.forEach((x, i) => validateShape(schema.items, x, `${path}[${i}]`, out));
  if (v && typeof v === 'object' && !Array.isArray(v) && schema.properties) {
    for (const k of schema.required || []) if ((v[k] === undefined || v[k] === null) && !OPTIONAL_KEYS.has(k)) out.push(`${path}.${k} 缺少`);
    for (const [k, sub] of Object.entries(schema.properties)) if (v[k] !== undefined && v[k] !== null) validateShape(sub, v[k], `${path}.${k}`, out);
  }
  return out;
}
/** 舊格式相容：Step 2 子句的 check 物件 → 扁平欄位；Step 4 巢狀 Nodes → tasks（展示檔、手動貼上的舊 JSON 仍可用） */
export function toModelShape(step, d) {
  if (!d || typeof d !== 'object') return d;
  if (step === 2 && Array.isArray(d.goal_clauses)) {
    d = { ...d, goal_clauses: d.goal_clauses.map((c) => (c && typeof c === 'object' && c.check && typeof c.check === 'object' && c.type === undefined)
      ? { id: c.id, clause: c.clause, type: c.check.type, target: c.check.target, place: c.check.container || c.check.support, object: c.check.object, before: c.check.before, after: c.check.after, seconds: c.check.seconds }
      : c) };
  }
  if (step === 4 && !Array.isArray(d.tasks) && Array.isArray(d.Nodes)) d = { tasks: btTasks(d) };
  return d;
}
/** 各步驟另外的檢查（數量上限、數值範圍等原本寫在 schema 裡的限制） */
function extraShapeErrors(step, d) {
  const e = [];
  if (step === 1) {
    if (!Array.isArray(d.objects) || !d.objects.length) e.push('$.objects 沒有任何物件');
    (d.objects || []).forEach((o, i) => { if (o && !(Array.isArray(o.box_2d) && o.box_2d.length === 4)) e.push(`$.objects[${i}].box_2d 必須是 4 個數值`); });
  }
  if (step === 4 && Array.isArray(d.tasks) && !d.tasks.length) e.push('$.tasks 沒有任何任務');
  return e;
}
export function shapeErrors(step, schema, d) { const s = toModelShape(step, d); const e = validateShape(schema, s); return e.length ? e : extraShapeErrors(step, s); }

/**
 * 一次 AI 呼叫＋格式驗證。extra：{ prompt, schema, step, image, fixFormat }
 * fixFormat（預設 true）：格式不合時自動多呼叫一次修正（Step 1、2 用；Step 3、4 交給既有的修正迴圈）。
 * 回傳 { data（已轉成模型格式）, formatErrors, lenient, model }
 */
export async function callStep(opts, extra) {
  const o = { ...opts, ...extra };
  let r = await callWithRetry(o);
  let lenient = r.lenient;
  let errs = o.schema ? shapeErrors(o.step, o.schema, r.data) : [];
  if (errs.length && o.fixFormat !== false) {
    if (typeof o.onStatus === 'function') o.onStatus('回傳格式不符，呼叫 Gemini 修正格式…');
    r = await callWithRetry({ ...o, prompt: `${o.prompt}\n上一次的輸出不符合要求的格式，問題如下，請重新輸出完整、正確的 JSON：\n${errs.map((x) => '- ' + x).join('\n')}` });
    lenient = lenient || r.lenient;
    errs = shapeErrors(o.step, o.schema, r.data);
    if (errs.length) { if (typeof opts.onUsed === 'function') opts.onUsed({ ...r, lenient }); throw mk('format', errs.slice(0, 3).join('；')); }
  }
  if (typeof opts.onUsed === 'function') opts.onUsed({ ...r, lenient });
  return { data: toModelShape(o.step, r.data), formatErrors: errs, lenient, model: r.model };
}
const call = async (opts, extra) => (await callStep(opts, extra)).data;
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
  const det = await call({ timeoutMs: STEP1_TIMEOUT_MS, ...opts }, { prompt: scenePrompt(opts.goal), image: opts.image, schema: SCENE_SCHEMA, step: 1 });
  return sceneJsonFromDetections(det);
}
/** Step 1 辨識結果 → 編輯器 JSON：場景＋目標物件＋調整紀錄＋夾爪無法夾取的物件 */
export function sceneJsonFromDetections(det) {
  det = { ...(det || {}), objects: (Array.isArray(det && det.objects) ? det.objects : []).slice(0, 16) };   // 數量上限由程式處理（schema 不放 maxItems）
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
  const cand = [];
  const c2num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  for (let c of (Array.isArray(u && u.goal_clauses) ? u.goal_clauses : []).slice(0, 10)) {
    c = clauseFromFlat(c);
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
    // v5.2.2：自訂場景中「搬到某物件」寫成 target_placed（只看放置座標誤差）→ 依目的地種類改成放進容器／放在上面，判定改看最終位置
    if (ck.type === 'target_placed' && scene && (ck.container || ck.support)) {
      const dest = ck.container || ck.support; delete ck.container; delete ck.support;
      if (trays.has(dest)) { ck.type = 'placed_in'; ck.container = dest; problems.push(`子句「${label}」要放到托盤 ${dest}，改為「放進容器」（placed_in），以最終位置判定`); }
      else if (kindOf(dest) === 'box') { ck.type = 'placed_on'; ck.support = dest; problems.push(`子句「${label}」要放到方塊 ${dest}，改為「放在上面」（placed_on），以最終位置判定`); }
      else { unverifiable.push({ text: S(c.clause, 80), reason: `${dest} 不是托盤或方塊，沙盒無法判定是否放到它那裡` }); problems.push(`子句「${label}」的目的地 ${dest} 不是托盤或方塊，列為無法檢查`); continue; }
    }
    if (ck.type === 'placed_in' && !trays.has(ck.container)) {
      if (kindOf(ck.container) === 'box') { ck.type = 'placed_on'; ck.support = ck.container; delete ck.container; problems.push(`子句「${label}」的 ${ck.support} 是方塊，改為「放在上面」（placed_on）`); }
      else { unverifiable.push({ text: S(c.clause, 80), reason: `${ck.container} 不是托盤／容器，沙盒無法判定「放進去」` }); problems.push(`子句「${label}」的容器 ${ck.container} 不是托盤／容器，列為無法檢查`); continue; }
    }
    if (ck.type === 'placed_on' && !['box', 'tray'].includes(kindOf(ck.support))) { unverifiable.push({ text: S(c.clause, 80), reason: `${ck.support || '(未指定)'} 不是方塊或托盤，沙盒無法判定「放在上面」` }); problems.push(`子句「${label}」的 ${ck.support} 不是方塊或托盤，列為無法檢查`); continue; }
    if (ck.type === 'placed_in' && !scene) { problems.push('內建場景沒有托盤，改用放置區'); ck.type = 'target_placed'; delete ck.container; }
    if (['placed_in', 'placed_on', 'target_placed'].includes(ck.type) && trays.has(ck.target)) { problems.push(`子句「${label}」要搬的是托盤，已略過`); continue; }
    if (['placed_in', 'placed_on', 'target_placed'].includes(ck.type) && !ck.target) { problems.push(`子句「${label}」缺少要搬的物件，已略過`); continue; }
    cand.push({ mid: c.id, clause: S(c.clause, 80), ck });
  }
  // v5.2.2：合併重複或把同一要求拆成多條的子目標（完全相同；同一物件已有放進／放在上面時的 target_placed；
  // 同一物件同時有「不得碰觸」與「不得移動」→ 合成一條，兩項都檢查）
  const keyOf = (ck) => JSON.stringify([ck.type, ck.target, ck.container, ck.support, ck.object, ck.before, ck.after, ck.seconds]);
  const kept = [], alias = new Map(), merged = [];
  const placedTargets = new Set(cand.filter((x) => ['placed_in', 'placed_on'].includes(x.ck.type)).map((x) => x.ck.target));
  const touchObjs = new Set(cand.filter((x) => x.ck.type === 'not_touched').map((x) => x.ck.object));
  const into = (x, k) => { alias.set(x, k); if (x.clause && !k.clause.includes(x.clause)) k.clause = S(`${k.clause}；${x.clause}`, 80); merged.push(x.clause || x.ck.type); };
  for (const x of cand) {
    const ck = x.ck;
    let k = kept.find((y) => keyOf(y.ck) === keyOf(ck));
    if (!k && ck.type === 'target_placed' && placedTargets.has(ck.target)) k = kept.find((y) => ['placed_in', 'placed_on'].includes(y.ck.type) && y.ck.target === ck.target) || null;
    if (k) { into(x, k); continue; }
    if (ck.type === 'target_placed' && placedTargets.has(ck.target)) { alias.set(x, null); continue; }   // 對應的放進／放在上面在後面，等一下再接
    if (ck.type === 'not_moved' && touchObjs.has(ck.object)) { alias.set(x, null); continue; }
    kept.push(x);
  }
  for (const x of cand) {
    if (alias.get(x) !== null) continue;
    const ck = x.ck;
    const k = ck.type === 'not_moved' ? kept.find((y) => y.ck.type === 'not_touched' && y.ck.object === ck.object) : kept.find((y) => ['placed_in', 'placed_on'].includes(y.ck.type) && y.ck.target === ck.target);
    if (!k) { kept.push(x); alias.delete(x); continue; }
    if (ck.type === 'not_moved') { k.ck.also_not_moved = true; if (c2num(ck.tolerance_m)) k.ck.tolerance_m = c2num(ck.tolerance_m); }
    into(x, k);
  }
  if (merged.length) problems.push(`已合併 ${merged.length} 條重複或拆開的子目標：${merged.map((t) => `「${S(t, 24)}」`).join('、')}`);
  for (const x of kept) {
    n++;
    out.goal_clauses.push({ id: `G${n}`, clause: x.clause, intent: x.ck.type, maps_to: autoMapsTo(x.ck), check: x.ck });
    x.gid = `G${n}`;
  }
  for (const x of cand) { const k = alias.has(x) ? alias.get(x) : x; if (x.mid && k && k.gid && !idMap[String(x.mid)]) idMap[String(x.mid)] = k.gid; }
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
      else item.clause_ids = [...new Set(cids)];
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

/** v5.2.1 模型格式（扁平：type、target、place、object、before、after、seconds）→ 內部格式（check 物件） */
function clauseFromFlat(c) {
  if (!c || typeof c !== 'object' || (c.check && typeof c.check === 'object') || typeof c.type !== 'string') return c;
  const ck = { type: c.type };
  const str = (x) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
  if (str(c.target)) ck.target = str(c.target);
  if (str(c.object)) ck.object = str(c.object);
  if (str(c.before)) ck.before = str(c.before);
  if (str(c.after)) ck.after = str(c.after);
  if (str(c.place)) { if (c.type === 'placed_on') ck.support = str(c.place); else ck.container = str(c.place); }
  if (c.seconds !== undefined && c.seconds !== null && c.seconds !== '') ck.seconds = c.seconds;
  return { id: c.id, clause: c.clause, check: ck };
}

export async function runStep2(opts) {
  const u = await call(opts, { prompt: goalPrompt(opts.goal, opts.scene), schema: GOAL_SCHEMA, step: 2 });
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
  for (const st of steps.slice(0, 10).sort((a, b) => (Number(a && a.order) || 0) - (Number(b && b.order) || 0))) {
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
  const chk = staticCheck(withScene, { clauses: (understanding && understanding.goal_clauses) || [] });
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
  if (bt && Array.isArray(bt.tasks)) bt.tasks.forEach((t) => { if (t && typeof t === 'object') leaves.push(t); });   // v5.2.1 模型格式：扁平的 tasks 清單
  else walk(bt);
  for (const l of leaves.slice(0, 10)) out.Nodes.push({ Node: 'Sequence', Nodes: [{ Node: 'FindGraspPoint', Target: String(l.Target ?? ''), offset_xyz: l.offset_xyz, rot_euler: l.rot_euler, drop_xyz: l.drop_xyz }] });
  if (scene) out._scene = scene;
  return out;
}

/** 行為樹 → 扁平任務清單（修正提示詞用；與 Step 4 的模型格式相同） */
export function btTasks(bt) {
  const l = [];
  const w = (n) => { if (!n || typeof n !== 'object') return; if (n.Node === 'FindGraspPoint') l.push({ Target: n.Target, offset_xyz: n.offset_xyz, rot_euler: n.rot_euler, drop_xyz: n.drop_xyz }); (Array.isArray(n.Nodes) ? n.Nodes : []).forEach(w); };
  if (bt && Array.isArray(bt.tasks)) return bt.tasks.slice();
  w(bt); return l;
}

export { planPrompt, btPrompt, PLAN_SCHEMA, BT_SCHEMA, SCENE_SCHEMA, GOAL_SCHEMA, movesFromPlan };
