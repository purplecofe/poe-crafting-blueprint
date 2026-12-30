---
name: design-principles
description: "Empirically pruned durable design principles for poe-crafting-blueprint that delivered positive marginal lift over AGENTS.md in blind A/B evaluation. Each principle records what to prefer, what plausible alternatives were rejected, and PR/commit evidence. Use when changing cost optimization, upstream RePoE/poe2db sync logic, affix-limit derivation, or optional-mechanic/rune weight pools."
---

# Design Principles

經 Round-2 開放式盲測 A/B（`AGENTS.md` vs. `AGENTS.md + skill`）消融刪減後，僅保留真正帶來正向邊際增益（marginal lift > 0）且未被型別／Vitest／TLA+ 機械強制的判斷標準。其餘已由 `AGENTS.md` 飽和覆蓋或零增益的條目已移除（見當次評測紀錄；`AGENTS.md` 已涵蓋獨立 MC、`solveStaged`、不可換底零磚、`unread` 阻擋、雙語與短連結退回等規則）。

## D1 — 廣義線性成本優先於啟發式上限或禁低階通貨
- **要什麼：** 成本模式一律最佳化單一可加總的廣義成本（市價通貨 + 底材價 + 玩家時間 `seconds * DIVINE_PER_HOUR`），並對玩家分開顯示真實花費（`costV`）與操作次數（`stepV`）。
- **否決什麼：**
  - 只最小化通貨價格（`phys_bow_4` 丟掉 `45,583` 顆白底、點 `46,599` 手）。
  - 以「純看錢最便宜路線 +X%」作為工時上限（基準線本身不切實際；`B +50%` 仍丟 `20,838` 顆白底）。
  - 在成本模式硬禁一般／高階通貨（弄壞沒有高階通貨的類別，如珠寶無可達路線）。
  - 用任意固定重來罰金代替真實時間／底材定價。
  - 向玩家顯示混合了時間折算值的求解器目標 `V`。
- **證據來源：** PR `#71`（`76f4f2c`）、`src/data/effort.ts`、`bench/cost-balance/README.md`、`bench/cost-balance/results.json`。

## D2 — 結構性遊戲事實從原始上游欄位推導，並隔離選用機制的權重分桶
- **要什麼：**
  - 基底結構屬性（如前後綴上限偏移、有序 `spawnWeights` 排除）一律在 `scripts/sync-repoe-weapons.mjs` 從原始 RePoE stats（如 `local_maximum_prefixes_allowed_+` / `local_maximum_suffixes_allowed_+`）推導，並以 `poe2db.tw`／交易站一手資料核對，不憑 PoE1 記憶。
  - 新增選用機制或符文（即使與一般詞綴共用 `primaryGroup`）時，將 tier-decay 與權重估算分桶鍵改為 `(primaryGroup, runeId)` 隔離，確保開啟新機制絕不偏移既有一般詞綴機率。
- **否決什麼：**
  - 用正規表示式爬取已渲染的 `implicitEn`／`implicitZh` 顯示文字來推斷上限（曾漏掉 `Absent`、`Lament`、`Portent`、`Distorted` 4 條偏移項鍊）。
  - 另外維護平行的手工基底名單表，或直接手改產生檔 `public/data/poe2-weapons.json`。
  - 把符文／選用機制詞綴混入一般詞綴的 tier-decay 分桶（靜默改變無關詞綴的骰出權重）。
- **證據來源：** PR `#20`（`061365a`）、PR `#50`（`2a7cb16`）、PR `#58`（`cd89e7a`）、PR `#70`（`236c5a4`）。
