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
    "ROOM_TTL_HOURS": "24",
    "PARTICIPANT_TOKEN_TTL_HOURS": "24",
    "MEETING_MAX_MINUTES": "5",
    "MEETING_MAX_PARTICIPANTS": "6"
  }
}
```

`APP_NAME` 是網頁顯示的站名。兩個期限均以小時為單位，可填 1 到 2400 的整數。參與者 Token 最晚會在房間到期時失效。正式環境請省略 `LOCAL_PREVIEW`。

### 調整或移除示範站限制

範本的正式環境預設每場最多 5 分鐘（從第一個通過驗證的加入請求開始計時），同時最多 6 個名額（含主持人與已取得 Token、仍在設定裝置的人）。時間一到，伺服器停止接受加入並結束所有人的通話；後來加入不會重設時間。正常離開並確認上游已移除參與者後，名額才可重用。若瀏覽器或網路突然中斷，未確認釋出的名額會保留到會議結束。

這是本站核發的參與名額上限，不是 RealtimeKit 的底層連線上限。同一顆 Token 若被刻意複製到其他分頁或裝置，RealtimeKit 仍允許多條連線；正常從本站加入的每個分頁會各自占用一個名額。詳見 [RealtimeKit FAQ](https://developers.cloudflare.com/realtime/realtimekit/faq/#participants)。

套用模板後，若要取消時長或人數上限，可將 `wrangler.jsonc` 的 `vars.MEETING_MAX_MINUTES` 或 `vars.MEETING_MAX_PARTICIPANTS` 個別設為 `"0"`（或刪掉該變數）；兩個都設為 `"0"` 即取消兩項限制。重新部署後只影響新建房間，已建立的房間仍沿用原設定。一般房間連結與 Token 的有效期限不受影響。請保留 `durable_objects` 和 `migrations` 設定，以便已排程的會議仍可正常結束。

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

### 7. 驗證上線結果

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

要在本機測試真實通話，將 `.dev.vars` 的 `LOCAL_PREVIEW` 改為 `false`，填入帳號 ID、RealtimeKit App ID、兩個 Preset 名稱和 API Token。使用 `localhost` 時可保留 Turnstile 測試鍵。重啟後重新建房，這時會呼叫真實的 RealtimeKit 服務。

`npm run dev` 不會套用示範站的 5 分鐘或 6 人限制，無論使用本機預覽或真實通話。直接執行 `wrangler dev` 時，可加上 `--var MEETING_MAX_MINUTES:0 --var MEETING_MAX_PARTICIPANTS:0`，取得相同設定。

`npm run dev` 會監看前端變更，打包完成後重新整理即可。按 Ctrl+C 停止。只處理前端時，可用 `npm run client` 單次打包或 `npm run client:watch` 持續監看。

## API

POST 限同源 Origin、application/json、8 KiB。建立和加入需 Turnstile challenge 字串，對應 create、join 動作。顯示名稱最多 40 個 UTF-16 單位，會議名稱最多 80。成功為 success=true 與 data，失敗為 success=false 和 error.code、error.message。

| 方法 | 路徑                   | 輸入與結果                                                                                |
| ---- | ---------------------- | ----------------------------------------------------------------------------------------- |
| GET  | /api/health            | Worker 存活，未檢查 DB 和上游                                                             |
| POST | /api/rooms             | title、name、challenge，回 201、roomCode 及主持人 Cookie                                  |
| GET  | /api/rooms/:code       | 公開 roomCode、title、expiresAt                                                           |
| POST | /api/rooms/:code/join  | 先 GET /room/:code 取得訪客 Cookie，再送 name、challenge，回 token；有人數上限時另回 seat |
| POST | /api/rooms/:code/leave | 同一訪客 Cookie 與 seat；確認移除遠端參與者後釋出名額                                     |
| POST | /api/rooms/:code/end   | 主持人 Cookie 與空物件，確認停用與清場後回 ended                                          |

400 格式、401 缺憑證、403 越權或驗證失敗、404 未找到、409 處理中、410 已結束或過期、429 限流、500 內部、502 上游回應不符、503 暫時無法服務。上游 429 映射為 503。建立每 IP 每分鐘 5 次，其他寫入合計 30 次。Workers Rate Limiting 依 Cloudflare 節點計數，無法提供全球精準配額。正式環境須使用 Turnstile 並視用量設定 WAF 與帳單告警。

## 會議生命週期

建立遠端 Meeting 後若 D1 失敗，嘗試 PATCH 為 INACTIVE。若補償也失敗或建立請求逾時，請在 Dashboard 核對近期會議並手動停用孤立項目。房間過期停止加入，新增透過 token.expires_on、更新透過頂層 expires_on，均採 RFC 3339 且不超過房間期限。一般房間和 Token 到期本身不會中斷已連線使用者，也不自動刪除資料。啟用視訊時長限制時，另由 Durable Object 到時觸發伺服器清場；上游暫時失敗時會重試。請按資料保留政策清理已結束房間，刪除房間會連帶刪除參與者對應。

主持人按本站結束按鈕後，D1 先轉 closing 阻擋新加入。Worker 停用遠端 Meeting，重新 GET 驗證 INACTIVE，查 active-session，仍有人時呼叫 kick-all 並再次查詢。確認 live_participants 為零或官方無活動場次的 404 回應後才標記 ended。這是禁止重入與在線人數的確認，場次統計可能稍後才結算。失敗維持 closing，保持主持人 Cookie 回到原連結重試。若長期失敗，核對遠端狀態與 Token 權限。單獨移除訪客不等於永久封鎖身分。
