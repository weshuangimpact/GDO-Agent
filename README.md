# GDO 試用版（Trial）v5.2.2

**WesmartAI™ · 可信智慧整合有限公司**

> 2026 數位發展部數位產業署 AI 新銳選拔 通過決審作品

[繁體中文](#繁體中文) · [English](#english)

---

## 繁體中文

### 這是什麼
GDO 用 AI 輔助產生機器人取放任務的行為樹（Behavior Tree，BT）。你用一句話描述目標，系統協助拆解目標、產生行為樹，先做模擬前預檢，再在瀏覽器的 3D 物理沙盒裡預覽能不能執行。整個程式是一個靜態網頁，在你的瀏覽器裡執行。

### 可以往哪裡延伸
- **Human-to-Sim**：人用口語訂出目標，不必手寫行為樹就能進入模擬。（本試用版展示的範圍）
- **Sim-to-Real**：通過預覽的行為樹，再送進高擬真模擬器複驗，最後對接實體機器人。（不在試用版範圍）

### 試用範圍
這是**試用版**，只包含以下流程：

口語目標 → 產生行為樹（BT）→ 模擬前預檢 → 3D 物理沙盒預覽

**輸入自己的 Gemini API Key 之後**：上傳一張桌面照片、寫一句目標 → **Step 1** 辨識照片中的物件，換算成場景（scene）→ **Step 2** 把目標拆成可檢查的子目標 → **Step 3** 排出策略 → **Step 4** 產生行為樹，程式檢查不通過時自動請模型修正（最多 2 輪）→ 模擬前預檢與 3D 沙盒用**同一個場景**驗證 → 結果逐條對照**你的目標**。手邊沒有照片時，可選「範例照片」（五個基本形狀物件）或「內建場景」（齒輪／軸，Step 1 不呼叫 AI）。

**沒有金鑰也能看**：Step 1–4 載入內建範例（齒輪／軸場景），畫面標示「預製範例・未呼叫 AI」，可直接編輯 JSON 再做預檢；這時的 PASS 只代表範例任務成功，不代表完成了你輸入的目標。

**限制**：
- 物件位置與大小由**單張照片估計**，僅為示意；Step 1 下方的俯視小圖可拖曳調整，也可直接改 JSON。程式會把重疊、超出工作區或尺寸不合理的物件做最小調整，並列出調整內容。
- 沙盒用**簡化形狀**：方塊、圓柱、圓錐、齒輪、軸、彈簧、托盤／容器（另有內建 T 組件）；照片中其他形狀（例如電路板、電纜）會以最接近的一種代替，物件名稱可在 Step 1 修改。太薄、太小或太大而夾爪無法夾取的物件，Step 1 會直接標示。
- **沙盒能檢查的要求**：放進托盤、放在方塊上、有沒有碰到、有沒有被移動、先後順序、總時間、有沒有碰撞。「放進托盤」「放在方塊上」一律看沙盒結束時物件**實際停的位置**（是否在托盤內側或方塊頂面範圍內、底部是否停在底板或頂面上），不看指令座標；模擬前預檢也會檢查放置點是否落在指定的目的地範圍內。重複或拆成多條的子目標由程式合併。彎折、破損、受力、溫度等要求**無法檢查**，場景中找不到的東西也無法檢查；這些會列為「無法檢查」並計入分母，結果以「達成 a／未達成 b／無法檢查 c」顯示，不會顯示全部達成。
- 模型若把你的要求改成不同意思（例如「放到蓋子上」改成「放進盒子裡」），Step 2 會醒目標示，需要你按「接受這個改寫」才會繼續。
- 每跑一次 Step 1–4 約呼叫 Gemini **4 次**（Step 3、4 需要修正時最多再加 2 次；選「內建場景」時 Step 1 不呼叫）。Google 服務忙碌（503／429）、逾時或網路錯誤時會**自動重試 3 次**（約 2、5、10 秒），等待時顯示倒數；仍失敗時**自動改用模型清單中的下一個模型**（可在設定中關閉），模型下拉選單會改成實際可用的模型，這次開啟頁面期間（10 分鐘內）下一步也不會再從忙碌的模型開始；所以實際呼叫次數可能更多。**最壞情況：按一次按鈕（一次操作）最多呼叫 8 次**，重試、換模型、寬鬆格式模式、格式修正與自動修正輪全部算在內；到 8 次就停止並顯示已呼叫次數。從頭跑完 Step 1–4（四次操作）最多 32 次。畫面上方會顯示本次累計呼叫次數，各步驟會標示實際使用的模型與這次呼叫的次數。**費用由你的金鑰負擔。**
- HTTP 400 不會重試、也不會換模型（重試也不會成功），畫面顯示中文說明，並可展開「Google 回傳的原始訊息」。例外：Google 表示這一步的回傳格式（schema）太複雜時，同一次操作內會自動改用**寬鬆格式模式**（只要求 JSON、格式寫在提示詞裡、由程式完整檢查），畫面標示「已改用寬鬆格式模式」；同一個模型的同一步在這次開啟頁面期間之後都直接用寬鬆格式。
- 兩輪自動修正後行為樹仍未通過時，可按「改用程式計算的建議值重建行為樹」：以策略的搬移清單加上程式依幾何算出的抓取點與放置點組成，標示「程式依幾何計算・非 AI 產生」。
- **影像與目標文字會送往 Google**（Gemini API）做辨識與產生；提示詞全文在 [`prompts.js`](prompts.js)，目標文字以 `<user_goal>` 區隔、當成資料處理。
- 「行為樹 PASS／FAIL」表示行為樹在沙盒中能否執行；「目標」表示有沒有完成你的目標，兩者分開顯示。行為樹 FAIL 或預檢未通過時，目標不算全部達成。

![範例照片＋目標：行為樹只搬藍色圓柱體到托盤，沙盒顯示五個物件，目標逐條對照 4/4](docs/04_photo_goal_result.png)

**用範例照片試試**：輸入自己的 Gemini API Key → Step 1「場景來源」選「範例照片」→ 目標填「夾取中央藍色圓柱體，放到右側灰色托盤中，避開橘色錐體障礙物，不要碰到紅色長方塊與齒輪。」→ 依序按 Step 1–4 的 AI 按鈕並確認 → Step 5 預檢通過後開啟 3D 沙盒。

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
- 有金鑰時 Step 1–4 都會呼叫 Gemini（見上方「試用範圍」），要求以 JSON 結構化輸出（schema 只描述結構，數量上限與數值範圍由程式檢查）；沒有金鑰時載入範例並標示「預製範例・未呼叫 AI」。上傳的影像只在瀏覽器內處理，按 Step 1「呼叫 AI 分析影像」時才連同金鑰送往 Google；目標文字在 Step 1–4 呼叫時送往 Google。
- 模型下拉選單提供 `gemini-3.8-flash`、`gemini-3.6-flash`、`gemini-3.5-flash-lite`（依 [Google 官方模型清單](https://ai.google.dev/gemini-api/docs/models)，2026-12-21 查核：三者皆為正式版，支援影像輸入與結構化輸出）；自動換模型時依這個順序。
- **免費額度**：Google 的[定價頁](https://ai.google.dev/gemini-api/docs/pricing)目前寫明這三個模型都有免費層級（輸入與輸出標示「Free of charge」），免費層級的內容會被 Google 用於改善產品（「Used to improve our products」：Yes）；付費層級則不會。各模型的免費使用上限，官方[頻率限制頁](https://ai.google.dev/gemini-api/docs/rate-limits)說明要在 Google AI Studio 查看，本頁不列數字。超過免費上限或使用付費層級的費用由你的金鑰負擔。
- 你自己的瀏覽器開發者工具看得到自己送出的請求（含金鑰標頭），這是瀏覽器的正常行為。
- 主程式與沙盒分頁之間以 `postMessage` 傳遞行為樹與沙盒結果摘要（只接受同一網站、由主程式開啟的分頁），所以嵌在其他網站的頁框裡也能運作；同時寫一份到瀏覽器的 `localStorage`（`gdo_candidate_bt`、`gdo_sandbox_result`）作為備援。兩者都不含金鑰。

### 操作步驟
1. **系統配置**（左側）：輸入金鑰、選模型（選單下方有各模型的說明），可上傳場景影像（RGB：PNG／JPEG／WebP，≤ 10 MB，選檔後顯示縮圖），填寫語意目標（Goal）。JSON 欄位會即時檢查，格式錯誤時以中文說明並標出行列位置。試用版中「深度圖」「物理邊界限制」「自訂預檢規則」「原始行為樹」欄位只做格式檢查，不影響預檢結果；模擬前預檢使用 `bt_check.js` 內建的規則。
2. **Step 1 VLM 環境建模** → **Step 2 語意與失效分析** → **Step 3 探索策略矩陣** → **Step 4 候選策略（Candidate BT）**：Step 1 先選場景來源（上傳的照片、範例照片或內建場景），按「🤖 呼叫 AI 分析影像」；有金鑰時 Step 2–4 按「🤖 依場景與目標產生」，沒有金鑰時按「📄 載入範例輸出」；也可以直接貼上、修改 JSON，確認後進入下一步。每一步標題會標示來源：「AI 實際辨識結果」「AI 依場景與目標產生」「內建場景」「預製範例・未呼叫 AI」或「已手動編輯」；上游步驟改過時，後面的步驟會提示「上游已變更，建議重新產生」。Step 1 下方有場景俯視小圖（可拖曳調整物件位置）與程式調整紀錄；Step 3、4 下方有可展開的「自動修正紀錄」。Step 4 下方有可展開的「Candidate BT 格式說明」（必填欄位、座標單位與一個可一鍵填入的最小範例）。
3. **語意目標拆解與追溯**：Step 2 的 JSON 可以包含 `goal_clauses`，Step 2 下方會列出拆解後的子目標；Step 4 下方的「語意目標追溯」把每個子目標對應到 BT 節點，點一下子目標會在 BT 結構樹中標示對應節點。
4. **BT 結構樹與靜態預檢**：Step 4 會即時顯示 BT 結構樹，並逐個任務檢查 Target 是否存在、抓取點是否在物件上、夾爪下降時會不會碰到料箱牆或其他物件、放置點是否合理。
5. **Step 5 模擬前預檢**：有任何錯誤 →「預檢未通過」，逐條列出原因；只有警告 →「預檢通過」，以黃字列出警告。
6. **3D 沙盒**：在 Step 4 按「👁️ 開啟動態沙盒預覽」，或預檢通過後按「🚀 預檢通過，開啟 3D 沙盒驗證」，會在新分頁開啟沙盒。執行排程後，結果（PASS／FAIL、成功任務、碰撞、排程總時間、語意目標達成）會回傳到主程式第 3 區「3D 沙盒驗證結果」；重新預檢或換了 BT 時，上一輪結果會標成「已過時」（左側欄同步）；之前開的沙盒分頁屬於上一輪，它之後回傳的結果不會蓋到主程式上。任何一步正在產生中或 E-Stop 啟動中時，確認、預檢與開沙盒按鈕都會停用。預檢未通過的 BT 可以按 Step 5「仍要在沙盒觀察失敗經過」開沙盒，沙盒頂部會標示這是失敗示範。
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
GDO uses AI to help generate behavior trees (BT) for robot pick-and-place tasks. You describe the goal in one sentence; the system helps decompose the goal and generate a behavior tree, runs a pre-simulation check, and then previews in a browser-based 3D physics sandbox whether it can be executed. The whole program is a static web page that runs in your browser.

### Where it can go
- **Human-to-Sim**: people set the goal in plain language and enter simulation without hand-writing a behavior tree. (The scope shown in this trial.)
- **Sim-to-Real**: behavior trees that pass the preview are re-verified in a high-fidelity simulator and finally connected to real robots. (Not part of this trial.)

### Trial scope
This is a **trial version**. It contains only this flow:

natural-language goal → behavior tree (BT) generation → pre-simulation check → 3D physics sandbox preview

**With your own Gemini API key**: upload a photo of a tabletop and write one sentence → **Step 1** recognizes the objects and converts them into a scene → **Step 2** splits the goal into checkable sub-goals → **Step 3** plans a strategy → **Step 4** generates the behavior tree; if the program's checks fail, the model is asked to fix it (up to 2 rounds) → the pre-simulation check and the 3D sandbox use **the same scene** → the result is compared clause by clause with **your goal**. Without a photo, choose "範例照片" (a sample photo with five basic shapes) or "內建場景" (the built-in gear/shaft scene; Step 1 makes no AI call).

**Without a key**: Steps 1–4 load built-in samples (gear/shaft scene), labeled "預製範例・未呼叫 AI" (sample, no AI call). You can edit the JSON and run the check; a PASS then only means the sample task succeeded, not that your goal was achieved.

**Limitations**:
- Object positions and sizes are **estimated from a single photo** and are only approximate. You can drag objects in the top-view map under Step 1 or edit the JSON. Overlapping, out-of-area or implausibly sized objects are adjusted minimally, and every adjustment is listed.
- The sandbox uses **simplified shapes**: box, cylinder, cone, gear, shaft, spring, tray/container (plus the built-in T assembly). Other shapes (for example a circuit board or a cable) are replaced by the closest one, and object names can be edited in Step 1. Objects that are too thin, too small or too large for the gripper are flagged in Step 1.
- **What the sandbox can check**: placed into a tray, placed on a box, touched or not, moved or not, order, total time and collisions. "Placed into a tray" and "placed on a box" are judged from where the object **actually comes to rest** at the end of the sandbox run (inside the tray or on the box top, resting on the floor or top surface), never from the commanded coordinates; the pre-simulation check also flags a drop point outside the required destination. Duplicate or split sub-goals are merged by the page. Requirements such as bending, breakage, force or temperature **cannot be checked**, nor can things missing from the scene. They are listed as "cannot check" and counted in the total; the result reads "met a / not met b / cannot check c" and never shows all goals met.
- If the model changes the meaning of a requirement (for example "on the lid" becomes "into the box"), Step 2 highlights it, and you must press "接受這個改寫" (accept this change) before continuing.
- One run of Steps 1–4 makes about **4 Gemini calls** (up to 2 more when Steps 3–4 need fixes; none for Step 1 with the built-in scene). When Google is busy (503/429), times out or the network fails, each call is **retried 3 times** (about 2, 5 and 10 s); a countdown is shown while waiting; if it still fails, the **next model in the list is used automatically** (can be turned off), the model list is switched to the model that worked, and for the next 10 minutes of the page session later steps do not start from the busy model again, so the actual number of calls may be higher. **Worst case: one button press (one operation) makes at most 8 calls**, counting retries, model switches, the lenient-format mode, format fixes and correction rounds; at 8 it stops and shows how many calls were made. A full run of Steps 1–4 (four operations) makes at most 32. The running total is shown on the page, and each step shows the model actually used and the number of calls. **Costs are charged to your key.**
- HTTP 400 is never retried and never triggers a model switch (retrying would not help); the page shows an explanation and Google's original message (expandable). Exception: when Google says the step's response schema is too complex, the same operation automatically switches to a **lenient-format mode** (JSON only, format described in the prompt, fully validated by the page), marked "lenient-format mode"; for the rest of the page session that model and step go straight to lenient mode.
- If the behavior tree still fails after two rounds of fixes, press "改用程式計算的建議值重建行為樹" (rebuild from computed values): the tree is built from the plan's moves and grasp/drop points computed from geometry, and labeled "computed by the program, not generated by AI".
- **The image and the goal text are sent to Google** (Gemini API). The full prompts are in [`prompts.js`](prompts.js); the goal text is wrapped in `<user_goal>` and treated as data.
- "Behavior tree PASS/FAIL" says whether the tree can be executed in the sandbox; the goal line says whether your goal was achieved. They are shown separately. When the tree FAILs or the pre-check does not pass, the goal is never counted as fully met.

![Sample photo + goal: the tree moves only the blue cylinder into the tray; the sandbox shows all five objects; goal 4/4 met](docs/04_photo_goal_result.png)

**Try it with the sample photo**: enter your Gemini API key → in Step 1 set the scene source to "範例照片" (sample photo) → use the goal above → press the AI button in Steps 1–4 and confirm each → after the Step 5 check passes, open the 3D sandbox.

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
- With a key, Steps 1–4 call Gemini (see "Trial scope" above) and request JSON structured output; without a key, samples are loaded and labeled "預製範例・未呼叫 AI". Uploaded images are processed only in the browser and are sent to Google together with the key only when you press "呼叫 AI 分析影像" (analyze image with AI) in Step 1; the goal text is sent to Google in the Step 1–4 calls.
- The model list offers `gemini-3.8-flash`, `gemini-3.6-flash` and `gemini-3.5-flash-lite` (checked against Google's [official model list](https://ai.google.dev/gemini-api/docs/models) on 2026-12-21: all three are stable and support image input and structured output); automatic model switching follows this order.
- **Free tier**: Google's [pricing page](https://ai.google.dev/gemini-api/docs/pricing) currently shows a free tier for all three models (input and output "Free of charge"); content sent on the free tier is used to improve Google's products ("Used to improve our products": Yes), while paid-tier content is not. Free usage limits per model are shown in Google AI Studio according to the official [rate-limits page](https://ai.google.dev/gemini-api/docs/rate-limits); this page does not list numbers. Usage beyond the free limits, or on the paid tier, is charged to your key.
- Your own browser's developer tools can show the requests you send (including the key header); this is normal browser behavior.
- The main page and the sandbox tab exchange the behavior tree and the sandbox result summary with `postMessage` (only with a tab of the same site that the main page opened), so this also works when the page is embedded in a frame on another site. A copy is also written to the browser's `localStorage` (`gdo_candidate_bt`, `gdo_sandbox_result`) as a fallback. Neither ever holds the key.

### Steps
1. **Configuration** (left panel): enter the key, choose a model (a short description of each model is shown below the list), optionally upload a scene image (RGB: PNG/JPEG/WebP, up to 10 MB, with a thumbnail preview), and fill in the semantic goal. JSON fields are validated as you type; errors are explained in Chinese with the line and column, and the original browser message in parentheses. In the trial, the depth image, physical constraints, custom check rules and original BT fields are only format-checked and do not affect the check; the pre-simulation check uses the built-in rules in `bt_check.js`.
2. **Step 1 VLM scene modeling** → **Step 2 semantic and failure analysis** → **Step 3 exploration strategy** → **Step 4 candidate BT**: in Step 1 choose the scene source (uploaded photo, sample photo or built-in scene) and press "🤖 呼叫 AI 分析影像"; with a key, press "🤖 依場景與目標產生" (generate from scene and goal) in Steps 2–4, without a key "📄 載入範例輸出" (load sample output); you can also paste or edit the JSON, then confirm to move on. Each step is labeled with the source of its content (AI result, generated from scene and goal, built-in scene, sample, or manually edited); when an earlier step changes, later steps show "上游已變更，建議重新產生" (upstream changed, regenerate). Under Step 1 there is a top-view map of the scene (drag to adjust) and the list of automatic adjustments; under Steps 3 and 4 an expandable log of automatic fixes. Under Step 4, the expandable "Candidate BT 格式說明" (format guide) lists the required fields and units and offers a minimal passing example you can insert with one click.
3. **Goal decomposition and tracing**: the Step 2 JSON may contain `goal_clauses`. Step 2 lists the decomposed sub-goals; "語意目標追溯" (goal tracing) under Step 4 maps each sub-goal to BT nodes, and clicking a sub-goal highlights its nodes in the BT tree.
4. **BT tree and static check**: Step 4 shows the BT tree and checks each task: whether the Target exists, whether the grasp point is on the object, whether the gripper hits the bin walls or other objects on its way down, and whether the drop point is reasonable.
5. **Step 5 pre-simulation check**: any error → "預檢未通過" (check failed), with each reason listed; warnings only → "預檢通過" (check passed), with the warnings listed in yellow.
6. **3D sandbox**: press "👁️ 開啟動態沙盒預覽" in Step 4, or "🚀 預檢通過，開啟 3D 沙盒驗證" after a passed check, to open the sandbox in a new tab. After a run, the result (PASS/FAIL, successful tasks, collisions, total schedule time, goals met) is sent back to section 3 of the main page; when you re-run the check or change the BT, the previous result is marked as outdated (also in the side panel); a sandbox tab opened for an earlier round can no longer overwrite the main page with its result. While any step is generating, or while E-Stop is active, the confirm, check and open-sandbox buttons are disabled. A BT that failed the check can be opened with "仍要在沙盒觀察失敗經過" (view the failure in the sandbox anyway) in Step 5; the sandbox then shows a banner saying it is a failure demonstration.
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
