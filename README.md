# CommunityMeet

免註冊的多人視訊會議網站，預設介面為繁體中文。此工作區尚未完成安裝、編譯、Vitest 或真實通話驗收。

## 系統與資料

- Hono Worker 以 Hono JSX 在伺服器端渲染頁面。src/views 下的 pages、layouts、components 分別存放頁面、共用版型與元件。入口在 src/index.ts。src/routes 負責 HTTP，src/services 負責 D1、房間生命週期與 RealtimeKit REST。src/security.ts 管理請求與安全標頭。
- scripts/client.mjs 用 esbuild 處理 src/client，保留官方 UI Kit 的 loader 和 ESM 分塊相對路徑。public 由 Workers Static Assets 提供。瀏覽器以外的環境不載入 SDK。
- D1 時間皆為 UTC Unix 毫秒。rooms 儲存會議對應、狀態與主持人隨機憑證的 SHA-256 雜湊。participants 只儲存房間 ID、匿名身分雜湊、遠端 Participant ID 和鎖定時間。CommunityMeet 不保存聊天或影音，建立會議時停用 persist_chat 與自動錄影。即時傳輸仍由 Cloudflare 處理。
- 80 位元隨機邀請碼是訪客的進入依據。任何拿到有效連結且通過驗證的人皆可加入，勿公開敏感會議連結。主持人使用每間房獨立的 256 位元 Cookie，設有 Secure、HttpOnly、SameSite=Lax、Path=/、__Host- 前綴，期限為房間 TTL 再加一天，供過期後關閉。清除 Cookie 或更換瀏覽器無法取回身分。建立時的顯示名稱暫存在該分頁的 sessionStorage，供同一房間重新加入時使用，主題放在 localStorage。Participant Token 僅由 join 以 no-store 回傳給 SDK，禁止列印或貼到除錯紀錄。
- 同一瀏覽器、申請 Token 時的名稱、房間與權限組合以 D1 原子保留 30 秒，完成後冷卻 1.5 秒。再次加入使用原 Participant ID 更新 Token。影音設定頁改名不會變更 D1 的識別依據。變更申請 Token 時的名稱、清掉 Cookie、訪客 Cookie 滿 24 小時或上游成功後 D1 寫入失敗可能產生新 ID。重複 POST 不自動重試。

## 安裝及本機開發

以下使用 Windows 命令提示字元，建議 Node.js 24 LTS 與 npm。WSL 可用 cmd.exe /C npm.cmd 加上相同參數。

    npm install
    copy .dev.vars.example .dev.vars

此版本精確指定直接依賴，已有 package-lock.json，可用 npm ci 安裝。

`npm run dev` 或 `start-local.cmd` 會同時啟動 Wrangler 和 esbuild 監看模式。修改前端 TypeScript 並存檔後，等終端機顯示打包完成，再重新整理瀏覽器即可。按 Ctrl+C 停止開發伺服器與監看。

只開發前端時，可用 `npm run client:watch` 持續監看，或用 `npm run client` 單次打包。

### 本機預覽

.dev.vars.example 預設 LOCAL_PREVIEW=true，僅在 localhost、127.0.0.1 或 [::1] 啟用。保留範本中的 Turnstile 測試鍵並保持網路連線。在 Windows 雙擊 start-local.cmd，等 Wrangler 啟動後開啟 http://localhost:8787，點選上方「會議」，確認頁面顯示「本機預覽」。建立的房間寫入本機 D1，可用同一電腦的無痕視窗測試邀請連結、訪客加入和主持人關閉。預覽加入只回傳模式、名稱及主持人狀態，不產生 Participant Token。鏡頭畫面與麥克風音量只在自己的瀏覽器顯示，不會傳到其他人。

### 真實通話

將 .dev.vars 的 LOCAL_PREVIEW 改成 false，依下列步驟填好實際設定後重啟，重新建立會議。預覽房不會轉換為遠端會議。

