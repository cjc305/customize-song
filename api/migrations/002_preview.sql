-- 試聽流程：先做 Verse 1 試聽，確認後從試聽延伸成整首
ALTER TABLE orders ADD COLUMN stage TEXT NOT NULL DEFAULT 'full';           -- preview | full
ALTER TABLE orders ADD COLUMN preview_key TEXT NOT NULL DEFAULT '';         -- 目前顯示的試聽
ALTER TABLE orders ADD COLUMN pending_preview_key TEXT NOT NULL DEFAULT ''; -- 上傳中、尚未確認完成的試聽
ALTER TABLE orders ADD COLUMN preview_count INTEGER NOT NULL DEFAULT 0;
