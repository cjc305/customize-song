# customize_song — AI 客製中文歌曲網站

使用者填寫故事 → AI 寫歌詞 → 本機 ACE-Step 1.5 生成歌曲 → 取得專屬播放連結。
全部使用免費資源。

## 架構

```
使用者 ─→ docs/（GitHub Pages，靜態網頁）
           │ fetch
           ▼
        api/（Cloudflare Worker + D1 訂單 + R2 或 KV 音檔，免費額度）
           ▲ 輪詢領單 / 上傳 mp3（Bearer WORKER_SECRET）
           │
        worker/（你的電腦，RTX 3060，常駐 ACE-Step 1.5）
           └─ 歌詞：Gemini 免費 API（選填），沒有就用模板
```

本機不需要對外開 port，worker 是主動向 API 拉訂單。電腦關機時訂單會排隊，開機後自動處理；
worker 中途掛掉的訂單 20 分鐘後會自動重新排隊。

| 資料夾 | 內容 |
|---|---|
| `docs/` | 前端：`index.html` 表單、`song.html` 播放頁、`config.js` API 位址 |
| `api/` | Cloudflare Worker：`src/index.js`、`schema.sql`、`wrangler.toml` |
| `worker/` | 本地生成：`worker.py`、`lyrics.py`、`run_worker.bat`、`.env.example` |
| `ACE-Step-1.5/` | 上游模型（不進 git，見下方安裝） |
| `test_zh_songs.py` | 單純測試中文生成品質的腳本 |

## 線上網址

- 前端：https://cjc305.github.io/customize-song/
- API：https://customize-song-api.cjc305.workers.dev

## 本機開發

前置：Node.js、Python、`python -m pip install --user uv`

```powershell
# 1. 模型（一次性，約 10GB）
git clone --depth 1 https://github.com/ACE-Step/ACE-Step-1.5.git
cd ACE-Step-1.5; python -m uv sync; python -m uv run acestep-download; cd ..

# 2. API
cd api; npm install
"WORKER_SECRET=<隨機字串>" | Out-File -Encoding ascii .dev.vars
npm run db:init:local
npm run dev            # http://127.0.0.1:8787

# 3. 前端（另開終端）
npx http-server docs -p 8080 -c-1   # http://localhost:8080

# 4. Worker（另開終端）
copy worker\.env.example worker\.env   # 填入同一個 WORKER_SECRET
worker\run_worker.bat                  # 加 --once 只處理現有訂單就結束
```

## 部署（全部免費）

### Cloudflare（API）
需要一個 Cloudflare 帳號（免費）。

```powershell
cd api
npx wrangler login
npx wrangler d1 create customize-song        # 把回傳的 database_id 填進 wrangler.toml
npx wrangler kv namespace create AUDIO_KV     # 免綁卡；或啟用 R2 後改用 r2 bucket（見 wrangler.toml 註解）
npm run db:init:remote
npx wrangler secret put WORKER_SECRET        # 輸入一組新的長隨機字串
npm run deploy                               # 得到 https://customize-song-api.<帳號>.workers.dev
```

再把 `wrangler.toml` 的 `ALLOWED_ORIGINS` 加上 `https://<你的 GitHub 帳號>.github.io`，重新 `npm run deploy`。

> 音檔目前存在 Workers KV（免綁卡，1GB、每天 1000 次寫入）。R2 要在後台綁付款方式啟用（10GB 免費），
> 啟用後建立 bucket、取消 `wrangler.toml` 的 R2 註解再部署即可；API 會自動優先用 R2。舊歌仍在 KV，需要的話再搬。

### GitHub Pages（前端）
1. 修改 `docs/config.js` 的正式 API 網址。
2. 推到 GitHub（public repo），Settings → Pages → Source 選 `Deploy from a branch`，分支 `main`、資料夾 `/docs`。

### 本地 worker
`worker/.env` 的 `API_BASE` 改成正式 Worker 網址、`WORKER_SECRET` 改成正式那組，執行 `run_worker.bat`。
想開機自動跑可以用「工作排程器」建立登入時執行的工作。

## 實測數據（RTX 3060 12GB, Windows）

- 一首 1.5–2 分鐘的歌約 2–3 分鐘生成（LM 1.7B，PyTorch backend；Windows 無 Triton 所以不能用 vLLM）
- 模型載入約 30 秒（worker 常駐只載一次）
- 換 `LM_MODEL=acestep-5Hz-lm-0.6B` 可更快，品質可能略降

## 尚未做

- 金流（綠界 / Stripe）、email 通知
- 防機器人（Cloudflare Turnstile，免費）——目前只有每 IP 每日 5 首的限制
- 一次生成多版本讓使用者挑