1. 到 Cloudflare Dashboard 的 RealtimeKit 建立 App，記下 Account ID 與 App ID。開發與正式環境建議用不同 App。請先確認用量與費用。
2. 在該 App 的 Presets 檢查或建立兩個不同的視訊會議 Preset。兩者都需允許修改自己的顯示名稱（canEditDisplayName），讓訪客能在影音設定頁修改預設的「訪客」名稱。兩者開放送收音訊、視訊、螢幕分享、查看參與者及文字聊天，關閉檔案、錄影、直播和不需要的外掛。只讓主持人管理或移除參與者。不要讓訪客調整其他人的權限。若 UI Kit 提供原生全員離開選項，請關閉該權限或使用本站「結束所有人的會議」完成房間關閉。SDK 的移除操作不會更新 D1。依實際 Preset 測試所有按鈕。
3. 在 API Tokens 建立專用自訂 Token，依官方 Quickstart 選 Realtime / Realtime Admin，只限該帳號，不加 Workers、D1 或 DNS 管理權。設定合理期限並輪替。Wrangler 部署用獨立的登入身分，勿把此 REST 金鑰匯出成 shell 環境變數。
4. 編輯 .dev.vars 的 CLOUDFLARE_ACCOUNT_ID、CLOUDFLARE_API_TOKEN、REALTIMEKIT_APP_ID、REALTIMEKIT_HOST_PRESET 和 REALTIMEKIT_PARTICIPANT_PRESET。兩個名稱需逐字對應 Dashboard。APP_NAME 為頁面品牌，ROOM_TTL_HOURS 與 PARTICIPANT_TOKEN_TTL_HOURS 預設皆為 24，接受 1 到 2400 的整數。範本使用官方 Turnstile 公開測試鍵，只允許本機。請勿把私密值放在 wrangler.jsonc 或 public。
5. 本機 D1 使用 DB binding 與 Wrangler 本機資料，無須先建立雲端 DB。執行以下指令。使用 localhost 開啟 Wrangler 顯示的連接埠，讓瀏覽器接受 Secure Cookie。其他裝置需要可信 HTTPS，勿透過公開通道暴露測試鍵。

   npm run db:migrate:local
   npm run dev

關閉預覽後，開發伺服器的建立及加入會呼叫真實 REST，可能產生費用。測試使用本機 Wrangler getPlatformProxy 的非持久 D1、模擬限流、Turnstile 與 RealtimeKit，無需 .dev.vars 或真實帳戶。

    npm run typecheck
    npm run test
    npm run lint
    npm run build

build 使用 wrangler deploy --dry-run，無正式部署。測試範圍見 tests，另依下方清單驗收真實影音。

## API

POST 限同源 Origin、application/json、8 KiB。建立和加入需 Turnstile challenge 字串，對應 create、join 動作。顯示名稱最多 40 個 UTF-16 單位，會議名稱最多 80。成功為 success=true 與 data，失敗為 success=false 和 error.code、error.message。

| 方法 | 路徑                  | 輸入與結果                                                         |
| ---- | --------------------- | ------------------------------------------------------------------ |
| GET  | /api/health           | Worker 存活，未檢查 DB 和上游                                      |
| POST | /api/rooms            | title、name、challenge，回 201、roomCode 及主持人 Cookie           |
| GET  | /api/rooms/:code      | 公開 roomCode、title、expiresAt                                    |
| POST | /api/rooms/:code/join | 先 GET /room/:code 取得訪客 Cookie，再送 name、challenge，回 token |
| POST | /api/rooms/:code/end  | 主持人 Cookie 與空物件，確認停用與清場後回 ended                   |

400 格式、401 缺憑證、403 越權或驗證失敗、404 未找到、409 處理中、410 已結束或過期、429 限流、500 內部、502 上游回應不符、503 暫時無法服務。上游 429 映射為 503。建立每 IP 每分鐘 5 次，其他寫入合計 30 次。Workers Rate Limiting 依 Cloudflare 節點計數，無法提供全球精準配額。正式環境須使用 Turnstile 並視用量設定 WAF 與帳單告警。

## 會議生命週期

建立遠端 Meeting 後若 D1 失敗，嘗試 PATCH 為 INACTIVE。若補償也失敗或建立請求逾時，請在 Dashboard 核對近期會議並手動停用孤立項目。房間過期停止加入，新增透過 token.expires_on、更新透過頂層 expires_on，均採 RFC 3339 且不超過房間期限。到期不會中斷已連線使用者，也不自動刪除資料。需要時由有權限的人在控制台關閉遠端會議。請按資料保留政策清理已結束房間，刪除房間會連帶刪除參與者對應。

