# 架構

```mermaid
flowchart LR
  Assets[Cloudflare Static Assets] -->|程式與圖資| UI[瀏覽器 Canvas]
  UI <-->|筆畫與計分| Scoring[瀏覽器 Web Worker]
  UI <-->|房間事件與交卷| API[Cloudflare Workers API]
  API <--> DB[(D1)]
```

| 入口 | 職責 |
| --- | --- |
| `public/app.js`、`map.js`、`atlas.js`、`theme.js`、`theme-boot.js` | 畫面、圈選與地圖操作；首頁地圖；白天與夜光島兩組色票（`theme-boot.js` 在首次繪製前套用已存的主題，並在部署當下新舊檔案混用、`app.js` 起不來時自動重新載入，最多三次） |
| `public/page.js`、`trips.js`、`postmarks.js`、`invite.js` | `app.js` 用的小零件，都不碰遊戲狀態：找元素、訊息、焦點、淡入淡出與複製文字；表單預設值與一鍵出發的行程；郵戳、圓點與地名；房間邀請網址與 QR code |
| `public/controls.js`、`estimate.js` | 重畫後找回同一個控制項（依玩家 ID）；景點即時估分的面積由計分 Worker 量測，失敗不快取 |
| `public/solo-game.js`、`solo-engine.js`、`solo-worker.js` | 單人狀態與瀏覽器計分；Worker 也替即時估分算交叉筆畫的聯集面積 |
| `public/sea.js` | 海面裝飾：沿岸淺海、海名與波紋的位置和畫法，作答地圖與首頁地圖共用 |
| `public/closeup.js` | 揭曉、結算小地圖與成績圖共用的近看規則：取景遠近、避開畫面上的按鈕與郵戳、鄉鎮線與地名的位置、角落的小台灣、圖針太近時往外斜 |
| `public/daily.js` | 今日五題：以台灣日期當種子抽題、依星期決定題型；圈與點各抽一組不重複的五題；每天第一次完成的成績存在瀏覽器（`circle-daily`、`circle-daily-tap`），連續天數兩邊合計，不經伺服器 |
| `public/footprints.js`、`footprint-page.js`、`footprint-map.js` | 足跡：每個縣市與鄉鎮答對過的最好分數，圈與點分開，只存在瀏覽器（`circle-footprints`）；足跡頁與它的地圖，打開時才下載縣市線與去過縣市的鄉鎮線，關閉就釋放 |
| `public/shapes.js`、`shape-page.js`、`shape-map.js` | 看形狀猜地名：哪些地方可以出題、四個選項怎麼配；自己的畫面、題目與時鐘；輪廓與答完後的地圖。只用縣市與鄉鎮的顯示線，不經計分引擎與伺服器，進行時 `app.js` 的 `state` 是 null |
| `public/report.js` | 結算明信片的 HTML，所有玩法共用 |
| `public/touch.js` | 手機作答：辨識 LINE 內建瀏覽器、外開瀏覽器的網址參數、「徒手／描點」預設與震動長度 |
| `public/outcome.js` | 單人結算看什麼（生存與 90 秒閃電戰看題數、環島與制霸看總時間、其他看平均）、輸贏比法，以及存在瀏覽器的最佳紀錄（`circle-best`，規則版本不同就不算） |
| `public/challenge.js` | 挑戰朋友的連結：題目 ID、設定、名字與成績編在網址 `#c=` 之後，不經伺服器；`theme-boot.js` 一開頁就把它移出網址，開局前再核對題庫與規則版本 |
| `public/play-cards.js` | 首頁兩種玩法的圖卡 |
| `public/tutorial.js` | 新手教學：三張卡的文字與插圖（依手機／滑鼠、景點／行政區、主題色切換）；看過的紀錄存在瀏覽器（`circle-tutorial`） |
| `public/outlines.js` | 畫面用的精簡線條：建置時依容許誤差減點、以整公尺差分編碼，瀏覽器還原。計分不使用 |
| `public/storage.js` | 取得瀏覽器儲存空間；使用者封鎖網站資料時回傳 null，遊戲照常進行、只是不記錄 |
| `public/sound.js` | 音效：用 Web Audio 即時合成蓋章、倒數與結算音，不載入音檔；音效與震動開關存在瀏覽器（`circle-sound`） |
| `public/multi-client.js` | 多人預載、交卷、重連與揭曉 |
| `shared/scoring.js`、`rules.js` | 行政區 IoU、景點 S 曲線／點命中與最近距離、遊戲規則與排名 |
| `server/free-rooms.js`、`free-schema.sql` | 房間、玩家與逐題收件 |
| `scripts/build-static.js`、`build-cloudflare.js` | 靜態圖資分包與 Worker 打包 |
| `scripts/prepare-landmarks.js`、`data/landmarks*.json` | 觀光署來源快照、Wikidata／OSM 補充點、題包與審過的全部題庫、自動縣市精選、離線投影與版本追溯 |

單人與多人都在瀏覽器計分。多人作答期間不做背景輪詢，全員交件後揭曉；揭曉 10 秒後由房主的瀏覽器換題，房主也可提前換題；其他人約 1 秒後同步，房主沒有換題時才代為送出。揭曉回應附上當題筆跡，超過 24 KB 才改用 `/api/round`。D1 保留房間狀態、成績與筆跡；筆跡只有當題揭曉時讀得到，隨房間一起清除。筆跡在計分前就取到 0.1 公尺，送出的和自己計分的是同一份。

大廳每 4.5 秒看一次；連續沒有變動時，房主和還沒準備的人放慢到 8、12 秒，有變動或自己操作就恢復。已準備的人不放慢，因為房主隨時會開始，倒數只有六秒。房間期限在開局和換題時展延，交卷不展延，以免每次多寫一列索引。

