-- 訂單表：一筆訂單 = 一首客製歌
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,          -- 隨機 UUID，同時作為私人歌曲連結
  status        TEXT NOT NULL DEFAULT 'queued',  -- queued | processing | preview_ready | done | failed
  stage         TEXT NOT NULL DEFAULT 'full',    -- preview | full（queued/processing 時表示在做哪個階段）
  preview_key   TEXT NOT NULL DEFAULT '',        -- 目前的 Verse 1 試聽
  pending_preview_key TEXT NOT NULL DEFAULT '',  -- 上傳中的試聽
  preview_count INTEGER NOT NULL DEFAULT 0,
  recipient     TEXT NOT NULL,             -- 送給誰（名字）
  sender        TEXT NOT NULL DEFAULT '',  -- 誰送的
  relationship  TEXT NOT NULL DEFAULT '',  -- 關係：媽媽、伴侶、朋友…
  occasion      TEXT NOT NULL DEFAULT '',  -- 場合：生日、週年…
  story         TEXT NOT NULL DEFAULT '',  -- 回憶、想說的話
  genre         TEXT NOT NULL DEFAULT 'ballad',
  voice         TEXT NOT NULL DEFAULT 'female',
  custom_lyrics TEXT NOT NULL DEFAULT '',  -- 使用者自備歌詞（可空）
  lyrics        TEXT NOT NULL DEFAULT '',  -- 最終演唱的歌詞
  audio_key     TEXT NOT NULL DEFAULT '',  -- R2 物件 key
  error         TEXT NOT NULL DEFAULT '',
  ip            TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  started_at    INTEGER,
  finished_at   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_ip_created ON orders (ip, created_at);

-- 歌詞草稿呼叫紀錄（只用來限流，不存內容）
CREATE TABLE IF NOT EXISTS lyric_drafts (
  ip         TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lyric_drafts_ip_created ON lyric_drafts (ip, created_at);
