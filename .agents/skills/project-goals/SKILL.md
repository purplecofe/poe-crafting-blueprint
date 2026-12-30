---
name: project-goals
description: "Quantified quality goals, conflict priority order, verified baselines (with commit SHA and reproducible commands), validation thresholds, and explicit unmeasured gaps across the five subsystems of poe-crafting-blueprint. Use when scoping features, prioritizing tradeoffs, auditing regressions, or evaluating proposed optimizations."
---

# Project Goals

量化目標、衝突優先序與實測現況。每項數字皆標註【實測】（含 commit SHA 與可重跑指令）或【未測假設／缺口】；優先序與預設產品取捨已由使用者確認定稿（`2026-12-30`）。

## 衝突時的優先序（已定稿）

當兩個子系統互相拉扯時，依下列順序取捨：

1. **求解器正確性與收斂**（錯誤路線或假機率會直接讓玩家燒光通貨）
2. **資料與遊戲規則真實性**（模型算錯規則時，再準的 MDP 也是在解錯題）
3. **成本與路線合理性**（真實可用 > 極端省錢但要丟上萬白底）
4. **前端互動與分享體驗**（不閃屏、不掉狀態、不覆蓋跟做中路線、壞掉可降級）
5. **效能與記憶體／延遲**（用草稿與背景精算吸收延遲，而非永久犧牲正確性）

---

## 1. 求解器正確性與收斂

- **可量化指標與門檻：**
  - 建圖與求解硬不變量：`probErrorCount = 0`、`nanCount = 0`、`converged = true`（相對最佳下界 `gap <= 0.1%`）
  - 獨立具體物品模擬（`runConcreteMonteCarlo`）：`missingPolicyHits = 0`、`timeoutCount = 0`；既有目標差距 `< 5%`，新增／多池／符文／高雜詞目標 `< 3%`（`tests/solver-and-mc.test.ts`）
  - 獨立無共享評估器（`tests/policy-check.ts`）：高難度歷史錯誤目標 `|expectedSteps / real.steps - 1| < 1e-3`、`real.steps / lowerBound - 1 < 1.1e-3`（`tests/solver-accuracy.test.ts`）
  - 不可換底目標（`canRestart = false`）：死局機率必須嚴格為 `0`
- **實測現況【實測】：**
  - Commit `76f4f2c`：
    - `npx vitest run --config .agents/skills/verify-mdp-invariants/vitest.verify.config.ts` → **29/29 passed**（40.25 s；涵蓋 `STEP_IDS` 全覆蓋與逐項關閉單一通貨）
    - `npm test` → **15/15 files, 255/255 passed**（187.87 s，含 44 條 50k MC `stdout` 記錄：`miss=0`、`timeouts=0` 全數達成）
    - 最差標準終局 50k MC 差距：`endgame_bow_6` `4.42%`、`boots_es_eva_4` `-3.14%`、`penumbra_amulet_junk_3` `-1.48%`；`serle_7_target_3p4s_essence` `-0.23%`（`67,804` states）
    - 低物等已知差距（含預兆）：`pool_helmet_ilvl36_res2` `5.01%`、`pool_helmet_ilvl37_res3` `5.89%`（關掉預兆後 `ilvl36` 為 `-0.25%`）
  - Commit `b64e6aa`（歷史隨機抽樣，`bench/state-cap/REPORT.md`）：`hunt` 300 題與 `fresh` 600 題 → 0 錯誤、0 卡死、0 題誤差 > 0.1%（最壞 `gap` `0.096%`）
- **【未測假設／缺口】：**
  - Issue `#69` R2-P1b：`Shrouded Mail` 藍裝開局 + `any_res ×3` + `Perfect Essence of Ruin` + `DefencesPercent`，4,000 次模擬出現 687 筆卡死（待獨立排查）
  - Issue `#69` R2-P2：低物等（36–59）與 `Gloam`/`Tenebrous Ring` 搭配 `AllResistances` + `Omen of Whittling` 存在 5–15% 模擬差距（目前靠前端 `refineSteps` 校正顯示數值）
  - UI 尚未呈現 `converged: false` 狀態（PR `#25`：866 題未觸發；已確認維持現狀，暫不新增提示）
  - PR `#74` 合併死局後，尚未重跑 `bench/state-cap/` 全底子 `search`/`hunt`/`fresh`

## 2. 效能與記憶體／延遲

- **可量化指標與門檻：**
  - 記憶體保險絲：`MAX_STATES = 150,000`（`src/solver/mdpGraph.ts`）
  - 延遲與背景時間預算（`src/solver/stagedSolve.ts`、`src/App.tsx`、`src/solver/solver.worker.ts`）：
    - `DRAFT_AFTER_MS = 3,000`（建圖逾 3 s 先出簡化草稿，繼續背景精算）
    - `SOLVE_TIMEOUT_MS = 30,000`（黃裝起點 `RARE_TIMEOUT_MS = 90,000`）
    - `IMPROVE_TIMEOUT_MS = 180,000`（僅適用於已有草稿後的精算）
    - `REFINE_BUDGET_MS = 60,000`、`WORKER_IDLE_MS = 60,000`
  - 已確認維持現狀：保留建圖逾 3 s 先給無削切之兆草稿、背景精算完整版，暫不新增停用選項或提早止損
