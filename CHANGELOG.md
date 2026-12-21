# 更新紀錄 / Changelog

## v5.2.2（2026-12-21）— 依第四輪線上實測回饋修正

### 目標誤判達成
- 原因：Step 2 的模型把「放到托盤」寫成 `target_placed`（並在 place 填托盤），程式照單全收；`target_placed` 只看放置座標與指令值的誤差，物件落在托盤外的桌面上仍判為達成。同時模型把「不要碰」拆成「不得碰觸」＋「不得移動」並有重複，所以出現 9 條子目標。預檢也沒有檢查放置點是否在目的地範圍內。
- 自訂場景中 `target_placed` 帶有目的地時，程式改成「放進容器」（托盤）或「放在上面」（方塊），其他目的地列為無法檢查。
- 「放進容器」「放在上面」一律以沙盒結束時物件的**實際最終位置**判定：包圍盒中心在托盤內側／方塊頂面範圍內，且底部停在底板／頂面上；不用指令座標代替。
- 程式端合併重複或拆開的子目標：完全相同的、同一物件已有放進／放在上面時的 `target_placed`、同一物件的「不得碰觸」與「不得移動」（合成一條，兩項都檢查）；合併後要求對應的子目標編號一併更新，並在 Step 2 說明列出。
- 模擬前預檢新增：子目標指定了目的地時，放置點不在目的地可放置範圍內 → 錯誤（主程式 Step 5、Step 4 即時預檢、沙盒內預檢都適用）。

### 展示檔載錯
- 原因：① 的沙盒分頁還在執行時改載入 ②、③，① 跑完後把 PASS 回傳到主頁，蓋掉 ②、③ 已清空的結果。
- 每次開沙盒都帶交接編號；載入新 BT、重新預檢、重置後，之前開的沙盒分頁回傳的結果一律不採用，並提示「已忽略舊沙盒分頁回傳的結果」。

### 按鈕與流程
- 任何一步呼叫進行中：該步與下游的「確認並進入下一步」、預檢、重新預檢、開沙盒按鈕停用，函式本身也會擋下；載入展示檔與展示模式也要等呼叫結束。
- E-Stop 啟動時：「確認並進入下一步」「確認並提交預檢」「重新預檢」「Step 4 開啟沙盒預覽」也停用，函式本身也擋。
- 自動換模型後，模型下拉選單改成實際可用的模型；重試用完仍忙碌的模型在頁面開著期間記住 10 分鐘，下一步先用其他模型（手動選回該模型就清掉紀錄）。等待重試時顯示倒數。
- 左側欄的上一輪沙盒結果在新一輪開始、預檢失敗時標為「已過時」，載入展示檔時清掉，與區塊 3 一致。
- 沙盒的「匯出 JSON」：主程式嵌在其他網站頁面中時，附上「若沒有出現下載，請在新分頁開啟完整頁面」的說明與連結。

### 未變更
- 送往 Gemini 的提示詞與回傳格式（schema）沒有改。

## v5.2.2 (2026-12-21) — Fixes from the fourth round of online testing (English summary)
- Goal falsely reported as met: Step 2 sometimes wrote "put it in the tray" as `target_placed`, which only compared the drop coordinates with the command, so an object resting on the table outside the tray still counted as met. In custom scenes `target_placed` with a destination is now converted to placed-in (tray) or placed-on (box); placed-in/placed-on are judged from the object's actual final resting position (inside the area and resting on the floor/top). Duplicate or split sub-goals are merged. The pre-simulation check now flags a drop point outside the required destination.
- Wrong demo result: a sandbox tab still running demo ① could report PASS after demo ② or ③ was loaded. Results from sandbox tabs opened for an earlier round are now ignored.
- While a step is generating, or while E-Stop is active, confirm, check and open-sandbox buttons are disabled and the functions themselves refuse to run. After an automatic model switch the model list follows the model that worked, a busy model is skipped for 10 minutes, and a countdown is shown while waiting to retry. The side panel marks or clears outdated sandbox results like section 3. Exporting the sandbox report from an embedded page shows a link to open the full page.
- Prompts and response schemas are unchanged.

## v5.2.1（2026-12-21）— 緊急修正：Step 2 被 Gemini 以 HTTP 400 拒絕

