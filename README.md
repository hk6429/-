# 親師導航員

親師導航員是給台灣國中導師使用的親師溝通工作流。它協助老師先把可觀察事實與推測分開，產生三種本機溝通草稿，記下聯絡結果與追蹤日期。敏感案件內容留在老師的瀏覽器；只有老師主動啟用匿名同步後，雲端才會收到不含內文的追蹤中繼資料。

正式網站：[https://parent-teacher-navigator.hk6429.workers.dev](https://parent-teacher-navigator.hk6429.workers.dev)

本專案的介面驗收順序固定為：

1. 手機：主要介面與完整流程。
2. 平板：保留相同步驟，善用較寬空間。
3. 桌機／筆電：最後適配，支援全鍵盤操作。

## 可以做什麼

- 依「事實 → 溝通目標 → 匿名預覽 → 草稿 → 聯絡結果與追蹤」完成一次紀錄。
- 在瀏覽器 IndexedDB 以 AES-GCM 加密保存敏感案件內容；只有排序與查找所需的本機索引維持明文。
- 先通過個資偵測與人工確認，才能進入草稿步驟。
- 完全在本機產生溫和版、直接版、協作版三種草稿；產生草稿時外部網路呼叫數為 `0`。
- 預設不連線；可選擇只存本機，或主動啟用匿名同步。
- 啟用後可離線編輯並保留匿名同步佇列，連線恢復後再送出。
- 可用獨立備份檔密碼匯出全部案件，並在新裝置設定頁或首頁驗證後復原。
- 安裝成 PWA 使用。

## 不會做什麼

- 不替老師判斷學生、家長或責任歸屬。
- 不會自動傳送 LINE、電子郵件或訊息給家長。
- 不使用線上生成服務，也沒有模型金鑰或付費生成服務綁定。
- 不把姓名、聯絡方式、事件內文、家長回應、雙方約定或草稿同步到雲端。
- 本機加密不能防止已解鎖裝置上的惡意程式、瀏覽器擴充功能、旁觀者或使用者主動複製資料。

所有草稿都只是句型起點。教師必須逐字核對事實、稱謂與語氣，修改後才能使用。

## 資料邊界

| 資料                                                             | 儲存位置                                      | 保護方式／用途                                                                               |
| ---------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 學生與家長姓名、可觀察事實、教師感受、推測、待確認事項           | 本機 IndexedDB                                | 以裝置密語衍生金鑰後使用 AES-256-GCM 加密                                                    |
| 溝通方式、溝通目的、合作行動、三版草稿、選定草稿                 | 本機 IndexedDB                                | 同一加密案件封套                                                                             |
| 家長回應、雙方約定、下一步行動                                   | 本機 IndexedDB                                | 同一加密案件封套                                                                             |
| `localId`                                                        | 本機 IndexedDB 明文索引                       | 只用於尋找加密封套；狀態與追蹤日期都在加密內容內                                             |
| 匿名同步偏好                                                     | 本機 `localStorage`                           | 版本化保存 `local-only` 或 `enabled`；未選擇時不記錄同意                                     |
| 工作區權杖                                                       | 本機 `localStorage`                           | 加密後保存；伺服器只保存不可逆雜湊                                                           |
| `eventId`、`category`、`status`、`followUpAt`、`clientUpdatedAt` | Neon Postgres Free                            | 匿名追蹤與跨連線同步；不含案件文字                                                           |
| 工作區雜湊、伺服器時間戳                                         | Neon Postgres Free                            | 驗證匿名工作區及維護紀錄                                                                     |
| `workspace_hash`、`window_start`、`request_count`                | Neon Postgres Free 的 `rate_limits` 表        | 限制每個匿名工作區每 UTC 小時最多 120 次事件 API 請求，沒有自由文字                          |
| `source_hash`、`scope`、`window_start`、`request_count`          | Neon Postgres Free 的 `source_rate_limits` 表 | 目前用於限制建立工作區的頻率；來源位址以伺服器祕密做 HMAC 後才儲存，`scope` 是程式控制的標籤 |
| `version`、`applied_at`                                          | Neon Postgres Free 的 `schema_migrations` 表  | 記錄資料庫結構版本與套用時間，沒有案件內容                                                   |

匿名事件標記為完成後，完成滿 30 天會由每日排程自動刪除；非完成事件不會被這項期限刪除。事件清除後，建立也已超過 30 天且完全沒有事件的空工作區才會一併移除。

新裝置完成密碼設定後預設為未決定，在老師按下「啟用匿名同步」前不會呼叫 `/api/**`，也不會建立工作區。老師可選「只存這台裝置（建議先用）」，之後仍能在首頁啟用或停用。首次啟用不會回填先前只存在本機的事件；停用會保留加密權杖與既有待送佇列，但阻止新的同步請求，重新啟用後才恢復。從舊版升級且已存在有效加密工作區權杖的瀏覽器，會維持原本已啟用的行為。

完整威脅模型、刪除與復原限制見 [隱私與安全說明](docs/privacy.md)。

## 本機開發

需求：

- Node.js `>=20.9.0`
- npm

```bash
npm ci
npm run dev
```

開啟 `http://localhost:3000`。正式資料庫與部署使用以下變數名稱；不要把值提交到 Git：

| 名稱                  | 用途                                                 |
| --------------------- | ---------------------------------------------------- |
| `DATABASE_URL`        | Neon Postgres 連線字串                               |
| `RATE_LIMIT_PEPPER`   | 將可信來源位址轉為限流雜湊的伺服器祕密               |
| `DEPLOYMENT_PLATFORM` | 正式環境固定為 `cloudflare`；`wrangler.jsonc` 已設定 |

本機若需連接測試資料庫，可把前兩項放在未追蹤的 `.env.local`。任何需要 OAuth 或存取權杖的操作，先確認目前登入狀態；認證失敗就重新登入，不要反覆重試，也不要把權杖貼進終端輸出、文件、Issue 或 commit。

資料庫結構：

```bash
npm run typecheck
npx dotenv -e .env.local -- node scripts/migrate.mjs
```

此命令由 dotenv CLI 載入未追蹤的 `.env.local`，不會主動回顯其中的值。遷移程式會在單一交易中套用並逐項驗證資料表、欄位、主鍵、外鍵、限制、索引及版本。執行前必須確認 `DATABASE_URL` 指向精確的目標資料庫，並確認已有可用的備份或復原方式；不要對無法確認的資料庫執行。

## 驗證

```bash
npm run verify
npm run cf:build
npm run cf:dry-run
```

`npm run verify` 依序執行 lint、TypeScript 型別檢查、單元／元件測試與 Next.js production build。

瀏覽器驗收必須依裝置優先順序執行；手機失敗時，不應繼續把平板或桌機結果當成發布通過：

```bash
npx playwright install chromium
npm run test:e2e -- --project=phone-360 --project=phone-390
npm run test:e2e -- --project=tablet-768
npm run test:e2e -- --project=desktop-1280
```

測試專案實際涵蓋手機 360×800、390×844；平板 768×1024、1024×1366；桌機 1280×800、1440×900。

## PWA 安裝

先用瀏覽器開啟 HTTPS 正式網址：

- iPhone／iPad Safari：分享 →「加入主畫面」。
- Android Chrome：瀏覽器選單 →「安裝應用程式」或「加到主畫面」。
- 桌面 Chrome／Edge：網址列的安裝圖示。

PWA 快取離線殼層與靜態資產；`/api/` 請求明確採網路直連且不進 Service Worker 快取。離線時敏感案件仍可在已安裝裝置上編輯，匿名變更會等待網路恢復。

## 零成本正式架構

- 應用程式：Cloudflare Workers Free 與 Workers Static Assets。
- 自動清理：同一個 Cloudflare Worker 的一個每日 Cron Trigger，不使用額外儲存或運算 binding。
- 匿名資料庫：Neon Free。
- 草稿：瀏覽器內的固定規則句型器，不連線、不計費；發布不變量為 `AI_NETWORK_CALLS=0`。
- 付費綁定：無。

截至 2026-07-29，[Cloudflare 官方限制](https://developers.cloudflare.com/workers/platform/limits/)列出的 Free 額度包括每日 100,000 次請求、每次 HTTP 請求 10 ms CPU、128 MB 記憶體與 gzip 後 3 MB Worker。最近一次 dry-run 的 Worker gzip 約 1.14 MB。這只證明套件大小符合限制；本機建置無法保證正式流量下的 CPU 用量。正式環境需監看 Workers Metrics。若接近或超過免費額度，先停用匿名同步或優化程式，不自動升級付費方案。

Neon 額度可能調整，因此不在程式文件硬寫配額數字；部署前請重新核對 [Neon 官方 Free 方案](https://neon.com/pricing)。本專案只應維持在 Free 方案。

詳細步驟見 [Cloudflare Free 部署指南](docs/deployment-cloudflare.md)。

## 已知限制與相依套件風險

- 介面支援二次確認後永久刪除單筆事件，也提供「只清除這台裝置」與「刪除雲端與這台裝置的全部資料」兩條明確路徑；後者須在線並先完成已驗證的匿名工作區刪除。本機清除前會先移除 `ptn-*` 快取。加密備份匯入會明確取代全部本機案件，不會合併；操作前會顯示總筆數與衝突筆數並要求第二次確認。
- 忘記裝置密語時沒有復原金鑰；現有加密案件無法解密。若清除瀏覽器網站資料，案件、密語驗證資料、工作區權杖與待同步佇列都會消失。
- 備份檔名固定為 `parent-teacher-navigator-backup-YYYY-MM-DD.json`，檔案上限 5 MiB、最多 1,000 筆。備份檔密碼沒有後門；遺失密碼就無法復原該檔案。
- 匿名雲端紀錄不是敏感內容的備份，不能還原完整案件。
- 個資偵測是阻擋常見格式的安全閘門，不保證辨識所有姓名、暱稱、罕見地址或足以間接識別身分的描述。
- 截至 2026-07-29，`npm audit` 回報完整安裝 16 個 high、`--omit=dev` 仍有 9 個 high。生產相依鏈主要落在 OpenNext 的 minifier/glob 工具與 Next.js 帶入的 PostCSS、Sharp；開發鏈另含 ESLint/minimatch。部分是建置工具路徑，但 Next.js／OpenNext 也參與正式建置與執行，不能把它們一概視為不可達。
- 直接相依的 Next.js 16.2.12、OpenNext Cloudflare 1.20.2 與 Wrangler 4.115.0 已是本次檢查所用版本；`npm audit fix --force` 反而建議降到 Next.js 14.2.35、OpenNext Cloudflare 0.2.1 等不相容版本，因此未套用。每次發布前必須重新執行 audit、檢查上游修補與實際可達性，不能淡化或忽略警告。

## 文件

- [教師操作指南](docs/teacher-guide.md)
- [隱私與安全說明](docs/privacy.md)
- [Cloudflare Free 部署指南](docs/deployment-cloudflare.md)

## 公開 Issue 注意事項

此儲存庫預計公開。回報問題時請只使用虛構案例，勿貼學生或家長姓名、班級座號、電話、電子郵件、地址、事件內文、截圖、備份檔、資料庫連線字串或任何存取權杖。