- **實測現況【實測】：**
  - Commit `60bc2c2`（macOS Apple M5、32 GB RAM、Chrome 159、production worker，`bench/state-cap/REPORT.md`）：
    - `FourRingLake2` 雙池 + 深淵（`142,266` 狀態 / `30,620,733` 轉移）：建圖 `5.76 s` / 求解 `3.17 s` / `routeMap` `0.17 s`，總耗時中位數 **`9.03 s`**（最大 `9.12 s`），取樣峰值 renderer RSS **`2,926 MB`**
    - `FourBodyDex10Endgame` `50,145` 狀態：中位數 `5.29 s`，RSS `1,367 MB`
  - Commit `b64e6aa`（Windows Ryzen 7 9800X3D、Chrome 159，`bench/state-cap/REPORT.md`）：
    - 當時最大合法目標 `FourShieldStrInt7Endgame`（`60,395` 狀態）：一般 `4.1 s` / 4× CPU 限速 `22.0 s`，峰值工作集 `1,160 MB`；`hunt` 300 題於 30 s 門檻一般 `0/300` 超時、4× 限速 `1/300` 超時
  - Commit `860936a`（雲端容器 4 核、Node v22.24.0，單次比較用）：
    - 神聖長劍 3P+4S（`68,020` 狀態 / `20.3M` 轉移）：求解 `46.9 s → 6.8 s`、`routeMap` `99.3 s → 12–13 s`
    - 9 組隨機 3P+4S：簡化草稿 `11–15 s` 出現，完整版 `23–47 s` 出現
  - 重跑指令：`bench/state-cap/REPORT.md` 內之 `bundle.mjs`、`measure.mjs`、`memory.mjs`、`verify-ui.mjs`
- **【未測假設／缺口】：**
  - `150,000` 狀態上限尚未在實機手機或 4× CPU 限速環境實測
  - 背景精算期間同時持有草稿與完整兩張圖的**雙圖併存峰值 RSS** 未實測（PR `#76`）
  - 狀態數無法單獨保證總耗時（如 `Talisman7Endgame` 僅 `6,170` 狀態但 `routeMap` 曾佔 `4.61 s`）
  - 記憶體公式 `162.0 + 5.1 × 千狀態 + 70.0 × 百萬轉移` MB 為 `b64e6aa` Windows 擬合值【擬合】，未對 150k / 30M 轉移重新校準

## 3. 成本與路線合理性

- **可量化指標與門檻（`tests/balanced-routes.test.ts`）：**
  - 平衡模式（`balanced`, `30 div/h`）不得靠狂丟白底省錢：`phys_bow_4` `< 300` 白底 / `< 900` 手；`bow_easy_2` `< 180` / `< 620`；`jewel_3` `< 30` / `< 340`；`boots_3` `< 40` / `< 65`
  - 模式單調性：`thrifty <= balanced <= fast`（花費）、反序（預估工時），且 `steps` 模式手數最小
  - 備料守恆：`sum(count * price) / expectedCost ≈ 1.0000`（`toBeCloseTo(1, 4)`）
  - 獨立模擬一致性：`refineSteps`（金錢）與 `runConcreteMonteCarlo`（手數）誤差 `< 2%`
  - 對照退化保護：驗證純看錢（無時間成本）時 `phys_bow_4` 必超過 `10,000` 白底
- **實測現況【實測】：**
  - Commit `76f4f2c`（`bench/cost-balance/prices.json` 快照 `2026-12-29`、`bench/cost-balance/results.json`）：
    - `phys_bow_4`：純看錢 `72.0 Div / 46,599 手 / 45,583 白底 / 318 h` → `thrifty (10 div/h)` `283.2 Div / 1,297 手 / 1,045 白底` → **`balanced (30 div/h)` `409.9 Div / 447 手 / 155 白底 / 1.48 h`** → `steps` `879.9 Div / 156 手 / 20 白底`
    - 價格 ±30% 敏感度（`results.json`）：保留舊路線的最大後悔成本在 `40 div/h` ≤ `11%`、`10 div/h` ≤ `18%`（排除最大 2 題）
  - 重跑指令：`npx vitest run tests/balanced-routes.test.ts` 與 `bench/cost-balance/README.md` 內 `esbuild` 指令
- **【未測假設／缺口】：**
  - **`SECONDS_PER_USE = 5`、`SECONDS_PER_BASE = 20`、`DIVINE_PER_HOUR = {10, 30, 80}` 與預設 `DEFAULT_BASE_PRICE = 1 Ex` 皆為未實測假設**（`src/data/effort.ts`、`bench/cost-balance/README.md`；已確認維持現值，不開放自填 Divine/h 或重測計時）
  - `holdout_amulet` 路線與公開攻略分歧（模型幾乎每顆都點富豪，攻略直接丟掉沒中關鍵詞的底子），原因未解
  - `holdout_*` 在選定預設值前已被查看，非嚴格盲保留組