### Step 2 回傳格式被拒（線上故障）
- 原因：v5.2.0 的 Step 2 回傳格式（schema）新增逐條交代、無法檢查、改寫三個欄位，加上各層陣列的數量上限，超過 Gemini 結構化輸出對 schema 複雜度的限制，三個模型都回 HTTP 400「too many states for serving」。已用真實呼叫重現並確認。
- 四個步驟的 schema 都精簡：只留結構與必要的選項（enum）；拿掉數量上限、數值範圍、型別聯集與描述文字，所有欄位都列為必填（用不到填 "" 或 []）。數量上限、數值範圍、物件 id 是否存在、欄位之間的關係改由程式檢查。Step 2 的子目標改成扁平寫法（同一組欄位），Step 4 改成只回傳任務清單、由程式組成行為樹。
- 後備路徑：任何一步（含自動修正）被 Google 以 schema 為由拒絕時，同一次操作內自動改用「寬鬆格式模式」（只要求 JSON、格式寫在提示詞裡、由程式完整檢查），畫面標示「已改用寬鬆格式模式」；這個模型的這一步在頁面開著的期間之後都直接用寬鬆格式。寬鬆格式的輸出不合格式時，Step 1、2 自動多呼叫一次修正，Step 3、4 走原本的自動修正輪。
- 其他 HTTP 400（金鑰無效、請求格式錯誤）照舊不重試、不換模型，顯示中文說明，並可展開「Google 回傳的原始訊息」。

### 呼叫次數上限
- 按一次按鈕（一次操作）最多呼叫 Gemini 8 次，重試、換模型、寬鬆格式、格式修正與自動修正輪全部算在內；到上限就停，顯示已呼叫次數與最後一次的錯誤。各步驟標示這次實際呼叫的次數。

### 流程狀態
- 已輸入金鑰時，任何地方都不再顯示「沒有 Gemini API Key」：說明文字改為每次重繪時判斷有沒有金鑰（原本依「這一步的內容來自範例」就固定顯示沒有金鑰）。
- 重新產生上游步驟（或沒有金鑰時重新載入範例）而下游已有內容時，先確認；新結果寫入時清掉下游各步驟的內容、確認狀態、修正紀錄，以及 Step 5 預檢與區塊 3 的沙盒結果，標示「上游已變更，需重新產生」。呼叫失敗時上下游都保持原樣。
- 載入展示檔、填入最小範例、展示模式：覆寫前確認的規則不變，並清掉 Step 5 預檢與區塊 3 的舊結果。

### 驗證
- 以真實金鑰實際呼叫：三個模型 × Step 1–4 的結構化模式與寬鬆格式模式全部成功（含一次修正呼叫）；藍色圓柱體情境完整跑到沙盒、托盤蓋子情境的改寫確認與無法檢查都已確認。

## v5.2.1 (2026-12-21) — Hotfix: Step 2 rejected by Gemini with HTTP 400 (English summary)
- Cause: the v5.2.0 Step 2 response schema (three new fields plus nested array length limits) exceeded Gemini's structured-output complexity limit ("too many states for serving") on all three models. Reproduced and confirmed with real calls.
- All four step schemas were simplified to structure plus required enums; length limits, numeric bounds, type unions and descriptions were removed and are now validated by the page. Step 2 clauses use a flat shape; Step 4 returns a flat task list and the page builds the tree.
- Fallback: when Google rejects a step's schema, the same operation switches to a lenient-format mode (JSON only, format in the prompt, fully validated by the page), remembered per model and step for the page session. Other HTTP 400 errors are not retried and do not switch models; Google's original message can be expanded.
- At most 8 Gemini calls per button press (retries, model switches, lenient mode, format fixes and correction rounds included).
- No more "no Gemini API Key" text while a key is entered. Regenerating an upstream step asks first and then clears downstream steps, Step 5 and the sandbox result card; loading a demo file, the minimal example or demo mode also clears the old sandbox result.

## v5.2.0（2026-12-21）— 依第二輪試用回饋調整

