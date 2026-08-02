# Cloudflare Free 部署指南

本專案的正式部署目標是 Cloudflare Workers Free；匿名追蹤資料使用 Neon Free。部署不得新增付費綁定、線上生成服務或自動升級方案。

## 部署前檢查

確認本機版本與登入狀態：

```bash
node --version
npm --version
npx wrangler --version
npx wrangler whoami
```

`whoami` 若出現認證錯誤，立即停止部署並重新登入：

```bash
npx wrangler login
```

不要重試失敗的部署來猜測認證狀態，也不要把 Cloudflare 存取權杖貼進聊天、終端紀錄、文件或 Git。

確認 Cloudflare 帳號使用 Workers Free，Neon 專案使用 Free。正式發布前重新核對：

- [Cloudflare Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Workers 計價](https://developers.cloudflare.com/workers/platform/pricing/)
- [Neon 官方方案](https://neon.com/pricing)

截至 2026-07-29，Cloudflare Workers Free 的主要界線是每日 100,000 次請求、每次 HTTP 請求 10 ms CPU、128 MB 記憶體、gzip 後 3 MB Worker。最近一次本機 dry-run 的 gzip 套件約 1.14 MB。套件大小通過不代表正式 CPU 一定通過；部署後仍須監看 Metrics。

## 正式設定

`wrangler.jsonc` 已設定：

- Worker 名稱：`parent-teacher-navigator`
- OpenNext 自訂 Worker 入口：`custom-worker.ts`；其 `fetch` 交回 `.open-next/worker.js`
- 每日 Cron Trigger：`17 18 * * *`（18:17 UTC，台灣時間隔日 02:17）
- Workers Static Assets：`.open-next/assets`
- Node.js compatibility
- `DEPLOYMENT_PLATFORM=cloudflare`

入口寫法依 [OpenNext Custom Worker 官方文件](https://opennext.js.org/cloudflare/howtos/custom-worker)重用產生的 `fetch` handler，再加入 `scheduled` handler；排程由 [Cloudflare Cron Triggers 官方設定](https://developers.cloudflare.com/workers/configuration/cron-triggers/)中的 `triggers.crons` 管理。

兩個敏感值必須以 Worker secret 設定，不得寫入 `wrangler.jsonc`：

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put RATE_LIMIT_PEPPER
```

這兩個指令會互動式要求輸入值。`DATABASE_URL` 指向已確認的 Neon Free 正式資料庫；`RATE_LIMIT_PEPPER` 使用獨立、高熵的伺服器祕密。不要把值放在命令列參數、README、Issue 或 commit。

只查看 secret 名稱、不輸出值：

```bash
npx wrangler secret list --format json
```

本專案已用 Wrangler 4.115.0 的 `npx wrangler secret put --help` 與 `secret list --help` 核對以上命令。

## 資料庫遷移

先在明確指定的環境提供 `DATABASE_URL`，再執行：

```bash
npx dotenv -e .env.local -- node scripts/migrate.mjs
```

此命令使用已安裝的 dotenv CLI 載入未追蹤的 `.env.local`，不會主動回顯其中的值。遷移程式會在交易內套用 `db/schema.sql`，然後核對 schema version 3 的資料表、欄位、限制、保存期限函式與索引。執行前要確認 `DATABASE_URL` 指向精確的 Neon Free 正式資料庫，並確認已有可用的備份或復原方式；不要在不確定資料庫目標時執行。

schema v3 的保存政策只刪除完成滿 30 天的匿名事件，接著刪除建立超過 30 天且已無事件的空工作區。非完成事件不會被期限清理。此清理在單一資料庫函式呼叫內依序執行，可安全重跑。

## 建置與驗收

```bash
npm ci
npm run verify
npm run cf:build
npm run cf:dry-run
```

`npm run cf:dry-run` 會透過 Wrangler 做實際打包但不發布，並輸出 gzip 大小。若結果超過 Free 方案 3 MB，發布者必須停止，不得執行正式部署。

接著依序執行瀏覽器測試：

```bash
npx playwright install chromium
npm run test:e2e -- --project=phone-360 --project=phone-390
npm run test:e2e -- --project=tablet-768
npm run test:e2e -- --project=desktop-1280
```

手機測試若失敗，先修正並重跑，不要跳到平板或桌機。

需要先在本機預覽 Cloudflare 產物時：

```bash
npm run preview
```

此命令會使用 `http://localhost:8799` 並持續執行，按 `Ctrl+C` 結束。

## 安全部署閘門

所有 build、dry-run、preview、deploy 命令由 `scripts/safe-build.mjs` 統一執行。它會：

- 以 worktree 專用鎖避免多個建置同時互相覆寫；
- 建置期間把 `.env.local` 暫時移開，建置完成後復原；
- 只把必要的非機密環境帶入建置；
- 掃描 `.next`、`.open-next` 與 dry-run 產物是否含本機祕密值；
- 一旦偵測到祕密外洩就刪除生成產物並失敗；
- deploy 前以 `secret list --format json` 只核對 `DATABASE_URL` 與 `RATE_LIMIT_PEPPER` 名稱都存在，缺少任何一個就停止。

若看到「A safe build is already running」，先等待該程序完成。若看到要求人工檢查 stale lock 的訊息：

1. 確認同一 worktree 沒有 `safe-build.mjs`、Next、OpenNext 或 Wrangler 建置／部署程序。
2. 讀取專案根目錄的 `.safe-build.lock`，核對其中 PID 已不存在。
3. 只把這一個精確的 `.safe-build.lock` 移到旁邊留存，不要刪除其他 `.next` lock、環境檔或廣泛清理目錄。
4. 再重跑原命令。

鎖的設計是 fail-closed；不要因趕時間就隨意刪鎖。

## 正式發布

確認兩個 secret 名稱都存在且所有測試通過後：

```bash
npm run deploy
```

此命令會重新以 OpenNext 建置、掃描祕密、執行 names-only secret preflight，最後才呼叫 `wrangler deploy`。保存 Wrangler 回報的版本 ID 與正式 `workers.dev` 或自訂網域網址，並核對 GitHub 公開儲存庫的發布 commit 與本機候選 commit。

正式驗收順序：

1. 手機 360×800 完成全流程。
2. 手機 390×844 完成全流程與個資阻擋。
3. 平板 768×1024、1024×1366。
4. 桌機 1280×800、1440×900，以鍵盤完成。
5. 檢查 `/api/events` 只有匿名欄位；Neon 不含測試案例文字。
6. 確認 Service Worker 不快取 `/api/`。
7. 以 cache-busting query 重新載入並確認可見版本。

## 零成本守門

- 保存期限使用同一個 Worker 的一個原生 Cron Trigger，不使用 KV、D1、R2、Queues、Durable Objects、Workflows、AI 或其他付費 binding。
- 不加入付費 Workers、付費 Neon、生成服務、儲存服務或其他付費 binding。
- 不設定自動升級付費方案。
- 若 Workers 接近 100,000 requests/day、出現 CPU 超限或 Neon 接近 Free 額度，先停止匿名同步或暫停 Worker，再分析與優化。
- 不以升級付費方案作為自動處置。
- 每次發布前重新查官方額度，因平台方案可能變動。

## 相依套件警告

截至 2026-07-29：

- `npm audit`：16 high。
- `npm audit --omit=dev`：9 high。
- 生產清單牽涉 OpenNext Cloudflare → OpenNext AWS → minifier/glob/minimatch，以及 Next.js → PostCSS／Sharp。
- `npm audit fix --force` 建議降級到不相容的 Next.js 14.2.35、OpenNext Cloudflare 0.2.1，並改動 ESLint 主版本，因此不得直接套用。

發布者必須在每次部署前重新檢查官方修補、鎖檔解析版本、相依鏈與功能可達性。若風險無法接受，就停止發布，不得把 high 警告描述成「只有開發工具所以沒關係」。
