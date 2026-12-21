# 更新紀錄 / Changelog

## v5.1.0（2026-12-21）— Step 2–4 依照片與目標實際產生行為樹

### 新增
- **有 Gemini API Key 時，Step 1–4 都實際呼叫 Gemini**：Step 1 辨識照片中的物件並換算成場景（scene）；Step 2 把目標拆成可檢查的子目標；Step 3 排出策略；Step 4 產生行為樹。所有呼叫都要求 JSON 結構化輸出。
- **場景描述（`scene.js`）**：桌面工作區（120 × 90 cm）與物件清單（方塊、圓柱、圓錐、齒輪、軸、彈簧、托盤／容器，另保留內建 T 組件）。物件重疊、超出工作區或尺寸不合理時做最小調整並列出。Step 1 下方有俯視小圖，可拖曳調整物件位置。
- **預檢與沙盒依同一個場景**：行為樹帶 `_scene` 時，模擬前預檢與 3D 沙盒都從場景建立物件；托盤是放置目的地，放進可放置區域內就算放置成功。沒有 `_scene` 時使用內建齒輪／軸場景，結果與 v5.0.1 相同。
- **子目標新增類型**：放進容器（placed_in）、不得碰觸（not_touched）、不得移動（not_moved）；沙盒記錄碰觸與位移。目標提到場景中沒有的東西時，顯示「場景中找不到：○○」。
- **自動修正**：Step 3 的策略與子目標不一致、Step 4 的行為樹以不得碰觸的物件為 Target 或未通過預檢時，把錯誤回饋給模型修正，Step 3、4 合計最多 2 輪；每一輪的錯誤與修改都列在可展開的「自動修正紀錄」。仍不通過就停下並顯示原因，讓你手動編輯。
- 範例照片 `demo/sample_scene.png`（以 three.js 渲染的五個基本形狀物件），可在沒有照片時試用；也可選內建場景、只寫目標。
- 每一步顯示呼叫狀態與修正輪次、可取消；畫面上方顯示本次累計呼叫次數。金鑰無效、額度不足、模型不存在、逾時、被安全機制擋下、回傳不是合法 JSON 都有中文說明與下一步建議。
- 提示詞集中在 `prompts.js`；目標文字以 `<user_goal>` 區隔並當成資料處理。

### 調整
- 結果分開顯示：「行為樹 PASS／FAIL」（能否執行）與「目標 n/m 達成」（有沒有完成你的目標）；目標未全部達成時不會只顯示 PASS。
- 依場景執行時，放置下降中搬運物件撞到其他物件也算碰撞；預檢同步檢查放置時會不會壓到或撞到其他物件。
- 沒有金鑰時維持內建範例並說明輸入金鑰後會實際產生；左側欄「關於 GDO」拿掉 v5.0.1 的暫時說明。

---

## v5.1.0 (2026-12-21) — Steps 2–4 generate the behavior tree from your photo and goal (English summary)

- With your own Gemini API key, Steps 1–4 call Gemini with JSON structured output: Step 1 turns the photo into a scene, Step 2 splits the goal into checkable sub-goals, Step 3 plans, Step 4 generates the behavior tree.
- New scene description (`scene.js`): a 120 × 90 cm tabletop with basic shapes (box, cylinder, cone, gear, shaft, spring, tray/container, built-in T assembly). Minimal automatic adjustments are listed; objects can be dragged in a top-view map.
- The pre-simulation check and the sandbox use the same scene; without a scene, the built-in gear/shaft scene gives the same results as v5.0.1.
- New sub-goal types: placed_in, not_touched, not_moved. Objects the goal mentions but the scene lacks are reported as "not found in scene".
- Automatic fixes for Steps 3–4 (up to 2 rounds in total), with every round listed. Status, cancel and a call counter are shown; errors (invalid key, quota, missing model, timeout, safety block, invalid JSON) are explained in Chinese.
- A sample photo rendered with three.js; prompts in `prompts.js`; the goal text is wrapped in `<user_goal>` and treated as data.
- Results show "behavior tree PASS/FAIL" and "goal n/m met" separately.

---

## v5.0.1（2026-12-21）— 依試用回饋調整

本版不新增 AI 能力：Step 2–4 仍是內建範例輸出，本版只把它標示清楚。模擬前預檢規則（`bt_check.js`）與 3D 沙盒的物理邏輯沒有改變，四個展示檔的預檢與沙盒結果與 v5.0 相同。

### 範例輸出與 AI 結果的標示
- Step 2–4 的按鈕由「呼叫 AI 生成」改為「📄 載入範例輸出」；載入後顯示「預製範例・未呼叫 AI」徽章與說明。內容手動改過後，徽章改為「已手動編輯」。
- Step 1 按鈕旁說明「需要 Gemini API Key 與一張 RGB 影像才會真的呼叫 AI；否則載入範例」。真的呼叫成功時顯示「AI 實際辨識結果」；AI 沒有指出 `target_object` 時提示可在 JSON 中手動填入。
- Step 1 用 AI 辨識後，Step 2–4 的範例另加提示：範例使用內建的齒輪／軸場景，與你上傳的影像和輸入的目標無關。
- Step 4 的行為樹來自內建範例（未手動編輯）時，Step 5 預檢結果、主程式第 3 區、沙盒頂部與驗證報告都會加註「此結果針對內建範例任務，不代表已完成你輸入的目標」。
- 語意目標沒有拆解（Step 2 沒有 `goal_clauses`）時，改顯示「目標未拆解，無法對照」。
- 範例輸出自洽：預設目標、Step 1–4 範例、展示劇本 A 統一為同一個齒輪／軸／中央 T 型組件的場景；Step 2 範例帶 `goal_clauses`。

