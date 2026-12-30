---
name: empirical-research
description: "Structured empirical research workflow for evaluating new PoE2 crafting mechanics, solver ideas, UI/cost changes, or open assumptions in poe-crafting-blueprint. Grounds every proposal in design-principles, project-goals, primary game/market sources, and the cheapest falsifying prototype, outputting an evidence-tagged verdict (做 / 改方向 / 否決)."
---

# Empirical Research Workflow

收到新需求、新機制或未驗證假設時，禁止只靠推理下結論。依序執行四步驟，用**最便宜的否證實驗**決定做、改方向或否決。

## 1. 對照原則與目標（先寫否證條件）

在寫任何程式碼前，先列 4 行：
1. **假設：** 這個改動預期改善哪個玩家問題或指標？
2. **受影響子系統：** 對照 `project-goals` 的 5 個子系統與暫定優先序，哪個受益、哪個可能受害（狀態數、耗時、模擬差距、UI 複雜度）？
3. **原則檢查：** 是否碰觸 `design-principles`（廣義成本、原始統計推導與權重分桶隔離）或 `AGENTS.md` 硬紅線（獨立驗證、等價壓縮、不猜輸入、不可換底零磚率、一手資料）？
4. **否證門檻（Kill Criteria）：** 看到什麼具體數據就直接否決或改方向？（例如：狀態數 > `150,000`、最優策略在真實價格下從未選用、EV 改善 < `1%`、或 50k MC 差距惡化 > `3%`）

## 2. 一手資料查證（禁止憑 PoE1 記憶）

依需求類型查核原始來源，並記錄查詢版本／快照日期：

- **遊戲機制、詞綴、插槽、預兆：**
  - 本機已同步資料：`public/data/poe2-weapons.json`（先確認 `gameVersion`、`upstreamUpdatedAt`、`fromCache`）
  - 上游原始資料：RePoE（`https://repoe-fork.github.io/poe2/`）與 `poe2db.tw/us`、`/tw/`（雙語名詞須直接取自來源，不手譯）
  - 掉落稀有度（如僅黃裝基底）：實際交易站篩選與 `isRareOnlyBase` 檢查（不可拿僅黃裝基底測白底通貨）
- **市價與經濟分布：** `bench/cost-balance/prices.json` 或即時 `poe.ninja`（`fetchNinjaSnapshot`），保留快照日期
- **既有基準與量測腳本：** `bench/state-cap/`、`bench/cost-balance/`、`tests/policy-check.ts`、`runConcreteMonteCarlo`

## 3. 最便宜的否證原型（Cheapest Falsifying Prototype）

**不改 `src/` 正式碼。** 在隔離目錄（如對話 scratch 或 `/tmp`）寫最小可重跑腳本（用 `esbuild --bundle --platform=node --format=esm` 直接引用既有 `resolveWeaponPool`、`resolveGoalContext`、`buildMdpGraph`、`solveMdp`、`costModelFor`；成本模式必須重用 `solveRoute.ts` 或 `buildActionCostFn` + `withTime`，不可只呼叫 `buildActionCostFn`）：

- **專門設計用來打臉假設的案例：** 包含高價終局、低價過渡、無預兆／低階通貨限制、以及已知邊界基底（偏移上限、珠寶、不可換底）。
- **最小輸出指標：**
  1. 狀態數與轉移數變化（評估記憶體保險絲風險）
  2. 最優策略是否實際選用該新動作／規則（選用率）
  3. 相對基準的實質差異：`expectedSteps`、花費（Divine）、白底數、工時、廣義目標 `V`（**同時測 `steps` / `thrifty` / `balanced` / `fast` / 純看錢**，避免單一模式誤判）
  4. 若涉及機率／近似修正：用獨立 `runConcreteMonteCarlo` 或 `tests/policy-check.ts` 驗證偏差與是否卡死
- 若原型已被最便宜案例否證，直接停在這裡寫結論，不擴建完整原型。

## 4. 證據標記與結論輸出

每條數據與關鍵事實必須標註來源等級（不可混寫）：
- **【實測】** 直接跑腳本／測試／查詢一手來源得到的數值，附 **commit SHA、快照日期與可重跑指令**
- **【擬合】** 由迴歸、敏感度或外推推算的數值（寫明樣本範圍與殘差）
- **【推測】** 未直接量測的假設或遊戲內尚未實證的推論（列入後續驗證清單）

固定輸出三段結尾：
1. **裁決：`做` / `改方向` / `否決`**（一句話理由 + 關鍵數據）
2. **觸發的否證條件或剩餘風險**（若有 `【推測】` 未解，明確列出該怎麼低成本驗證）
3. **交給使用者拍板的產品取捨**（實驗無法代決的偏好／優先序／預設值，列成明確選項與建議）