靜態圖資分兩份：計分 Worker 下載精確的 `answerPacks`（縣市與鄉鎮各一包，單人只先準備後五題）與 `land`；地圖下載精簡的 `outlines`、題目清單裡的海岸線，以及全島視角專用的 `clues.island`。村里名單 `villages` 在選了村里或進入多人房時才下載。`_headers` 每條規則只能有一個 `*`，兩個會被 Cloudflare 忽略。

景點中繼資料使用 `level: 'landmark'`、`packs`（熱門、畢旅與主題題包）、`countyPick`（縣市精選 20 題），答案以單一靜態壓縮包 `{ id, kind: 'landmark', point }` 提供。全島可選任一題包或全部；指定縣市只開放縣市精選或全部。建置時只接受格式版本 3 的景點成品。點資料不進入行政區多邊形處理；共用 Worker 依題型選擇 scorer，解包後只保留當局題目。

`scope` 與 `pool` 決定題池，`difficulty` 決定地圖線索。景點兩種難度共用邊界：全島重用縣市包，指定縣市再讀取該縣鄉鎮包；初階另接既有地形、河川與道路管線，高階只保留邊界；畫面上初階是預設，高階叫「高手模式」。背景 canvas 快取底圖，鄉鎮包只保留最近使用的一縣；線索不改變計分。底圖依遠近簡化：每像素超過 200 m 時只畫地形、15 km 以上的河段與大水域，不畫道路；35–200 m 用既有圖塊，線條越遠越淡（`map.js` 的 `lineFade`）；更近時全部畫出。

縣市 `areaM2` 在離線 catalog 建置時計算。`SoloEngine` 初始化保存本局景點規則，全島使用原尺度，縣市 A_max 等於縣市面積；預載、重試、重啟及揭曉比較共用相同規則。API 不取得面積表。結果圖片沿用已載入的外框，不重新下載圖資。

多人交卷欄位維持 `submissionId / points / status / score / elapsed`；API 僅檢查格式及數值範圍，接收瀏覽器成績。面積與最近距離由前端重算供當題比較，不新增 D1 欄位、請求或輪詢頻率。API 建置依賴白名單仍只有入口、`free-rooms.js`、`rules.js`，不載入景點座標或幾何依賴。這是朋友同樂的信任模型，公開答案與前端分數不能防止查題或改分。

`circle-taiwan-1.1` 加入玩法 `play`（`circle` 圈選、`tap` 點選），存在房間設定 JSON，不改資料表。點選的答案是一個座標點，由瀏覽器依 `tapRulesForSettings()` 計分；伺服器只檢查點數（點選剛好一個、圈選至少三個），排名時同分比作答時間。

`circle-taiwan-1.2` 起，點選的全島鄉鎮（`roams()`）每題在題目所在的縣市裡作答：`extentForQuestion()` 給縣市範圍，`GameMap.fly()` 從全島飛進去，落地後才換上該縣市的鄉鎮界並開放作答，計分與指定縣市相同；高手模式題目不寫縣市，不飛，仍依距離計分。依距離計分時，50 分的距離由全島約 30 km 改為約 20 km。

`circle-taiwan-1.3` 起，點選的縣市、鄉鎮與村里點錯一律 0 分，也沒有名次點數；景點與高手模式的全島鄉鎮仍依距離計分。圈選的全島鄉鎮也用 `roams()` 飛進縣市，只畫該縣市的外框（`outlinesCounty()`），計分公式不變。

`circle-taiwan-1.0` 加入房間選項 `speedBonus`（快手加成），只存在房間設定 JSON 並在算名次分時套用，不新增欄位。生存模式只在單人：生存把題數設為 `SURVIVAL`（50），第三次失誤就結算。v2.0.1 的單人提示已在 v2.1.0 拿掉。

自 `circle-taiwan-0.9` 起，房間重用 `deadline` 作為當前階段期限：作答時是交卷期限，揭曉時是伺服器寫入的十秒換題期限，並以 `nextAt` 回傳。前端沿用輪詢 timer，到期呼叫既有 `next`；房主可提前、其他有效參賽者只能到期後觸發，SQL 同時檢查局／題／階段與期限，競爭請求只推進一次。結算停止輪詢，非房主點「返回大廳」才做一次同步。所有分頁暫停時沒有背景排程，恢復後再同步。

## 多人發布與房間生命週期

- `npm run release -- --output <空目錄>` 每次產生新的 `releaseId`。首頁、`environment.json`、`release.json` 與 `/api/health` 應一致。資料表結構相同時可沿用現有 D1，透過發布識別碼隔開不同版本的房間。新建資料庫時須先套用資料表結構。前一版發布包另存供回復。
- 協定 4 從當前頁面的 `data-release-id` 取得識別碼。`/api/room` 和 `/api/round` 都帶 `X-Circle-Release`。Worker 先驗證，再存取 D1。缺少識別碼回 410，舊分頁會在下次同步時停止輪詢。識別碼不同回 409，重整後才能重新連線。識別碼公開，玩家身分仍以房間 token 驗證。
- Worker 以建置時的圖資、規則、執行環境和發布識別碼寫入 `rooms.versions`。即使資料庫中有前版房間，也不能加入、恢復或讀取其答案。每次發布上限 64 間，開房在同一條 SQL 內檢查上限及新增房間。重送優先回傳原收據，只有房號碰撞且仍有空間才重抽。
- GET、POST 輪詢與恢復連線共用一次 D1 批次查詢，同時核對房間、有效玩家和可見的成績。房主關房時一併清除成員和答案。逾期房間分批清除。
