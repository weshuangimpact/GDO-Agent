# GDO 試用版（Trial）v5.0.1

**WesmartAI™ · 可信智慧整合有限公司**

> 2026 數位發展部數位產業署 AI 新銳選拔 通過決審作品

[繁體中文](#繁體中文) · [English](#english)

---

## 繁體中文

### 這是什麼
GDO 用 AI 輔助產生機器人取放任務的行為樹（Behavior Tree，BT）。你用一句話描述目標，系統協助拆解目標、產生行為樹，先做模擬前預檢，再在瀏覽器的 3D 物理沙盒裡預覽能不能執行。目前版本 Step 1 可用自己的金鑰做影像辨識，Step 2–4 為內建範例。整個程式是一個靜態網頁，在你的瀏覽器裡執行。

### 可以往哪裡延伸
- **Human-to-Sim**：人用口語訂出目標，不必手寫行為樹就能進入模擬。（本試用版展示的範圍）
- **Sim-to-Real**：通過預覽的行為樹，再送進高擬真模擬器複驗，最後對接實體機器人。（不在試用版範圍）

### 試用範圍
這是**試用版**，只包含以下流程：

口語目標 → 產生行為樹（BT）→ 模擬前預檢 → 3D 物理沙盒預覽

**目前哪些步驟真的呼叫 AI**：只有 **Step 1（VLM 環境建模）** 會在你提供自己的 Gemini API Key 與一張 RGB 影像時，實際呼叫 Gemini 辨識影像。**Step 2–4 是內建的範例輸出**（齒輪／軸的取放場景），不會依你的影像或目標產生；畫面上會標示「預製範例・未呼叫 AI」，你可以直接編輯這些 JSON。模擬前預檢與 3D 沙盒會實際執行你在 Step 4 的行為樹；用內建範例行為樹得到的 PASS 只代表範例任務成功，不代表完成了你輸入的目標。

**試用版的邊界**：僅供評估；**不連接實體機器人或外部模擬器**；沙盒為簡化物理，結果不代表實機表現。

![主程式：Step 1–5 管線、BT 結構樹、模擬前預檢與 3D 沙盒驗證結果](docs/01_main.png)

### 怎麼試
**線上試用**：<https://wesmartai.net/GDO-Agent/>

**在本機執行**：下載或 clone 本儲存庫後，在資料夾內用任一靜態網頁伺服器開啟，例如：

```bash
python -m http.server 8000
# 然後用瀏覽器開啟 http://localhost:8000/
```

請不要直接雙擊 `index.html`（`file://`）：瀏覽器會擋下 ES 模組與展示檔的讀取。建議使用最新版的 Chrome、Edge 或 Firefox（需要 WebGL）。

### Gemini API 金鑰
- 需要自備 Google AI Studio 的 Gemini API 金鑰（取得頁面：<https://aistudio.google.com/apikey>，主程式金鑰欄位旁也有「取得 API Key」連結），貼到主程式「Gemini API Key」欄位。
- 金鑰**只存在這個分頁的記憶體**（輸入欄位）裡：不寫入 `localStorage`、cookie 或任何檔案，重新整理或關閉分頁就會清除。
- 呼叫時金鑰放在 HTTP 標頭 `x-goog-api-key`，**只送往 Google 的 `generativelanguage.googleapis.com`**，不會出現在網址上，也不會傳給 WesmartAI 或其他第三方。頁面的 Content-Security-Policy 只允許連線到本站與這個網域。
- 只有 Step 1 會實際呼叫 Gemini（見上方「試用範圍」）；沒有金鑰或影像時，Step 1 會載入範例輸出並標示「預製範例・未呼叫 AI」。上傳的影像只在瀏覽器內處理，按 Step 1「呼叫 AI 分析影像」時才連同金鑰送往 Google。
- 模型下拉選單提供 `gemini-3.8-flash`、`gemini-3.6-flash`、`gemini-3.5-flash-lite`（依 Google 官方模型清單，2026-12-20 查核）。
- 主程式與沙盒分頁之間以 `postMessage` 傳遞行為樹與沙盒結果摘要（只接受同一網站、由主程式開啟的分頁），所以嵌在其他網站的頁框裡也能運作；同時寫一份到瀏覽器的 `localStorage`（`gdo_candidate_bt`、`gdo_sandbox_result`）作為備援。兩者都不含金鑰。

### 操作步驟
1. **系統配置**（左側）：輸入金鑰、選模型（選單下方有各模型的說明），可上傳場景影像（RGB：PNG／JPEG／WebP，≤ 10 MB，選檔後顯示縮圖），填寫語意目標（Goal）。JSON 欄位會即時檢查，格式錯誤時以中文說明並標出行列位置。試用版中「深度圖」「物理邊界限制」「自訂預檢規則」「原始行為樹」欄位只做格式檢查，不影響預檢結果；模擬前預檢使用 `bt_check.js` 內建的規則。
2. **Step 1 VLM 環境建模** → **Step 2 語意與失效分析** → **Step 3 探索策略矩陣** → **Step 4 候選策略（Candidate BT）**：Step 1 按「🤖 呼叫 AI 分析影像」；Step 2–4 按「📄 載入範例輸出」，或直接貼上、修改 JSON，確認後進入下一步。每一步標題會標示來源：「預製範例・未呼叫 AI」「AI 實際辨識結果」或「已手動編輯」。Step 4 下方有可展開的「Candidate BT 格式說明」（必填欄位、座標單位與一個可一鍵填入的最小範例）。
3. **語意目標拆解與追溯**：Step 2 的 JSON 可以包含 `goal_clauses`，Step 2 下方會列出拆解後的子目標；Step 4 下方的「語意目標追溯」把每個子目標對應到 BT 節點，點一下子目標會在 BT 結構樹中標示對應節點。
4. **BT 結構樹與靜態預檢**：Step 4 會即時顯示 BT 結構樹，並逐個任務檢查 Target 是否存在、抓取點是否在物件上、夾爪下降時會不會碰到料箱牆或其他物件、放置點是否合理。
5. **Step 5 模擬前預檢**：有任何錯誤 →「預檢未通過」，逐條列出原因；只有警告 →「預檢通過」，以黃字列出警告。
6. **3D 沙盒**：在 Step 4 按「👁️ 開啟動態沙盒預覽」，或預檢通過後按「🚀 預檢通過，開啟 3D 沙盒驗證」，會在新分頁開啟沙盒。執行排程後，結果（PASS／FAIL、成功任務、碰撞、排程總時間、語意目標達成）會回傳到主程式第 3 區「3D 沙盒驗證結果」；重新預檢或換了 BT 時，上一輪結果會標成「已過時」。預檢未通過的 BT 可以按 Step 5「仍要在沙盒觀察失敗經過」開沙盒，沙盒頂部會標示這是失敗示範。
7. **執行回放**：沙盒執行結束後，上方會出現回放列，可以拖曳時間軸、播放，或跳到上一個／下一個失敗事件（碰撞或抓取失敗前 0.4 秒）。事件紀錄的每一行也可以點擊跳轉。
8. **驗證報告**：沙盒「驗證報告」分頁列出每個任務的結果、靜態預檢與目標達成對照，可匯出 JSON。
9. **展示檔與展示模式**：側欄「📂 載入展示檔」有 4 個案例，選單上標有預期結果；載入後會自動預檢，**預檢通過才自動開啟沙盒**。「▶ 展示模式」會先跳出確認，說明會覆寫哪些欄位並開啟沙盒分頁自動播放。載入範例或展示檔時，只有在會蓋掉你輸入或改過的內容時才跳出確認。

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

### 更新紀錄
見 [CHANGELOG.md](CHANGELOG.md)。

### 授權
本軟體為**專有軟體**，不是開源軟體。著作權人為可信智慧整合有限公司（WesmartAI Co., Ltd.）。僅授權為內部試用與評估目的檢視及執行；不得商業使用、不得用於生產環境或實際控制機器設備、不得重製散布或公開提供修改版；不授予任何專利權或商標權。完整條款請見 [LICENSE.md](LICENSE.md)。第三方元件（three.js、cannon-es）依其各自授權提供，見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

### 聯絡與問題回報
- 公司：可信智慧整合有限公司（WesmartAI Co., Ltd.）
- 商業授權與合作：weshuang@wesmartai.net

### 如何回饋
- **GitHub Issues**（問題回報與建議）：<https://github.com/weshuangimpact/GDO-Agent/issues/new>
- **GitHub Discussions**：目前未開啟；一般討論也請使用 Issues。
- **電子郵件**：weshuang@wesmartai.net

---

## English

### What it is
GDO uses AI to help generate behavior trees (BT) for robot pick-and-place tasks. You describe the goal in one sentence; the system helps decompose the goal and generate a behavior tree, runs a pre-simulation check, and then previews in a browser-based 3D physics sandbox whether it can be executed. In the current version, Step 1 can recognize images with your own key, and Steps 2–4 are built-in samples. The whole program is a static web page that runs in your browser.

### Where it can go
- **Human-to-Sim**: people set the goal in plain language and enter simulation without hand-writing a behavior tree. (The scope shown in this trial.)
- **Sim-to-Real**: behavior trees that pass the preview are re-verified in a high-fidelity simulator and finally connected to real robots. (Not part of this trial.)

### Trial scope
This is a **trial version**. It contains only this flow:

natural-language goal → behavior tree (BT) generation → pre-simulation check → 3D physics sandbox preview

**Which steps actually call AI**: only **Step 1 (VLM scene modeling)** calls Gemini, and only when you provide your own Gemini API key and an RGB image. **Steps 2–4 are built-in sample outputs** (a gear/shaft pick-and-place scene). They are not generated from your image or goal and are labeled "預製範例・未呼叫 AI" (sample, no AI call) on screen; you can edit the JSON directly. The pre-simulation check and the 3D sandbox really run the behavior tree in Step 4. A PASS obtained with the built-in sample tree only means the sample task succeeded, not that your own goal was achieved.

**Trial boundaries**: for evaluation only; **no connection to real robots or external simulators**; the sandbox uses simplified physics, and its results do not represent real-robot performance.

### How to try it
**Online**: <https://wesmartai.net/GDO-Agent/>

**Locally**: download or clone this repository and serve the folder with any static web server, for example:

```bash
python -m http.server 8000
# then open http://localhost:8000/ in your browser
```

Do not open `index.html` directly from disk (`file://`): browsers block the ES modules and demo files. A current version of Chrome, Edge or Firefox with WebGL is recommended.

### Gemini API key
- You need your own Gemini API key from Google AI Studio (get one at <https://aistudio.google.com/apikey>; there is also a link next to the key field). Paste it into the "Gemini API Key" field.
- The key **stays only in the memory of this tab** (the input field). It is not written to `localStorage`, cookies or any file, and it is cleared when you reload or close the tab.
- The key is sent in the `x-goog-api-key` HTTP header **only to Google's `generativelanguage.googleapis.com`**. It never appears in a URL and is not sent to WesmartAI or any other third party. The page's Content-Security-Policy only allows connections to its own origin and that domain.
- Only Step 1 calls Gemini (see "Trial scope" above). Without a key or an image, Step 1 loads sample output labeled "預製範例・未呼叫 AI". Uploaded images are processed only in the browser and are sent to Google together with the key only when you press "呼叫 AI 分析影像" (analyze image with AI) in Step 1.
- The model list offers `gemini-3.8-flash`, `gemini-3.6-flash` and `gemini-3.5-flash-lite` (checked against Google's official model list on 2026-12-20).
- The main page and the sandbox tab exchange the behavior tree and the sandbox result summary with `postMessage` (only with a tab of the same site that the main page opened), so this also works when the page is embedded in a frame on another site. A copy is also written to the browser's `localStorage` (`gdo_candidate_bt`, `gdo_sandbox_result`) as a fallback. Neither ever holds the key.

### Steps
1. **Configuration** (left panel): enter the key, choose a model (a short description of each model is shown below the list), optionally upload a scene image (RGB: PNG/JPEG/WebP, up to 10 MB, with a thumbnail preview), and fill in the semantic goal. JSON fields are validated as you type; errors are explained in Chinese with the line and column, and the original browser message in parentheses. In the trial, the depth image, physical constraints, custom check rules and original BT fields are only format-checked and do not affect the check; the pre-simulation check uses the built-in rules in `bt_check.js`.
2. **Step 1 VLM scene modeling** → **Step 2 semantic and failure analysis** → **Step 3 exploration strategy** → **Step 4 candidate BT**: in Step 1 press "🤖 呼叫 AI 分析影像"; in Steps 2–4 press "📄 載入範例輸出" (load sample output) or paste/edit the JSON, then confirm to move on. Each step is labeled with the source of its content: sample, AI result, or manually edited. Under Step 4, the expandable "Candidate BT 格式說明" (format guide) lists the required fields and units and offers a minimal passing example you can insert with one click.
3. **Goal decomposition and tracing**: the Step 2 JSON may contain `goal_clauses`. Step 2 lists the decomposed sub-goals; "語意目標追溯" (goal tracing) under Step 4 maps each sub-goal to BT nodes, and clicking a sub-goal highlights its nodes in the BT tree.
4. **BT tree and static check**: Step 4 shows the BT tree and checks each task: whether the Target exists, whether the grasp point is on the object, whether the gripper hits the bin walls or other objects on its way down, and whether the drop point is reasonable.
5. **Step 5 pre-simulation check**: any error → "預檢未通過" (check failed), with each reason listed; warnings only → "預檢通過" (check passed), with the warnings listed in yellow.
6. **3D sandbox**: press "👁️ 開啟動態沙盒預覽" in Step 4, or "🚀 預檢通過，開啟 3D 沙盒驗證" after a passed check, to open the sandbox in a new tab. After a run, the result (PASS/FAIL, successful tasks, collisions, total schedule time, goals met) is sent back to section 3 of the main page; when you re-run the check or change the BT, the previous result is marked as outdated. A BT that failed the check can be opened with "仍要在沙盒觀察失敗經過" (view the failure in the sandbox anyway) in Step 5; the sandbox then shows a banner saying it is a failure demonstration.
7. **Replay**: after a run, a replay bar appears at the top. You can drag the timeline, play it back, or jump to the previous/next failure (0.4 s before a collision or grasp miss). Each line of the event log is also clickable.
8. **Report**: the sandbox "驗證報告" (report) tab lists the result of each task, the static check and the goal results, and can export them as JSON.
9. **Demo cases and demo mode**: "📂 載入展示檔" in the sidebar offers 4 cases, each labeled with its expected result. Loading one runs the check; **the sandbox opens automatically only if the check passes**. "▶ 展示模式" (demo mode) first asks for confirmation, listing the fields it will overwrite and noting that it opens the sandbox tab and plays automatically. Loading samples or demo cases asks for confirmation only when it would overwrite content you typed or changed.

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

### Changelog
See [CHANGELOG.md](CHANGELOG.md).

### License
This is **proprietary software**, not open-source software. Copyright is held by WesmartAI Co., Ltd. (可信智慧整合有限公司). You may view and run it only for internal trial and evaluation. Commercial use, production use, controlling real machines or equipment, redistribution and publishing modified versions are not permitted, and no patent or trademark rights are granted. See [LICENSE.md](LICENSE.md) for the full terms. Third-party components (three.js, cannon-es) are provided under their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Contact and issues
- Company: WesmartAI Co., Ltd. (可信智慧整合有限公司)
- Commercial licensing and partnerships: weshuang@wesmartai.net

### Feedback
- **GitHub Issues** (bug reports and suggestions): <https://github.com/weshuangimpact/GDO-Agent/issues/new>
- **GitHub Discussions**: not enabled at the moment; please use Issues for general discussion too.
- **Email**: weshuang@wesmartai.net