### 呼叫穩定性
- Google 服務忙碌（503／429／529）、逾時或網路錯誤時自動重試 3 次（約 2、5、10 秒，加少量隨機），畫面顯示「服務忙碌，第 n 次重試…」，可取消。
- 重試仍失敗時，自動改用模型清單中的下一個模型（同一把金鑰），畫面顯示「○○ 忙碌，已改用 △△」，各步驟標示實際使用的模型；可在設定中關閉。金鑰無效、權限不足、請求格式錯誤不重試。
- 任何失敗、取消、重試都不會清空或覆寫畫面上已有的內容：新結果通過格式檢查後才寫入；失敗時保留上一次的結果並標示。自動修正的每一輪也一樣。新一次呼叫開始時先清掉這一步舊的錯誤訊息。
- Step 1 逾時改為可調（預設 120 秒），等待超過 30 秒時提示「影像較大或服務較慢」；照片上傳前先縮到長邊 1600 px。

### 行為樹產生與自動修正
- 程式自己算的建議抓取點會被自己的預檢判錯（薄物件時手指碰桌面）：修正抓取高度的算法，並把建議值改為「整棵樹先用預檢驗過」；各種形狀與尺寸窮舉測試，給出的建議值 100% 通過預檢，給不出時寫明原因。夾爪無法夾取的物件在 Step 1 就標示。
- 錯誤清單去重（托盤由底板＋四面壁組成，同一個問題曾重複列出）。
- `_scene` 一律由程式附上，不採用模型回傳的版本；修正迴圈中不改動場景。
- 「自訂預檢規則」的預設值不再要求行為樹格式中沒有的 CloseGripper 節點；提示詞說明行為樹只有 FindGraspPoint 一種動作節點。
- 兩輪修正仍失敗時，可按「改用程式計算的建議值重建行為樹」，標示「程式依幾何計算・非 AI 產生」。
- 策略步驟去重：同一物件同一動作只留一筆。

### 目標對照
- 沙盒 FAIL 或預檢未通過時，不再顯示目標全部達成（原因：各子句只看物件位置與碰觸，夾爪碰桌面不屬於任何子句）。
- 子目標分為達成、未達成、無法檢查三種；場景中找不到的東西、沙盒無法模擬的要求（例如「不可彎折」）列為無法檢查並計入分母，顯示「達成 a／未達成 b／無法檢查 c」。
- Step 2 要求模型逐條交代目標裡的每一項要求；模型漏掉的部分由程式列為無法檢查。
- 模型改寫使用者的要求時，Step 2 醒目顯示並需要按「接受這個改寫」才會繼續。
- 新增子目標類型 placed_on（放在方塊頂面上；放在托盤上視同放進托盤），預檢與沙盒都會判定。

### 其他
- E-Stop 啟動時一併停用展示模式、載入展示檔、載入範例、開啟沙盒與所有 AI 按鈕，解除後恢復。
- 載入展示檔開沙盒時，不再帶入上一輪的使用者目標。
- 沙盒的俯視、正視、側視依場景範圍與視窗比例自動縮放；目標文字條改為每 0.25 秒更新一次（原本每一幀都重算）。
- Step 1 提示詞補充：電纜等細長物也要列出、可分辨的容器蓋子獨立列出；結果旁顯示「本試用版以基本形狀代表物件」，物件名稱可直接修改。

---

## v5.2.0 (2026-12-21) — Second round of trial feedback (English summary)

- Automatic retries (3 times, about 2/5/10 s) for busy service, timeouts and network errors, then automatic switching to the next model in the list (can be turned off); the model actually used is shown. Failures, cancels and retries never clear existing content.
- Adjustable Step 1 timeout (default 120 s), a "slow service" hint after 30 s, and photos downscaled to 1600 px on the long side before upload.
- Program-computed grasp and drop points always pass the program's own pre-check (exhaustively tested); ungraspable objects are flagged in Step 1; duplicate errors removed; `_scene` is always attached by the program; the default custom rule no longer requires an unsupported CloseGripper node; a "rebuild from computed values" button after two failed fix rounds.
- Goals: never "all met" when the sandbox FAILs or the pre-check fails; three states (met / not met / cannot check), with missing objects and unsimulatable requirements counted; every requirement must be accounted for; reinterpretations need the user's approval; new placed_on check.
- E-Stop disables demos, loading, opening the sandbox and all AI buttons; demo files no longer show a previous goal; orthographic views fit the scene; lighter per-frame work in the sandbox.

---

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
