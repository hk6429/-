> AI role-based review. This is not a real teacher interview.

- Role: Information-security-aware homeroom teacher
- Baseline commit: `2724dc254b49a85dc98e1ba3e378554a63ada20d`
- Primary viewports: `360×800` and `390×844`

- id: P01
  problem: "解鎖後沒有手動鎖定按鈕、閒置逾時或 App 切到背景時的重新鎖定機制；裝置密碼會一直留在 React 工作階段記憶體。"
  risk: "導師下課時臨時把手機交給學生、放在講桌，或切換 App 後忘記關閉，其他人可直接讀取案件與草稿。手機共用或被臨時借用時，磁碟加密無法保護已解鎖畫面。"
  suggested_change: "首頁及每個流程頁都提供「立即鎖定」；監聽閒置、visibilitychange、pagehide，在背景化或逾時後清除記憶體中的密碼與已解密案件並回到解鎖畫面。首次設定時清楚說明「已解鎖畫面仍可能被旁觀者看到」。"
  acceptance_test: "在 360×800 與 390×844 完成解鎖後，任一頁皆可一鍵鎖定；模擬背景化及設定的閒置時間後，畫面必須回到解鎖頁，案件文字不在 DOM，未重新輸入正確密碼不得恢復。"
  evidence: "360px 實際首頁找不到鎖定或登出操作；390px 事件輸入頁也沒有安全離開按鈕。src/components/app-shell.tsx 只在重新載入時判斷 setup/unlock，沒有 visibilitychange、pagehide 或 idle timeout。"

- id: P02
  problem: "第一版要求的單筆事件刪除與本機資料清除沒有接入介面，LocalVault 甚至沒有 delete/clear 方法；雲端雖有 DELETE API，前端不會呼叫。"
  risk: "老師無法自行履行資料刪除需求，誤輸入或不再需要的敏感案件會持續留在裝置；清除瀏覽器資料也不會同步刪除雲端匿名紀錄，形成難以理解的殘留。"
  suggested_change: "在事件卡提供二次確認的「刪除事件」，同時刪除本機密文並為已同步案件排入雲端 DELETE；設定區提供「清除這台裝置全部資料」，先說明會清除案件、工作區權杖、同步佇列、密碼驗證資料與 PWA 快取，以及哪些雲端資料尚待刪除。"
  acceptance_test: "建立並同步案件後執行刪除，驗證 IndexedDB 查無案件、佇列送出同工作區 DELETE、重新整理不復活；清除全部資料後重新開啟必須回到首次設定頁，IndexedDB、相關 localStorage 與 Cache Storage 均為空。離線刪除需保留最小 tombstone，連線後完成雲端刪除。"
  evidence: "360px 首頁沒有刪除或清除操作；src/lib/storage/vault.ts 只有 save/load/list/readRaw；src/app/api/events/[eventId]/route.ts 已有 DELETE，但 src/components/app-shell.tsx 沒有對應流程。README.md 與 docs/privacy.md 也明載目前介面尚未提供。"

- id: P03
  problem: "加密備份已有底層函式與測試，卻沒有匯出、匯入或災難復原介面；忘記密碼及清除網站資料的不可復原後果，也沒有在首次設定畫面就讓老師理解。"
  risk: "手機遺失、瀏覽器清除資料或換機時，完整案件會永久遺失；老師可能直到事故發生才知道匿名雲端資料不是備份。"
  suggested_change: "提供完整的加密備份匯出與匯入流程：匯出前再次驗證密碼，下載檔名不得含姓名；匯入先驗證格式、版本、密碼與案件數，顯示衝突處理預覽，成功前不得覆寫既有資料。首次設定需明示「忘記密碼無法復原」及「雲端匿名追蹤不能還原案件」。"
  acceptance_test: "在 360/390 手機尺寸可完成匯出、清除後匯入並逐欄還原；錯誤密碼、超過 5 MiB、錯誤版本、畸形 JSON 及重複 localId 全部失敗且原資料 hash 不變；備份檔內容搜尋不到案件明文。"
  evidence: "src/lib/storage/backup.ts 有 exportEncryptedBackup/importEncryptedBackup 與 5 MiB 限制，但沒有任何元件引用；360px 首頁無備份入口，設定密碼畫面只顯示「敏感資料只留在這台裝置」。"

