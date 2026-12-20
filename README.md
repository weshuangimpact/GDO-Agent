# GDO 試用版（Trial）v5.0

**WesmartAI™ · 可信智慧整合有限公司**

> 2026 數位發展部數位產業署 AI 新銳選拔 通過決審作品

[繁體中文](#繁體中文) · [English](#english)

---

## 繁體中文

### 這是什麼
GDO 用口語目標產生取放任務的行為樹（Behavior Tree，BT），先做模擬前預檢，再在瀏覽器的 3D 物理沙盒預覽這棵行為樹能不能執行。整個程式是一個靜態網頁，在你的瀏覽器裡執行。

### 試用範圍
這是**試用版**，只包含以下流程：

口語目標 → 產生行為樹（BT）→ 模擬前預檢 → 3D 物理沙盒預覽

試用版**不含與實體機器人或外部模擬器的連接**。沙盒的結果只供評估參考，不代表實際機器的行為。

![主程式：Step 1–5 管線、BT 結構樹、模擬前預檢與 3D 沙盒驗證結果](docs/01_main.png)

### 怎麼試
**線上試用**：<https://weshuangimpact.github.io/GDO-Agent/>（網址以實際 repo 名稱為準）

**在本機執行**：下載或 clone 本儲存庫後，在資料夾內用任一靜態網頁伺服器開啟，例如：

```bash
python -m http.server 8000
# 然後用瀏覽器開啟 http://localhost:8000/
```

請不要直接雙擊 `index.html`（`file://`）：瀏覽器會擋下 ES 模組與展示檔的讀取。建議使用最新版的 Chrome、Edge 或 Firefox（需要 WebGL）。

### Gemini API 金鑰
- 需要自備 Google AI Studio 的 Gemini API 金鑰，貼到主程式「Gemini API Key」欄位。
- 金鑰**只存在這個分頁的記憶體**（輸入欄位）裡：不寫入 `localStorage`、cookie 或任何檔案，重新整理或關閉分頁就會清除。
- 呼叫時金鑰放在 HTTP 標頭 `x-goog-api-key`，**只送往 Google 的 `generativelanguage.googleapis.com`**，不會出現在網址上，也不會傳給 WesmartAI 或其他第三方。頁面的 Content-Security-Policy 只允許連線到本站與這個網域。
- 目前試用版只有 **Step 1（VLM 環境建模）** 會實際呼叫 Gemini，而且要同時有金鑰和上傳的 RGB 影像；沒有金鑰或影像時，Step 1 會填入範例輸出。Step 2–4 的「呼叫 AI 生成」在試用版中填入範例輸出，你也可以直接貼上或修改 JSON。
- 模型下拉選單提供 `gemini-3.8-flash`、`gemini-3.6-flash`、`gemini-3.5-flash-lite`（依 Google 官方模型清單，2026-12-20 查核）。
- 瀏覽器的 `localStorage` 只用來在主程式與沙盒分頁之間傳遞行為樹（`gdo_candidate_bt`）和沙盒結果摘要（`gdo_sandbox_result`），不含金鑰。

### 操作步驟
1. **系統配置**（左側）：輸入金鑰、選模型，可上傳場景影像（RGB），填寫語意目標（Goal）。JSON 欄位會即時檢查，格式錯誤時標出行列位置。試用版中「深度圖」「物理邊界限制」「自訂預檢規則」「原始行為樹」欄位只做格式檢查，不影響預檢結果；模擬前預檢使用 `bt_check.js` 內建的規則。
2. **Step 1 VLM 環境建模** → **Step 2 語意與失效分析** → **Step 3 探索策略矩陣** → **Step 4 候選策略（Candidate BT）**：每一步可以呼叫 AI、貼上或修改 JSON，確認後進入下一步。
3. **語意目標拆解與追溯**：Step 2 的 JSON 可以包含 `goal_clauses`，Step 2 下方會列出拆解後的子目標；Step 4 下方的「語意目標追溯」把每個子目標對應到 BT 節點，點一下子目標會在 BT 結構樹中標示對應節點。
4. **BT 結構樹與靜態預檢**：Step 4 會即時顯示 BT 結構樹，並逐個任務檢查 Target 是否存在、抓取點是否在物件上、夾爪下降時會不會碰到料箱牆或其他物件、放置點是否合理。
5. **Step 5 模擬前預檢**：有任何錯誤 →「預檢未通過」，逐條列出原因；只有警告 →「預檢通過」，以黃字列出警告。
6. **3D 沙盒**：在 Step 4 按「👁️ 開啟動態沙盒預覽」，或預檢通過後按「🚀 預檢通過，開啟 3D 沙盒驗證」，會在新分頁開啟沙盒。執行排程後，結果（PASS／FAIL、成功任務、碰撞、模擬週期、語意目標達成）會回傳到主程式第 3 區「3D 沙盒驗證結果」。預檢未通過的 BT 也可以開沙盒，觀察它為什麼會失敗。
7. **執行回放**：沙盒執行結束後，上方會出現回放列，可以拖曳時間軸、播放，或跳到上一個／下一個失敗事件（碰撞或抓取失敗前 0.4 秒）。事件紀錄的每一行也可以點擊跳轉。
8. **驗證報告**：沙盒「驗證報告」分頁列出每個任務的結果、靜態預檢與目標達成對照，可匯出 JSON。
9. **展示檔**：側欄「📂 載入展示檔」有 4 個案例，載入後會自動預檢並開啟沙盒：

| 案例 | 模擬前預檢 | 3D 沙盒 |
|---|---|---|
| ① 標準三件夾取 `demo/bt_pass.json` | 預檢通過 | PASS |
| ② 抓取點偏離 `demo/bt_grasp_miss.json` | 預檢未通過 | FAIL（抓取失敗） |
| ③ 抓取點貼牆 `demo/bt_collision.json` | 預檢未通過 | FAIL（碰撞） |
| ④ 依序推演—先移開障礙再夾取 `demo/bt_sequence.json` | 預檢通過 | PASS |

![3D 沙盒執行中](docs/02_sandbox_running.png)

### 沙盒快捷鍵（輸入框取得焦點時不觸發）
| 按鍵 | 功能 |
|---|---|
| `Space` | 執行／暫停 |
| `N` | 單步（跑完目前任務後暫停） |
| `R` | 重置場景 |
| `1` `2` `3` `4` | 等角／俯視／正視／側視 |
| `L` | 物件標籤開關 |
| `T` | TCP 軌跡開關 |
| `[` `]` | 回放：跳到上一個／下一個失敗事件（執行結束後） |

![沙盒驗證報告](docs/03_sandbox_report.png)

### 授權
本軟體為**專有軟體**，不是開源軟體。著作權人為可信智慧整合有限公司（WesmartAI Co., Ltd.）。僅授權為內部試用與評估目的檢視及執行；不得商業使用、不得用於生產環境或實際控制機器設備、不得重製散布或公開提供修改版；不授予任何專利權或商標權。完整條款請見 [LICENSE.md](LICENSE.md)。第三方元件（three.js、cannon-es）依其各自授權提供，見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

### 聯絡與問題回報
- 公司：可信智慧整合有限公司（WesmartAI Co., Ltd.）
- 商業授權與合作：weshuang@wesmartai.net
- 問題回報：請使用本儲存庫的 GitHub Issues。

---

## English

### What it is
GDO turns a natural-language goal into a behavior tree (BT) for a pick-and-place task, runs a pre-simulation check on it, and then previews in a browser-based 3D physics sandbox whether the tree can be executed. The whole program is a static web page that runs in your browser.

### Trial scope
This is a **trial version**. It contains only this flow:

natural-language goal → behavior tree (BT) generation → pre-simulation check → 3D physics sandbox preview

The trial **does not include any connection to real robots or external simulators**. Sandbox results are for evaluation only and do not represent the behavior of a real machine.

### How to try it
**Online**: <https://weshuangimpact.github.io/GDO-Agent/> (the actual URL depends on the final repository name)

**Locally**: download or clone this repository and serve the folder with any static web server, for example:

```bash
python -m http.server 8000
# then open http://localhost:8000/ in your browser
```

Do not open `index.html` directly from disk (`file://`): browsers block the ES modules and demo files. A current version of Chrome, Edge or Firefox with WebGL is recommended.

### Gemini API key
- You need your own Gemini API key from Google AI Studio. Paste it into the "Gemini API Key" field.
- The key **stays only in the memory of this tab** (the input field). It is not written to `localStorage`, cookies or any file, and it is cleared when you reload or close the tab.
- The key is sent in the `x-goog-api-key` HTTP header **only to Google's `generativelanguage.googleapis.com`**. It never appears in a URL and is not sent to WesmartAI or any other third party. The page's Content-Security-Policy only allows connections to its own origin and that domain.
- In this trial, only **Step 1 (VLM scene modeling)** actually calls Gemini, and only when a key and an uploaded RGB image are both present; otherwise Step 1 fills in sample output. In Steps 2–4, "呼叫 AI 生成" (generate with AI) fills in sample output in the trial; you can also paste or edit the JSON yourself.
- The model list offers `gemini-3.8-flash`, `gemini-3.6-flash` and `gemini-3.5-flash-lite` (checked against Google's official model list on 2026-12-20).
- The browser's `localStorage` is used only to pass the behavior tree (`gdo_candidate_bt`) and the sandbox result summary (`gdo_sandbox_result`) between the main page and the sandbox tab. It never holds the key.

### Steps
1. **Configuration** (left panel): enter the key, choose a model, optionally upload a scene image (RGB), and fill in the semantic goal. JSON fields are validated as you type, with the line and column of any error. In the trial, the depth image, physical constraints, custom check rules and original BT fields are only format-checked and do not affect the check; the pre-simulation check uses the built-in rules in `bt_check.js`.
2. **Step 1 VLM scene modeling** → **Step 2 semantic and failure analysis** → **Step 3 exploration strategy** → **Step 4 candidate BT**: in each step you can call the AI, paste or edit JSON, and confirm to move on.
3. **Goal decomposition and tracing**: the Step 2 JSON may contain `goal_clauses`. Step 2 lists the decomposed sub-goals; "語意目標追溯" (goal tracing) under Step 4 maps each sub-goal to BT nodes, and clicking a sub-goal highlights its nodes in the BT tree.
4. **BT tree and static check**: Step 4 shows the BT tree and checks each task: whether the Target exists, whether the grasp point is on the object, whether the gripper hits the bin walls or other objects on its way down, and whether the drop point is reasonable.
5. **Step 5 pre-simulation check**: any error → "預檢未通過" (check failed), with each reason listed; warnings only → "預檢通過" (check passed), with the warnings listed in yellow.
6. **3D sandbox**: press "👁️ 開啟動態沙盒預覽" in Step 4, or "🚀 預檢通過，開啟 3D 沙盒驗證" after a passed check, to open the sandbox in a new tab. After a run, the result (PASS/FAIL, successful tasks, collisions, cycle time, goals met) is sent back to section 3 of the main page. A BT that failed the check can still be opened in the sandbox to see why it fails.
7. **Replay**: after a run, a replay bar appears at the top. You can drag the timeline, play it back, or jump to the previous/next failure (0.4 s before a collision or grasp miss). Each line of the event log is also clickable.
8. **Report**: the sandbox "驗證報告" (report) tab lists the result of each task, the static check and the goal results, and can export them as JSON.
9. **Demo cases**: "📂 載入展示檔" in the sidebar offers 4 cases. Loading one runs the check and opens the sandbox automatically:

| Case | Pre-simulation check | 3D sandbox |
|---|---|---|
| ① Standard three-part pick `demo/bt_pass.json` | passed | PASS |
| ② Grasp point off the object `demo/bt_grasp_miss.json` | failed | FAIL (grasp miss) |
| ③ Grasp next to the wall `demo/bt_collision.json` | failed | FAIL (collision) |
| ④ Sequential: clear the obstacle first `demo/bt_sequence.json` | passed | PASS |

### Sandbox shortcuts (inactive while a text field has focus)
| Key | Action |
|---|---|
| `Space` | Run / pause |
| `N` | Single step (pause after the current task) |
| `R` | Reset scene |
| `1` `2` `3` `4` | Isometric / top / front / side view |
| `L` | Toggle object labels |
| `T` | Toggle TCP trail |
| `[` `]` | Replay: jump to previous / next failure (after a run) |

The user interface is in Traditional Chinese.

### License
This is **proprietary software**, not open-source software. Copyright is held by WesmartAI Co., Ltd. (可信智慧整合有限公司). You may view and run it only for internal trial and evaluation. Commercial use, production use, controlling real machines or equipment, redistribution and publishing modified versions are not permitted, and no patent or trademark rights are granted. See [LICENSE.md](LICENSE.md) for the full terms. Third-party components (three.js, cannon-es) are provided under their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Contact and issues
- Company: WesmartAI Co., Ltd. (可信智慧整合有限公司)
- Commercial licensing and partnerships: weshuang@wesmartai.net
- Bug reports: please use GitHub Issues on this repository.