主持人按本站結束按鈕後，D1 先轉 closing 阻擋新加入。Worker 停用遠端 Meeting，重新 GET 驗證 INACTIVE，查 active-session，仍有人時呼叫 kick-all 並再次查詢。確認 live_participants 為零或官方無活動場次的 404 回應後才標記 ended。這是禁止重入與在線人數的確認，場次統計可能稍後才結算。失敗維持 closing，保持主持人 Cookie 回到原連結重試。若長期失敗，核對遠端狀態與 Token 權限。單獨移除訪客不等於永久封鎖身分。

## 正式部署

以下會變更 Cloudflare 資源，僅在具備授權時執行。

    npx wrangler login
    npx wrangler d1 create community-meet

將輸出的 database_id 換入 wrangler.jsonc 取代全零值，保留 binding 為 DB。填入 vars 的帳號 ID、App ID、實際 Preset 名稱與 Turnstile Site Key。在 Turnstile 建立正式 Widget，加入實際使用的 workers.dev 或自訂主機名稱。設定 Workers Secrets 時輸入各自的值，不要把值寫在命令列。首次上線可先在 Dashboard 建立同名 Worker，再設定 Secrets。

    npx wrangler secret put CLOUDFLARE_API_TOKEN
    npx wrangler secret put TURNSTILE_SECRET_KEY
    npm run db:migrate:remote
    npm run deploy

到 Workers & Pages 的 community-meet 設定，在 Domains & Routes 新增 Custom Domain，選已由 Cloudflare 管理的網域，確認 DNS 與 TLS 後開啟 HTTPS 網址。以正式主機名稱重新建房，跨網域不能共用主持人 Cookie。觀測紀錄預設關閉，若啟用需排除 URL 房碼、請求內容、授權與 Cookie。勿對 API 加快取規則。

## 多人實測清單

- [ ] 桌面瀏覽器建立會議，確認邀請網址只有 /room/ 加 20 位代碼，在另一個瀏覽器和手機分別以連結、代碼加入。
- [ ] 確認設定頁可拒絕後重新授權，雙向影音正常，第三人進入後格狀排列正確。
- [ ] 靜音、開關鏡頭、切換鏡頭與麥克風，支援音訊輸出的瀏覽器再切換喇叭。
- [ ] 測試分享畫面與停止、全螢幕、聊天室、參與者清單、深淺色、鍵盤操作及手機直橫向。
- [ ] 離開、重整、重新加入、暫時斷網後恢復，確認裝置釋放、重連狀態與 Participant 重用。
- [ ] 訪客無管理權，主持人可移除訪客。測試過期後不再發 Token，原有連線可持續。
- [ ] 主持人用本站按鈕結束，確認所有人離線、舊 Token 無法重新加入、邀請回 410，並在 Dashboard 核對遠端 Meeting 和場次人數。

## 排查與文件

- SDK 載入失敗時檢查 public/js/ui/loader/index.es2017.js、dist/esm 檔案與瀏覽器 Network、CSP。Web Core 與 UI Kit 同鎖 2.2.0。尚未確認官方內建 zh-TW 語言包，元件使用 SDK 預設語言。畫面分享、輸出裝置和全螢幕依瀏覽器及 Preset 而異。
- 401 或 403 檢查 HTTPS、Cookie、Origin、Turnstile 主機與 action。502 或 503 檢查 App、帳號、Preset、REST 權限及 D1 migration。勿分享完整 Network 封包。
- 無聲音或影像時檢查系統和網站裝置授權，關閉占用裝置的程式。公司防火牆依官方 allowlist 放行 API、WebSocket、R2、UI assets 和 STUN/TURN，再使用 https://test.realtime.cloudflare.com/ 測試。
- [Quickstart](https://developers.cloudflare.com/realtime/realtimekit/quickstart/) · [UI Kit](https://developers.cloudflare.com/realtime/realtimekit/humans/ui-kit/) · [Participant](https://developers.cloudflare.com/realtime/realtimekit/concepts/participant/) · [FAQ](https://developers.cloudflare.com/realtime/realtimekit/faq/) · [網路清單](https://developers.cloudflare.com/realtime/realtimekit/platform/network-allowlist/)
- [REST](https://developers.cloudflare.com/api/realtime/kit/meetings/methods/create/) · [Active session](https://developers.cloudflare.com/api/realtime/kit/meetings/active/methods/get/) · [D1](https://developers.cloudflare.com/d1/worker-api/prepared-statements/) · [Static Assets](https://developers.cloudflare.com/workers/static-assets/) · [Hono HTML](https://hono.dev/docs/helpers/html) · [Turnstile](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