- id: P04
  problem: "IndexedDB 每筆案件把 status 與 followUpAt 明文存放；但目前 LocalVault.list 會解密全部案件後再排序，實際沒有使用這兩個明文索引查詢。"
  risk: "能讀取瀏覽器儲存空間的人，即使無法解密案件，也能看出某位老師有多少事件、事件狀態與追蹤日期；這是目前功能不需要的可關聯中繼資料。"
  suggested_change: "提高 IndexedDB schema 版本並遷移為只保留 localId 與 envelope；移除 status、followUpAt 欄位及其索引，排序維持在解密後進行。若未來確有查詢效能需求，先以不可連結的分桶或加密索引設計重新評估。"
  acceptance_test: "升級既有 v1 資料庫後所有案件仍可正確解密與排序；直接讀取 cases object store 的序列化內容，只能看到 localId 與加密封套，搜尋不到 observing、completed 或 YYYY-MM-DD；錯誤密碼仍無法取得狀態與日期。"
  evidence: "src/lib/storage/vault.ts 的 StoredCase 明文包含 status/followUpAt 並建立兩個索引，但 list() 使用 getAll、解密後呼叫 sortDueCases，沒有透過索引查詢。docs/privacy.md 也承認這些欄位會透露案件存在、狀態與日期。"

- id: P05
  problem: "老師一完成首次密碼設定或每次解鎖，AppShell 就自動呼叫 ensureToken 建立雲端工作區，沒有先說明同步資料、供應商或提供本機模式選擇。"
  risk: "即使老師只想先在本機試用，系統仍會建立可關聯的工作區雜湊及來源限流紀錄；首頁的「匿名追蹤資料已同步」不足以構成知情選擇，也容易讓人把「匿名」誤解為零風險。"
  suggested_change: "首次啟用雲端同步前顯示精簡資料清單與平台說明，讓老師主動選擇「啟用匿名同步」或「先只存在這台裝置」；未同意前不得建立 workspace。設定區可隨時停用，停用不應影響本機流程。"
  acceptance_test: "新裝置設定密碼並建立、保存本機草稿，在未選擇啟用同步前攔截器記錄的 /api/** 呼叫數必須為 0；同意後才允許一次 /api/workspaces，後續事件請求只能含白名單欄位；停用後不再發送新請求且本機案件仍可使用。"
  evidence: "本次瀏覽器檢查在設定密碼後立即攔截到 POST /api/workspaces，當時尚未建立任何事件；src/components/app-shell.tsx 的 openSession 會直接 void flushQueue，而 flushQueue 首先呼叫 workspaceClient.ensureToken。"

- id: P06
  problem: "雲端匿名事件與工作區沒有明確保存期限或自動清理機制；目前只有老師主動呼叫 DELETE 才能移除單筆事件，但介面又沒有這項功能。"
  risk: "即使不含事件內文，長期累積的事件類別、狀態、日期與工作區關聯仍可形成教師工作模式；不再使用 App 的老師也無法觸發清除。"
  suggested_change: "制定並在介面、隱私文件中顯示可執行的最短保存政策，例如已完成事件 90 天後刪除、長期未使用工作區到期清除；以 Cloudflare Free 可負擔的排程或伺服器端清理完成，不自動升級付費方案，並保存不含事件內容的清理計數。"
  acceptance_test: "以測試時鐘建立超過期限與未超過期限的事件，執行清理後只刪除到期資料；跨工作區不可互相影響；清理日誌只能含彙總數量與時間，不含 eventId、workspaceHash、日期明細或請求本文；Cloudflare dry-run 證明沒有付費綁定。"
  evidence: "db/schema.sql 及 src/lib/server/events.ts 有 created_at、updated_at、completed_at 與單筆 deleteEvent，但專案中沒有 retention、expiry 或定期 cleanup 實作；docs/privacy.md 只說明管理者可人工處理，沒有保存期限。"

- id: P07
  problem: "裝置密碼規則只要求 10 個非空白字元，會接受 1234567890、重複字元或常見弱密碼；解鎖也沒有錯誤次數節流。"
  risk: "教師在手機上為求快速，容易選擇可猜測的短密碼。拿到裝置或複製加密儲存資料的人可以反覆嘗試；PBKDF2 只能增加成本，不能補救弱密碼。"
  suggested_change: "改用至少 12 字元的密語規則，阻擋全數字、連號、單字重複與常見外洩密碼片段，提供容易記憶的密語範例；連續錯誤解鎖採漸進延遲並顯示剩餘等待時間，但不得在紀錄中保存輸入密碼。"
  acceptance_test: "1234567890、111111111111、abcdefghijklm 與重複常見詞均無法完成設定；由多個詞組成的合格密語可設定及解鎖；連續錯誤達門檻後即使重新渲染元件仍受等待時間限制，正確密碼在等待期後可解鎖，console/server logs 搜尋不到任何候選密碼。"
  evidence: "src/lib/security/password.ts 的 isAcceptablePassword 只計算去除空白後是否至少 10 字；src/components/device-lock.tsx 沒有強度判斷或嘗試節流，verifyDevicePassword 對每次輸入都直接執行解密驗證。"