### 左側欄、連結與說明
- 左側欄新增「關於 GDO」（GDO 是什麼、試用版的邊界、可展開的補充）與「連結」（使用說明、更新紀錄、授權條款、原始碼、回饋與建議、公司網站）；視窗高度不足時這一區可捲動，手機寬度時移到頁面底部。
- 頁尾與沙盒頂列加入 GitHub、使用說明、授權條款、回饋連結；授權條款改連 GitHub 上的 LICENSE.md。
- 金鑰欄位旁加「取得 API Key」連結（Google AI Studio）。外部連結一律在新分頁開啟。
- 模型選單每個選項加上說明（改寫自 Google 官方模型頁）。
- HITL、VLM、GDO、BT 加上滑鼠提示與「名詞說明」。

### 覆寫確認與展示檔
- 展示模式、載入展示檔、載入範例輸出：只有在會蓋掉你輸入或改過的內容時，才跳出頁面內的確認對話框並列出會被覆寫的欄位。展示模式一律先確認，並說明會開啟 3D 沙盒分頁自動播放。
- 展示檔選單每一項標出預期結果。預檢未通過的展示檔不再自動開啟沙盒；可按 Step 5「仍要在沙盒觀察失敗經過」手動開啟，沙盒頂部會標示「此 BT 未通過模擬前預檢，以下為失敗示範」。

### 欄位說明
- Step 4 新增可展開的「Candidate BT 格式說明」：必填欄位、各欄意義、座標單位，與可一鍵填入的最小可通過範例（依 `bt_check.js` 實際檢查的欄位整理）。
- 「深度圖」「物理邊界限制」「自訂預檢規則」「原始行為樹」標明「試用版僅檢查格式，不影響預檢結果」。
- 影像上傳註明格式（RGB：PNG／JPEG／WebP）與 10 MB 上限，選檔後顯示縮圖；註明影像只在瀏覽器內處理，按 Step 1 的 AI 分析時才連同金鑰送往 Google。
- JSON 格式錯誤改為中文說明＋行列位置，瀏覽器的英文原始訊息放在括號內。

### 結果一致與過時
- 主程式第 3 區的「模擬週期」改名為「排程總時間」（按下執行到夾爪回到原點），與沙盒的「排程總時間」為同一個值；沙盒任務卡的單一任務時間改稱「任務週期」。
- 重新預檢、載入新的行為樹、預檢未通過、重置管線或沙盒開始新一輪時，第 3 區的上一輪結果會標成「上一輪結果（已過時）」。

### 3D 沙盒
- 物件標籤自動錯開，不再互相重疊；字級加大。
- 執行結束後模擬時間（SIM t）停止，按鈕顯示「已結束（重新執行）」；SIM t 改為從本次排程開始起算。
- 執行中或暫停中，驗證報告分頁顯示「執行中／已暫停（目前第 n／m 個任務）」。
- 新增可展開的快捷鍵清單（預設收合）。
- 主程式與沙盒分頁改以 `postMessage` 交接行為樹與結果（`localStorage` 保留為備援），頁面嵌在其他網站的頁框裡（例如 Hugging Face Space）也能把結果送回主程式；頁框不允許開新分頁時，頁面上方顯示「在新分頁開啟完整頁面」的連結。

### 版面
- 提示訊息移到左下方，不再蓋住頁尾與右側操作按鈕；系統狀態同時顯示在管線標題列。
- 第 3 區「3D 沙盒驗證結果」移到左欄系統配置下方，展開多個步驟時左欄不再大片空白。
- 手機寬度（約 390 px）時側欄改到上方、整頁捲動，避免主區被擠到無法操作。

---

## v5.0.1 (2026-12-21) — changes based on trial feedback (English summary)

No new AI capability: Steps 2–4 are still built-in sample outputs; this release only labels them clearly. The pre-simulation check rules and the sandbox physics are unchanged, and the four demo cases give the same results as v5.0.

- Steps 2–4: "📄 載入範例輸出" (load sample output) with a "sample, no AI call" badge; the badge changes to "manually edited" after edits. Step 1 explains that a real AI call needs both a key and an RGB image, labels real AI results, and hints when `target_object` is missing.
- When the BT comes from the built-in sample, the check result, the main page result card, the sandbox header and the report state that the result is for the built-in sample task, not your own goal. Goals without `goal_clauses` show "goal not decomposed, cannot compare".
- Sidebar "About GDO" and "Links" boxes; links to GitHub, README, CHANGELOG, license, feedback (Issues), company website and the Google AI Studio key page; model descriptions; glossary for HITL, VLM, GDO and BT.
- In-page confirmation before overwriting content you typed; demo mode always confirms and explains that it opens the sandbox and plays automatically. Demo cases that fail the check no longer open the sandbox automatically.
- Candidate BT format guide with a minimal passing example; format-only fields are labeled; upload formats, 10 MB limit and thumbnails; JSON errors in Chinese with the original message in parentheses.
- "Total schedule time" naming unified; outdated results are marked when a new round starts.
- Sandbox: labels no longer overlap and are larger; SIM t stops after a run; live status in the report tab; collapsible shortcut list.
- The main page and the sandbox tab now exchange the BT and results with `postMessage` (with `localStorage` as a fallback), so results still reach the main page when it is embedded in a frame on another site (such as a Hugging Face Space); if the frame cannot open new tabs, a link to open the full page in a new tab is shown.
- Layout: toasts no longer cover the footer or action buttons; status shown next to the pipeline; result card moved under the configuration panel; usable on phone-width screens.

## v5.0（2026-12-20）
- 公開試用版初版。First public trial release.
