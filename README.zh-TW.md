# 流亡藍圖（PoE Crafting Blueprint）

![流亡藍圖](./public/og-image.jpg)

> **語言切換：** [English](./README.md) | 繁體中文
> **線上使用：** https://poeblueprint.com

一款專為 **《流亡黯道 2》（Path of Exile 2）** 打造的互動式做裝路線規劃器。選擇底材、物品等級、目標詞綴與允許使用的通貨機制後，瀏覽器內的馬可夫決策過程（MDP）求解器會計算出最佳做裝策略，並以心智圖方式呈現每一步的機率、分支情境與材料清單。

## 主要功能

- **完整裝備類別支援**：涵蓋武器、防具（支援護甲／閃避／護盾篩選）、副手、飾品與珠寶。
- **分階通貨與做裝機制**：
  - 基礎通貨（蛻變、增幅、富豪、崇高、混沌、無效），支援 **一般／高階／完美** 階級
  - **精髓**（低階／一般／高階／完美）
  - **預兆**
  - **破裂石**
  - **深淵揭示**（古老的顎骨、肋骨、鎖骨、保存良好的顱骨）
- **互動式路線心智圖**：清楚呈現每個做裝狀態、分支結果、命中機率、期望次數與材料總覽；在手機或窄螢幕（`<= 760px`）上會自動切換成易讀的條列檢視。
- **使用說明與常見問題**：`/faq/` 與 `/en/faq/` 說明操作方式、數字的準確度，以及還沒支援的功能。
- **跟著做模式（Follow-Along）**：實際在遊戲中點裝時，可直接點擊對應結果追蹤目前所處的步驟與最佳下一步。
- **可分享的計畫連結**：底材、物等、目標詞綴與機制限制都會即時同步到網址 `#` 片段中，可直接收藏；「複製連結」會換成短網址，服務無法使用時則複製完整連結。
- **儲存裝備與流派**：替裝備取名、歸到某個流派，存在自己的瀏覽器。整套可以用連結分享，也可以公開；**裝備庫**（`/items/`、`/en/items/`）能用流派、裝備名稱、詞綴或類別搜尋別人公開的裝備。改版後失效或有變的裝備，打開前就會標明。
- **純前端運算**：所有計算都在瀏覽器的 Web Worker 內完成，不需要帳號或 API 金鑰。伺服器端程式只處理短網址，以及玩家主動分享的裝備。

## 運作原理

每次調整條件時，背景的 Web Worker（`src/solver/solver.worker.ts`）會依序執行以下管線：

1. **詞綴池解析**（`src/data/loader.ts`）：結合 RePoE 資料集（`public/data/poe2-weapons.json`）、底材、物等與權重覆寫表，算出可出現的詞綴池。
2. **目標與轉移機率建構**（`src/rules/transitionEngine.ts`）：建立目標詞綴遮罩、詞綴群組阻擋關係與各動作的機率分佈。
3. **MDP 狀態圖展開**（`src/solver/mdpGraph.ts`）：透過 BFS 展開所有可達的抽象物品狀態（上限 150,000 個狀態）。
4. **最佳策略求解**（`src/solver/howardSolver.ts`）：以 Howard 策略迭代求解最小期望動作次數，並證明結果與最佳解的差距在 0.1% 以內。
5. **路線圖抽取**（`src/solver/routeMap.ts`）：將最佳策略整理成步驟、情境分支、機率與購物清單，再由前端用目前語言組成句子（`src/i18n/`）。

求解器的數學正確性由獨立實作於具體詞綴上的 **50,000 次蒙地卡羅模擬器**（`src/solver/monteCarlo.ts`）進行交叉驗證。

## 注意事項與限制

- **最佳化目標**：本工具最小化的是**期望動作次數（通貨使用次數）**，並非即時市集價格（不含物價資料）。
- **權重為社群估計值**：RePoE 資料僅提供詞綴是否可出現（`0`/`1`），實際出現權重來自**社群估計**（`src/data/weightOverlay.ts`），因此顯示的機率與期望次數僅供參考。
- **介面語言**：提供繁體中文（台服用語）與英文（英文版用語）。第一次開啟時依瀏覽器語言決定，之後可用上方按鈕切換，選好的裝備與跟做進度都會保留。

## 本機開發

需要 **Node.js 22+**（詳見 `.node-version`）。

```bash
# 安裝相依套件
npm install

# 啟動 Vite 開發伺服器
npm run dev

# 執行嚴格 TypeScript 型別檢查
npm run typecheck

# 執行完整測試（含 5 萬次蒙地卡羅回測，約 45 秒）
npm test

# 建置正式版（型別檢查 + Vite 打包至 dist/）
npm run build
```

### 更新遊戲資料

`public/data/poe2-weapons.json` 是由腳本從 RePoE 產出並納入版控的靜態資料。如需重新同步：

```bash
npm run sync-data
```

## 部署方式

本專案為純靜態單頁應用（SPA），可直接部署至 **Cloudflare Pages**，或任意靜態網站託管平台（沒有短網址，也不能分享整套）：

- **Build command**：`npm run build`
- **Build output directory**：`dist`
- **Node 版本**：`22`（已設定於 `.node-version`）
- **快取與安全標頭**：已設定於 `public/_headers`
- **短網址與分享**（選用；沒有設定時，「複製連結」會複製完整連結，裝備只能存在瀏覽器）：`functions/` 以 Pages Functions 執行，資料存在 D1。
  1. `npx wrangler d1 create poe-short-links`
  2. `npx wrangler d1 execute poe-short-links --remote --file functions/schema.sql`。之後的版本若改了這個檔案，部署前要再執行一次；它只會補上缺少的資料表，不會動到既有的短網址。
  3. 在 Pages 專案的 **Settings > Bindings** 新增 D1 binding，名稱為 `LINKS`，然後重新部署。
  4. 在自己的網域新增 WAF rate limiting rule，條件為 `http.request.uri.path in {"/s" "/s/" "/api/sets" "/api/sets/"}`，例如每個 IP 10 秒 20 次，避免有人用光 D1 的每日額度；短網址與分享共用這份額度。免費方案只有一條規則，如果現有的只涵蓋 `/s`，請直接修改它。玩家打字搜尋時，每秒最多送出約 3 個請求。`*.pages.dev` 無法套用這條規則，所以不會建立短網址，也不能分享。
  5. 要下架別人分享的內容時，從回報的連結取出 `?s=` 後面的代碼，執行下面的指令。原作者無法再用同一個連結公開。

     ```bash
     npx wrangler d1 execute poe-short-links --remote --command "DELETE FROM items WHERE set_id = (SELECT id FROM sets WHERE code = '<代碼>'); UPDATE sets SET visibility = 'removed', name = '', search = '' WHERE code = '<代碼>';"
     ```

GitHub Actions（`.github/workflows/ci.yml`）會在每次 push 與 Pull Request 時自動執行 `typecheck`、`test` 與 `build`。

## 技術棧

- **前端框架**：React 19、TypeScript 5.7、Vite 6
- **求解引擎**：自製 TypeScript MDP 求解器（ES Web Worker）
- **測試驗證**：Vitest + 獨立蒙地卡羅模擬回測
- **資料與圖示**：RePoE PoE2 資料與 poe2db.tw 參考

## 授權條款

本專案程式碼採用 [GNU General Public License v3.0（GPL-3.0）](./LICENSE) 授權條款釋出。

《流亡黯道 2》（Path of Exile 2）的遊戲資料、圖示與相關商標皆歸 Grinding Gear Games 所有。本專案為玩家自製工具，與 Grinding Gear Games 無任何官方合作或從屬關係。
