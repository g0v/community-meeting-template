# CommunityMeet

免註冊的多人視訊會議網站。主持人建立房間後，訪客可透過邀請連結加入。

## 安裝依賴

使用 Node.js 24（含 npm）。在專案根目錄開啟終端機（Windows、macOS 或 Linux），執行：

```text
node --version
npm ci
```

第一行應顯示 `v24.x.x`。`npm ci` 依照 `package-lock.json` 安裝，這一步不需要 Cloudflare 帳號。安裝後可直接進行[本機預覽](#本機預覽)。

## 部署到自己的 Cloudflare 帳號

以下以 `community-meet` 為服務名稱，先用 Cloudflare 提供的 `workers.dev` 網址上線。可在驗證通話後再綁定自己的網域。只想在電腦上試用介面，可直接看[本機預覽](#本機預覽)。

| Cloudflare 服務 | 用途                         | 需要準備的資料                          |
| --------------- | ---------------------------- | --------------------------------------- |
| Workers         | 提供網頁、靜態檔案和 API     | 帳號 ID、Worker 名稱、網站主機名稱      |
| D1              | 儲存房間狀態與參與者對應     | 資料庫名稱和 ID                         |
| RealtimeKit     | 提供多人影音、聊天與會議管理 | App ID、兩個 Preset 名稱、API Token     |
| Turnstile       | 在建立和加入會議時驗證訪客   | 同一個 Widget 的 Site Key 和 Secret Key |

### 1. 登入並確認帳號

完成[依賴安裝](#安裝依賴)後，在專案根目錄執行：

```text
npx wrangler login
npx wrangler whoami
```

在瀏覽器完成授權，從 `whoami` 輸出記下目標帳號的 **Account ID**。後續資源都建在這個帳號下。若有多個帳號，可在 [wrangler.jsonc](wrangler.jsonc) 最外層加入 `"account_id": "你的帳號 ID"` 指定部署目標。第 5 步仍需設定供程式使用的 `vars.CLOUDFLARE_ACCOUNT_ID`。

到 [Cloudflare Dashboard](https://dash.cloudflare.com/) 的 **Workers & Pages** 確認帳號的 [workers.dev 子網域](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)。首次使用請依提示註冊。若子網域是 `myteam.workers.dev`，預設網站主機名稱就是 `community-meet.myteam.workers.dev`。

> 若帳號已有同名 Worker，請先將 `wrangler.jsonc` 最外層的 `name` 改為未使用的名稱，以免部署時覆蓋其他服務。後續設定 Turnstile 時也要使用新名稱。

### 2. 建立 D1 資料庫

```text
npx wrangler d1 create community-meet
```

記下輸出的 `database_id`。若資料庫名稱已被使用，請換一個名稱並同步修改 `database_name`。

**範本已填入一組 D1 ID，部署前務必換成自己的 ID。** 在 `wrangler.jsonc` 更新原有的 `d1_databases`，只保留一個名為 `DB` 的綁定。程式和資料庫遷移指令都會用到這個名稱。

```json
{
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "community-meet",
      "database_id": "貼上剛才建立的 D1 ID"
    }
  ]
}
```

### 3. 設定 RealtimeKit 會議與角色

1. 在 Dashboard 開啟 **RealtimeKit**，建立 App 並記下 **App ID**。真實通話可能產生費用，請先確認帳號方案與用量。
2. 在該 App 的 **Presets** 檢查或建立兩個不同的視訊會議角色。下表是範本預設名稱，若使用其他名稱，請把實際名稱填入第 5 步。
3. 到 **API Tokens** 建立專用的自訂 Token，依 [RealtimeKit Quickstart](https://developers.cloudflare.com/realtime/realtimekit/quickstart/) 選擇 **Realtime / Realtime Admin**，範圍限本次使用的帳號。複製並妥善保存 Token，留到第 6 步輸入。

| 角色   | Preset 名稱              | 建議權限                           |
| ------ | ------------------------ | ---------------------------------- |
| 主持人 | `group_call_host`        | 可管理和移除參與者                 |
| 訪客   | `group_call_participant` | 只能管理自己，禁止調整其他人的權限 |

兩個角色都要允許修改自己的顯示名稱（`canEditDisplayName`），並開放收發影音、螢幕分享、查看參與者和文字聊天。建議關閉檔案、錄影、直播及未使用的外掛。

這組 Token 供 Worker 呼叫 RealtimeKit API，無需授予 Workers、D1 或 DNS 管理權。Wrangler 部署沿用第 1 步的登入授權。請勿把這組 Token 設為終端機的 `CLOUDFLARE_API_TOKEN`，以免 Wrangler 改用它執行部署。

### 4. 建立 Turnstile Widget

在 Dashboard 的 **Turnstile** [新增 Widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)，模式選 **Managed**。在 **Hostname Management** 加入第 1 步確認的完整主機名稱，例如 `community-meet.myteam.workers.dev`，省略 `https://` 和路徑。

建立後保存同一個 Widget 的兩把金鑰。**Site Key** 填入第 5 步的公開設定，**Secret Key** 留到第 6 步輸入。正式網站會拒絕 `.dev.vars.example` 裡的測試鍵。

### 5. 填入 Worker 公開設定

在 `wrangler.jsonc` 中替換原有的 `vars` 區塊。以下只展示這個區塊，請保留其他欄位，包括第 2 步設定的 D1、靜態資源 `assets` 和限流設定 `ratelimits`。

```json
{
  "vars": {
    "APP_NAME": "CommunityMeet",
    "CLOUDFLARE_ACCOUNT_ID": "第 1 步的 Account ID",
    "REALTIMEKIT_APP_ID": "第 3 步的 App ID",
    "REALTIMEKIT_HOST_PRESET": "group_call_host",
    "REALTIMEKIT_PARTICIPANT_PRESET": "group_call_participant",
    "TURNSTILE_SITE_KEY": "第 4 步的 Site Key",
    "MEETING_IDLE_TIMEOUT_SECONDS": "600",
    "MEETING_MAX_DURATION_SECONDS": "86400",
    "PARTICIPANT_TOKEN_TTL_HOURS": "24"
  }
}
```

`APP_NAME` 是網頁顯示的站名。等待與會議時限均以秒為單位。`PARTICIPANT_TOKEN_TTL_HOURS` 為 1 到 2400 小時。正式環境請省略 `LOCAL_PREVIEW`。

### 6. 初始化資料庫、部署並設定 Secrets

確認 `database_id` 指向自己的 D1，再執行以下指令。第一行會將 [migrations](migrations) 套用至雲端資料庫，第二行會打包前端並發布 Worker。

```text
npm run db:migrate:remote
npm run deploy
```

首次部署後，網站已公開，但建立與加入會議還需要兩個 [Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。逐行執行指令，等 Wrangler 提示後再貼上對應的值。

| 指令                                           | 提示時輸入                      |
| ---------------------------------------------- | ------------------------------- |
| `npx wrangler secret put CLOUDFLARE_API_TOKEN` | 第 3 步的 RealtimeKit API Token |
| `npx wrangler secret put TURNSTILE_SECRET_KEY` | 第 4 步的 Turnstile Secret Key  |

請勿將這兩個值寫進 `wrangler.jsonc`、前端檔案或 Git。`.dev.vars` 只供本機開發使用。日後更新程式時，套用新增的遷移後再執行 `npm run deploy`。更換金鑰時才需重跑對應的 `secret put`。

### 7. 設定 RealtimeKit Webhook 並驗證上線結果

部署後，在 RealtimeKit Dashboard 選擇與 `REALTIMEKIT_APP_ID` 相同的 App，新增並啟用 [Webhook](https://developers.cloudflare.com/realtime/realtimekit/webhooks/)。網址填 `https://你的公開網域/api/webhooks/realtimekit`，只訂閱 `meeting.started`。請使用直接回應的 HTTPS 網址，避免轉址或互動式驗證。變更網域時同步更新。

Worker 使用官方公鑰驗證原始請求的 `rtk-signature`，不需要另設共享密鑰。只有這條 POST 路由免除瀏覽器的 Origin 和 IP 限流檢查。有效事件正常回傳 HTTP 204。若收到 403，請檢查簽章及請求內容是否遭代理改寫。

首位參與者正式入會後，在 D1 查看 `SELECT room_code, started_at, expires_at, max_duration_seconds FROM rooms WHERE status='open'`。等待時 `started_at` 為 NULL，入會後 `expires_at - started_at` 應等於 `max_duration_seconds * 1000`。

1. 使用部署輸出的 HTTPS 網址開啟 `/api/health`，預期收到 `{"success":true,"data":{"status":"ok"}}`。這只代表 Worker 有回應。
2. 開啟同一網站的 `/meeting` 建立會議，複製邀請連結。用另一台裝置以訪客身分加入，確認雙方都能看到和聽到對方。
3. 在原瀏覽器按「結束所有人的會議」，確認訪客斷線，重新開啟邀請連結會收到 HTTP 410。使用本站按鈕才能同步更新 D1 房間狀態。

### 選用自訂網域

在 **Workers & Pages** 選取剛部署的 Worker，前往 **Settings → Domains & Routes → Add → Custom Domain**，輸入由 Cloudflare 管理的主機名稱，例如 `meet.example.com`。依 [Custom Domains 文件](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) 確認 DNS 和 HTTPS 憑證生效。

回到第 4 步的 Turnstile Widget，把新主機名稱加入允許清單。若仍要使用原本的 `workers.dev` 網址，請保留兩個主機名稱。主持人 Cookie 無法跨主機共用，請在新網址重新建房並分享新連結。

## 部署問題排查

| 現象                         | 優先檢查                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| 遷移找不到資料庫             | 核對 `wrangler whoami` 的帳號、`database_id` 和綁定名稱 `DB`，確認使用 `db:migrate:remote`     |
| 建立或加入時顯示驗證失敗     | 確認網址列的主機名稱已加入 Turnstile，兩把正式金鑰來自同一個 Widget                            |
| 顯示「會議服務尚未設定完成」 | 確認 `vars` 已部署、兩個 Preset 名稱不同，並用 `npx wrangler secret list` 檢查兩個 Secret 名稱 |
| 可以建房但無法加入通話       | 核對 App ID、Preset 名稱與角色權限，確認 API Token 仍有效且有該帳號的 Realtime Admin 權限      |
| 無法結束會議                 | 使用建房時的瀏覽器和主機名稱，確認主持人 Cookie 仍在，並檢查 RealtimeKit 狀態                  |

## 本機預覽

完成[依賴安裝](#安裝依賴)後，即可使用本機 D1 和 Turnstile 測試鍵，無需建立雲端資源。在專案根目錄依照你的終端機複製設定檔；若已有 `.dev.vars`，請跳過複製以保留原設定。

| 終端機             | 複製指令                                |
| ------------------ | --------------------------------------- |
| macOS / Linux      | `cp .dev.vars.example .dev.vars`        |
| Windows CMD        | `copy .dev.vars.example .dev.vars`      |
| Windows PowerShell | `Copy-Item .dev.vars.example .dev.vars` |

接著初始化本機資料庫並啟動開發伺服器：

```text
npm run db:migrate:local
npm run dev
```

若第一個指令詢問是否套用遷移，按 Enter 確認，等遷移成功後再執行 `npm run dev`。

保留 `LOCAL_PREVIEW=true` 並連上網路，開啟 [本機會議頁](http://localhost:8787/meeting)（連接埠以 Wrangler 輸出為準）。確認畫面顯示「本機預覽」。可用無痕視窗測試訪客加入與關房；鏡頭與麥克風只在自己的瀏覽器測試，不會傳送給其他參與者。

要在本機測試真實通話，將 `.dev.vars` 的 `LOCAL_PREVIEW` 改為 `false`，填入帳號 ID、RealtimeKit App ID、兩個 Preset 名稱和 API Token。使用 `localhost` 時可保留 Turnstile 測試鍵。重啟後重新建房，這時會呼叫真實的 RealtimeKit 服務。測試 Webhook 需要可公開連線的 HTTPS 網址和測試 App，localhost 無法直接接收事件。

`npm run dev` 會監看前端變更，打包完成後重新整理即可。按 Ctrl+C 停止。只處理前端時，可用 `npm run client` 單次打包或 `npm run client:watch` 持續監看。

## API

瀏覽器 POST 限同源 Origin、application/json、8 KiB。建立和加入需 Turnstile challenge 字串，對應 create、join 動作。顯示名稱最多 40 個 UTF-16 單位，會議名稱最多 80。成功為 success=true 與 data，失敗為 success=false 和 error.code、error.message。

| 方法 | 路徑                  | 輸入與結果                                                         |
| ---- | --------------------- | ------------------------------------------------------------------ |
| POST | /api/webhooks/realtimekit | RealtimeKit 簽章的 meeting.started 事件，成功回 204 |
| GET  | /api/health           | Worker 存活，未檢查 DB 和上游                                      |
| POST | /api/rooms            | title、challenge，回 201、roomCode 及主持人 Cookie                 |
| GET  | /api/rooms/:code      | 公開 roomCode、title、expiresAt                                    |
| POST | /api/rooms/:code/join | 先 GET /room/:code 取得訪客 Cookie，再送 name、challenge，回 token |
| POST | /api/rooms/:code/end  | 主持人 Cookie 與空物件，確認停用與清場後回 ended                   |

400 格式、401 缺憑證、403 越權或驗證失敗、404 未找到、409 處理中、410 已結束或過期、429 限流、500 內部、502 上游回應不符、503 暫時無法服務。上游 429 映射為 503。瀏覽器建房每 IP 每分鐘 5 次，其他瀏覽器寫入合計 30 次。Workers Rate Limiting 依 Cloudflare 節點計數，無法提供全球精準配額。正式環境須使用 Turnstile 並視用量設定 WAF 與帳單告警。

## 資源限制（Resource Limits）

所有部署和本機預覽使用相同規則，不需要 Demo Mode。在 [wrangler.jsonc](wrangler.jsonc) 的 `vars` 加入下列任意組合。本機也可寫在 `.dev.vars`。等待時限預設為 10 分鐘，會議時長預設為 24 小時，兩者都不接受 0。其他三項未設定或填 0 表示不限制。

| 環境變數 | 預設 | 正整數的意義 |
| --- | ---: | --- |
| `MEETING_IDLE_TIMEOUT_SECONDS` | 600 | 建房後等待首位參與者入會的秒數 |
| `MEETING_MAX_DURATION_SECONDS` | 86400 | 從首位參與者正式入會起算的秒數 |
| `MEETING_MAX_PARTICIPANT_IDENTITIES` | 0 | 每房累計參與身分上限，含主持人 |
| `GLOBAL_MAX_ACTIVE_ROOMS` | 0 | 同一 D1 內尚未確認清場的房間上限 |
| `GLOBAL_MAX_ROOMS_PER_DAY` | 0 | 每個 UTC 日期受理的建房操作上限 |

建議填十進位數字字串，等待時限與會議時長最小值為 1，其餘最小值為 0，最大值均為 2147483647。負數、小數、空字串、空白、指數字串或超出範圍會使建房回傳 HTTP 503 `CONFIG` 和欄位名稱。既有房間的加入和清場不依賴重新解析這五項設定。

### 設定範例

以下每列只列出應合併到 `vars` 的限制欄位，保留原本必要設定。切換範例時移除不需要的限制。

| 用途 | 新增欄位 |
| --- | --- |
| 公開展示站 | `{"MEETING_MAX_DURATION_SECONDS":"300","MEETING_MAX_PARTICIPANT_IDENTITIES":"6","GLOBAL_MAX_ACTIVE_ROOMS":"3","GLOBAL_MAX_ROOMS_PER_DAY":"10"}` |
| 一般社群 | `{"MEETING_MAX_DURATION_SECONDS":"7200","MEETING_MAX_PARTICIPANT_IDENTITIES":"30","GLOBAL_MAX_ACTIVE_ROOMS":"10","GLOBAL_MAX_ROOMS_PER_DAY":"100"}` |
| 只限制時長 | `{"MEETING_MAX_DURATION_SECONDS":"3600"}` |
| 只限制參與資格 | `{"MEETING_MAX_PARTICIPANT_IDENTITIES":"30"}` |
| 只限制全站開房 | `{"GLOBAL_MAX_ACTIVE_ROOMS":"5"}` |
| 只限制每日建房 | `{"GLOBAL_MAX_ROOMS_PER_DAY":"100"}` |
| 等待 10 分鐘，會議 24 小時，其他不限 | `{}` |

展示站範例的名義用量為 6 個身分 × 5 分鐘 × 每天 10 間 = 每天 300 人分鐘。30 天約 9,000 人分鐘，31 天約 9,300 人分鐘。這只供規劃，實際連線、用量和帳單可能超出估算。

### 計時與參與資格

- 新房間先用 `MEETING_IDLE_TIMEOUT_SECONDS` 設定等待期限。開啟影音設定、取得 Token 都不算入會。從未請求入會的房間由 Cron 清場，等候時仍占用房間配額。
- 首次 `meeting.started` 依 `meeting.startedAt` 加上建房時保存的 `MEETING_MAX_DURATION_SECONDS` 設定新期限，並更新 Alarm。例：等待 600 秒、會議 300 秒，14:00 建房，無人入會時 14:10 到期，若 14:09 首次入會則 14:14 到期。查詢回傳的 `expiresAt` 是當前階段的期限（Unix 毫秒）。
- 重新整理、重複事件或另一次 Session 均無法延長期限。所有人離開後再進入，RealtimeKit 原生時鐘可能重新計時，後端仍沿用第一次的期限。主持人 Cookie 最長涵蓋等待與會議時間之和，上限 400 天。
- 等待期間已發出 Token 時，Alarm 會在等待到期或每個會議時長間隔（最短 10 秒）查核[最早的 Session](https://developers.cloudflare.com/api/realtime/kit/sessions/methods/list/)，補回漏送的事件。確認開始後停止查核。等待到期仍無法確認時會關閉房間。本機預覽以首次加入預覽模擬開始。
- 此版沿用既有欄位，已套用 0003 的資料庫不需額外遷移。升級前已有期限的房間維持原期限。
- 加入前驗證伺服器簽發的訪客 Cookie。主持人另驗證建房憑證，按同一房間的一個主持人身分計算，首次加入才占位，沒有預留席。若訪客先占滿，主持人仍可結束會議。更名不新增資格。保留瀏覽器 Cookie 才能重用資格，清除 Cookie、切換瀏覽器或裝置可能產生新身分。這無法辨認同一自然人或防止共用憑證。
- 固定資格不隨離線釋出。長時間會議中，新身分無法遞補。已登記者重試會重用 participant 並更新 Token，同一身分短時間重複請求可能收到 409 `BUSY`。角色 Preset 名稱變更會阻擋沿用舊對應，請先等現有會議結束。
- [RealtimeKit 參與者文件](https://developers.cloudflare.com/realtime/realtimekit/concepts/participant/)與[平台限制](https://developers.cloudflare.com/realtime/realtimekit/platform/limits/)未保證單一 Token 只允許一條影音連線。請假設複製 Token 可能建立多條連線。固定身分上限無法保證實際同時在線人數。[Sessions API](https://developers.cloudflare.com/api/realtime/kit/sessions/methods/list/) 回傳的在線人數供清場確認使用，無法取代累計資格。

### 全站配額與生命週期

全站以共用 D1 為界。所有使用同一資料庫的 Worker 應連到同一個 RealtimeKit App 並使用一致設定。不同 D1 各自計算，無法限制整個 Cloudflare 帳號或保證帳單金額。每次建房都套用當下設定，降額不踢人，超額時拒絕新建房間。

1. 驗證後先在 D1 用條件 INSERT 同時檢查兩種配額。只有成功插入才觸發 `daily_rooms` 加一。即使限制關閉仍記錄，UTC 00:00 換日。已受理後遠端失敗、提前結束或刪除已結束房間都不退回次數。建房 API 沒有冪等鍵，回應遺失後重新提交會視為新操作。
2. 遠端建立中以 `closing` 和 `pending:<房間 UUID>` 表示，成功保存 Meeting ID 才轉 `open`。建立中、等待、使用中、已逾時、清場中及結果未明都占用全站房間額度。確認未建立或清場完成後才轉 `ended`。本機預覽沒有遠端資源。
3. 加入時以 [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) 保留身分並確認房間仍有效。發放 Token 前須完成 [Alarm 排程](https://developers.cloudflare.com/durable-objects/api/alarms/)。新增 Token 用 `token.expires_on`，更新用頂層 `expires_on`，均採 RFC 3339，並以簽發當下的房間期限和 Token TTL 中較早者為上限。期限變動不會更新已發出的 Token，若重連時失效請重新整理。回傳前重查狀態。過期後拒絕新加入。
4. Token 到期未必中斷既有連線。主持人、Alarm、Cron 和補償作業共用清場流程。先轉 `closing`，停用 Meeting 並重新確認 INACTIVE，再依 Meeting ID 查詢 LIVE 場次。仍有人時呼叫 [kick-all](https://developers.cloudflare.com/api/realtime/kit/meetings/active/methods/kick-all/)，並重新查詢。只有完整清單為空或所有場次的 `live_participants` 都為零才標記結束。查詢失敗（含 404）會重試。Alarm 和遠端 API 都可能延遲，無法保證到秒斷線。

| HTTP | 代碼 | 意義 |
| --- | --- | --- |
| 429 | `ACTIVE_ROOM_LIMIT_EXCEEDED` | 尚未清場的房間已滿 |
| 429 | `DAILY_ROOM_LIMIT_EXCEEDED` | UTC 當日額度已用完 |
| 409 | `PARTICIPANT_IDENTITY_LIMIT_EXCEEDED` | 固定身分已滿 |
| 409 / 410 | `CLOSING` / `EXPIRED`、`ENDED` | 清場中、已過期或已結束 |
| 503 | `ALARM_UNAVAILABLE`、`PARTICIPANT_PENDING` | 無法排程或尚待確認參與者 |

### 升級與驗證

1. 舊站先備份 D1，暫停舊版寫入，確認資料庫和 RealtimeKit App 配對。先套用 `npm run db:migrate:remote`，再 `npm run deploy`。避免同時運行可繞過配額的舊 Worker。新站依前述部署步驟操作。
2. 保留 Wrangler 的 `DEADLINES` 綁定、`RoomDeadline` 的 SQLite Durable Object migration（`v1`）及每分鐘一次的 [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/)。若自訂部署已有遷移，保留歷史並以未使用的新標籤追加。部署後檢查綁定與排程。可用 `npx wrangler tail` 觀察，若需留存請自行啟用 Workers Logs。
3. `0002_resource_limits.sql` 保留原房間與參與者。舊房間兩項限制為零，未結束者照計，過期者會清場。舊訪客 Cookie 未簽章，請重開邀請頁取得新 Cookie，首次重新加入可能新增遠端對應。保護 D1 中的 `visitor_signing_key`，勿公開備份。遷移當天只能回填仍留存的房間，無法還原已刪除或未入庫的舊操作。
4. `0003_creation_deadline.sql` 將尚未開始的開放中限時房間改為從建房時計算，已超時的房間會立即過期。已開始的會議保留原期限。
5. 本機用 `npm run db:migrate:local` 和 `npm run dev`。可在 `.dev.vars` 設短時長，加入後關閉所有分頁，稍後查 D1 確認狀態。預覽只驗證本地流程。上線前請在測試 App 用兩台裝置驗證到期斷線、禁止重入及清場後釋額。

### 維運與復原

在 D1 Console 查詢已過期和未完成的操作。下列時間欄位為 Unix 毫秒。

```sql
SELECT id, meeting_id, status, created_at, updated_at, expires_at, retry_at, failures
FROM rooms
WHERE status = 'closing' OR (status = 'open' AND expires_at <= unixepoch()*1000)
ORDER BY updated_at LIMIT 50;
SELECT room_id, attempt_id, preset FROM participants
WHERE participant_id IS NULL AND attempt_id IS NOT NULL LIMIT 50;
SELECT * FROM daily_rooms WHERE day = date('now');
```

- 查看 `Room creation failed`、`Room cleanup pending`、`Room alarm retry` 和 `Room reconciliation failed`。核對帳號、App、API 權限及限流。清場失敗採指數退避，從 10 秒到最長一小時。Cron 每分鐘按索引各挑最多 3 間逾期及 3 間待重試房間，包含未加入和無額外時限者。大量積壓時需監控最早待處理時間。
- 建房結果不明時不重送 POST。約一分鐘後 Cron 透過[會議搜尋](https://developers.cloudflare.com/api/realtime/kit/meetings/methods/list/)查找遠端標題前綴 `[房間 UUID]`，只有唯一且完整標題相符才接手清場。查無結果不能證明從未建立。若標題遭修改或結果不唯一，請在原 App 核對建立時間、UUID 和服務紀錄。確認唯一遠端 ID 後，只在該列仍為 `closing` 且保留原 `pending:` 值時補入正確 `meeting_id` 並設 `retry_at=0`，讓 Cron 再驗證。若無法確認，保留占用並聯繫服務商。只有明確證實從未建立且請求不可能再完成時，才可將該筆未決操作標為結束並記錄時間。
- 參與者 POST 結果不明時保留資格。同身分重試會比對遠端清單的 `custom_participant_id` 與本地 `attempt_id`、Preset。自動比對只查第一頁，未找到時請人工核對其餘頁面，確認同房、同角色且唯一對應後才補入 `participant_id`。不要按名稱配對或因逾時刪除資格。
- 已知 Meeting ID 的清場失敗可由主持人重試，或修正權限後等背景作業重試。不要用單次 404、空清單、到期時間或瀏覽器離線推定資源已釋出。結果未明可能暫時降低可用性。只按保留政策刪除 `ended` 房間，參與者會連帶刪除，當日用量必須保留。

### 自動化驗證

使用 Node.js 24 和 `npm ci` 安裝的鎖定版本。執行 `npm test` 與 `npm run typecheck`。API 測試使用 Wrangler 本機 D1，模擬 RealtimeKit 和排程儲存。平台代理不提供同一 Worker 內的 Durable Object 綁定。另執行下列指令可在 Wrangler 隨附的 Miniflare 跑打包後的 Worker，驗證預覽加入、Alarm、重啟後每日計數與 Cron。這項檢查模擬 Turnstile，使用獨立暫存資料庫，不會部署或發起真實通話。

```text
npm run build
node tests/deadline.smoke.mjs
```
