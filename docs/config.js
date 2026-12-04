// API 位址：本機開發用 wrangler dev；部署後改成你的 Worker 網址
// 例如 https://customize-song-api.<你的帳號>.workers.dev
window.SONG_API_BASE =
  location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "http://127.0.0.1:8787"
    : "https://customize-song-api.REPLACE_ME.workers.dev";