## 4. 資料與遊戲規則真實性

- **可量化指標與門檻（`tests/data-and-rules.test.ts`、`tests/i18n.test.ts`、`tests/prices.test.ts`）：**
  - `public/data/poe2-weapons.json` 須來自即時 RePoE 同步（`fromCache: undefined`）
  - 雙語與資源完整性：所有基底、詞綴、通貨、符文皆具 EN/ZH 與圖示，0 漏譯、0 CJK 外洩至英文或 solver、0 原始 `[x,y]` 括號或未解析英文統計字
  - 有序 `spawnWeights` 排除、基底 `affixLimitShift`（13 個偏移基底）、多語效果段數一致
  - 131 項可報價消耗品無重複（含 7 顆扭曲符文）
- **實測現況【實測】：**
  - Commit `76f4f2c`：`public/data/poe2-weapons.json` → `schemaVersion: 2.0`、`gameVersion: 1.0.1.2.2`、`upstreamUpdatedAt: 2026-12-28T06:40:29.000Z`、`fromCache: undefined`、28 類別、962 基底、2,281 詞綴、7 符文、174 通貨（`tests/data-and-rules.test.ts` 與 `tests/i18n.test.ts` 全數通過）
  - 重跑指令：`npm run sync-data`（檢查 `Source:` 行避免吃到舊快取）與 `npx vitest run tests/data-and-rules.test.ts tests/i18n.test.ts tests/prices.test.ts`
- **【未測假設／缺口】：**
  - 詞綴權重（`src/data/weightOverlay.ts`）與深淵揭示占比（`DESECRATED_SLOT_SHARE = 0.45`）為社群估算，非官方 GGG 數字
  - `RARE_ONLY_BASES`、`MIN_RARITY_BY_CLASS`、`MAX_RUNE_SOCKETS_BY_CLASS`、`WEAPON_ESSENCES` 為人工維護表
  - 實機台／國際服 `(rune)` 剪貼簿文字與插槽上限未實機核對（Issue `#69`）
  - 聖化裝備不可製作尚未在 poe2db 確認（PR `#60`）；Genesis Tree 詞綴不可骰出是由 spawn tags 推論
  - **確認不做（Intentional Non-Goals）：** 點金石（`Orb of Alchemy`，依實證試跑後決議不做），以及既有 FAQ 不做項（一般符文／靈魂核心／品質、瓦爾汙染、神聖石數值重骰）。
  - **暫緩（Deferred）：** `Astrid's Creativity`、4 顆 `Aldur` 元素轉換符文、桑古爾精髓、液態蔑視、畸變的鎖骨（異界詞綴）等（見 FAQ `missing` 表與 Issue `#69`）。

## 5. 前端互動與分享體驗

- **可量化指標與門檻：**
  - 首屏與鏡頭（`scripts/check-loading.mjs`）：快網路 0 幀閃現藍圖（400 ms 延遲；錯誤/慢速/404 0 ms 立即顯示）；鏡頭初始位移 `< 1 px` 且無滑動動畫；`reduced-motion` 無繪圖動畫
  - 並發生命週期與歷史紀錄（TLA+）：`PlannerLifecycle` 8 條不變量與 `UndoHistory` 4 條不變量 0 違規
  - 短連結（`tests/short-link.test.ts`）：`3 s` 超時或錯誤自動退回完整連結；非主網域（`*.pages.dev`）回 `403`；只收合法 `PLAN` fragment
  - 卡片消歧：`ambiguousLowJunk(map) = []`（`tests/route-map.test.ts`）；說明頁 `/faq/` 0 筆 1.3 MB 資料下載
- **實測現況【實測】：**
  - Commit `76f4f2c`（`.agents/skills/verify-planner-lifecycle/scripts/check.sh`）：`PlannerLifecycle` 2,948 states / 300 distinct（0 errors）；`UndoHistory` 6,546 states / 1,260 distinct（0 errors）
  - Commit `227cdc2` / `8449feb` / `66bbe54`（PR 記錄）：`npm run check:loading` 26/26 passed（快網路藍圖 `0 ms`、鏡頭位移 `0 px`）；1,200 筆取樣短連結本機往返通過
- **【未測假設／缺口】：**
  - `npm run check:loading` **未納入 CI**（`.github/workflows/ci.yml` 僅跑 `typecheck`/`test`/`build`），在英文語系會崩潰（PR `#63`），且印出 `All passed` 後行程未自動結束（Issue `#69` R3-P1）
  - `PlannerLifecycle.tla` 尚未建模 `RESOLVE` worker 複用（60 s 閒置重解）與 `RETRYING`
  - 1024×768 / 800×600 視窗下「黃裝」按鈕可能超出右緣需橫向拖曳（PR `#63`）
  - Safari、Firefox 與實機手機多數互動未實測
