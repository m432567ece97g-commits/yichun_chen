# 全台股清算價值 Top 100 — 免費雲端部署指南（Mac 休眠／關機也能用 iPhone 控制）

本專案已整合為**單一 Docker 雲端服務**（FastAPI 同時提供 API 與 React 網頁），部署完成後不論你的 Mac 是休眠還是關機，只要打開 iPhone Safari（Wi-Fi 或 5G 皆可）就能 24 小時隨時查看排行榜、篩選與手動更新。

---

## 步驟一：將 `liquidation-top100` 上傳到你的 GitHub（可設為 Private 私人倉庫）

1. 前往 [https://github.com/new](https://github.com/new) 建立一個新倉庫（例如命名為 `tw-liquidation-top100`，權限選 **Private** 即可）。
2. 在 Mac 終端機執行以下指令（把 `<你的GitHub帳號>` 換成你的帳號）：
   ```bash
   cd ~/Desktop/stockfight/liquidation-top100
   git remote add origin https://github.com/<你的GitHub帳號>/tw-liquidation-top100.git
   git push -u origin main
   ```

---

## 步驟二：5 分鐘免費部署到 Render（推薦，免綁信用卡）

1. 前往 [https://render.com](https://render.com)，使用你的 **GitHub 帳號**登入。
2. 點右上角 **New +** → 選擇 **Blueprint**（或 **Web Service**）。
3. 連結剛剛建立的 `tw-liquidation-top100` 倉庫：
   - 若選 **Blueprint**：會自動讀取專案內的 `render.yaml`（自動選用 **Free 免費方案**＋**Singapore 新加坡機房**，連回台灣證交所速度最快！），按 **Apply** 即可。
   - 若選 **Web Service**：Runtime 選 **Docker**、Region 選 **Singapore**、Instance Type 選 **Free**，按 **Create Web Service**。
4. 等待約 3～5 分鐘建置完成，畫面上方會出現你的專屬網址，例如：
   ```
   https://tw-liquidation-top100.onrender.com
   ```

### （選用）幫網頁加上私人密碼保護
如果你不希望陌生人連到你的網址：
1. 在 Render 專案頁面點左側 **Environment**。
2. 找到 `APP_PASSWORD` 填入你自訂的密碼（例如 `mysecret123`）並按 **Save Changes**。
3. 之後用 iPhone 打開網頁時會跳出密碼框（帳號隨意填、密碼填你設的密碼），可用 iPhone Face ID 自動記住！

---

## 步驟三：加入 iPhone 主畫面（變成專屬 App）

1. 用 iPhone **Safari** 開啟你的 Render 網址（`https://...onrender.com`）。
2. 點畫面最下方中間的 **「分享（↑）」** → **「加入主畫面」** → **「新增」**。
3. 以後不論 Mac 有沒有開機、人在不在家，點桌面的 **「清算價值100」** 圖示就能隨時查詢與更新！

> **小提醒（免費方案休眠特性）**：Render Free 方案閒置 15 分鐘會自動休眠，下次從 iPhone 點開時約需等 20～30 秒喚醒並自動抓取最新台股收盤資料；喚醒後所有篩選與走勢切換皆為毫秒級反應。
