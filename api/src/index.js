// 客製歌曲 API（Cloudflare Worker + D1 + R2）
//
import { draftLyrics } from "./lyrics.js";

// 公開端點（前端用）：
//   POST /api/lyrics                  用 Gemini 寫歌詞草稿（使用者確認後才送單）
//   POST /api/orders                  建立訂單
//   GET  /api/orders/:id              查訂單狀態 / 歌詞 / 音檔網址
//   GET  /api/audio/:id               串流音檔（支援 Range）
// 生成端點（本地 worker 用，需 Authorization: Bearer WORKER_SECRET）：
//   POST /api/worker/claim            領取下一筆排隊中的訂單
//   PUT  /api/worker/orders/:id/audio 上傳 mp3
//   POST /api/worker/orders/:id/complete  { lyrics }
//   POST /api/worker/orders/:id/fail      { error }

const GENRES = ["ballad", "pop", "acoustic", "rock", "rnb", "folk", "edm", "jazz"];
const VOICES = ["female", "male", "duet"];
const LIMITS = {
  recipient: 30, sender: 30, relationship: 30, occasion: 30, story: 1000, custom_lyrics: 3000,
};

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      const res = await route(request, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      console.error(err);
      return json({ error: "伺服器錯誤" }, 500, cors);
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = request.method;
  let p;

  if (m === "POST" && path === "/api/lyrics") return createLyrics(request, env);
  if (m === "POST" && path === "/api/orders") return createOrder(request, env);
  if (m === "GET" && (p = match(path, /^\/api\/orders\/([0-9a-f-]{36})$/))) return getOrder(p[1], request, env);
  if ((m === "GET" || m === "HEAD") && (p = match(path, /^\/api\/audio\/([0-9a-f-]{36})$/))) return getAudio(p[1], request, env);

  if (path.startsWith("/api/worker/")) {
    if (!isWorker(request, env)) return json({ error: "unauthorized" }, 401);
    if (m === "POST" && path === "/api/worker/claim") return claim(env);
    if (m === "PUT" && (p = match(path, /^\/api\/worker\/orders\/([0-9a-f-]{36})\/audio$/))) return putAudio(p[1], request, env);
    if (m === "POST" && (p = match(path, /^\/api\/worker\/orders\/([0-9a-f-]{36})\/complete$/))) return complete(p[1], request, env);
    if (m === "POST" && (p = match(path, /^\/api\/worker\/orders\/([0-9a-f-]{36})\/fail$/))) return fail(p[1], request, env);
  }

  if (path === "" || path === "/api/health") return json({ ok: true });
  return json({ error: "not found" }, 404);
}

// ---------- 公開端點 ----------

async function createLyrics(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "格式錯誤" }, 400); }
  const o = {};
  for (const field of ["recipient", "sender", "relationship", "occasion", "story"]) {
    o[field] = String(body[field] ?? "").trim().slice(0, LIMITS[field]);
  }
  if (!o.recipient) return json({ error: "請填寫要送給誰" }, 400);
  if (!o.story) return json({ error: "請寫一些故事或回憶" }, 400);
  o.genre = GENRES.includes(body.genre) ? body.genre : "ballad";

  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const now = Date.now();
  const limit = parseInt(env.DAILY_LYRICS_LIMIT_PER_IP || "20", 10);
  const { n } = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM lyric_drafts WHERE ip = ? AND created_at > ?"
  ).bind(ip, now - 86400_000).first();
  if (n >= limit) return json({ error: `今天寫歌詞的次數已達上限（${limit} 次），請明天再來` }, 429);
  await env.DB.prepare("INSERT INTO lyric_drafts (ip, created_at) VALUES (?, ?)").bind(ip, now).run();

  try {
    return json({ lyrics: await draftLyrics(o, env) });
  } catch (err) {
    console.error("draftLyrics", err);
    return json({ error: "AI 寫歌詞暫時失敗，請稍後再試，或展開「我想自己寫歌詞」" }, 502);
  }
}

async function createOrder(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "格式錯誤" }, 400); }

  const o = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    o[field] = String(body[field] ?? "").trim();
    if (o[field].length > max) return json({ error: `${field} 超過 ${max} 字` }, 400);
  }
  if (!o.recipient) return json({ error: "請填寫要送給誰" }, 400);
  if (!o.story && !o.custom_lyrics) return json({ error: "請寫一些故事或回憶，或直接提供歌詞" }, 400);
  o.genre = GENRES.includes(body.genre) ? body.genre : "ballad";
  o.voice = VOICES.includes(body.voice) ? body.voice : "female";

  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const now = Date.now();
  const limit = parseInt(env.DAILY_LIMIT_PER_IP || "5", 10);
  const { n } = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM orders WHERE ip = ? AND created_at > ?"
  ).bind(ip, now - 86400_000).first();
  if (n >= limit) return json({ error: `今天已達上限（每天 ${limit} 首），請明天再來` }, 429);

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO orders (id, recipient, sender, relationship, occasion, story, genre, voice, custom_lyrics, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, o.recipient, o.sender, o.relationship, o.occasion, o.story, o.genre, o.voice, o.custom_lyrics, ip, now).run();

  return json({ id }, 201);
}

async function getOrder(id, request, env) {
  const row = await env.DB.prepare(
    "SELECT id, status, recipient, sender, occasion, lyrics, audio_key, created_at, finished_at FROM orders WHERE id = ?"
  ).bind(id).first();
  if (!row) return json({ error: "找不到這首歌" }, 404);

  const out = {
    id: row.id,
    status: row.status,
    recipient: row.recipient,
    sender: row.sender,
    occasion: row.occasion,
    created_at: row.created_at,
    finished_at: row.finished_at,
  };
  if (row.status === "queued") {
    const { n } = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM orders WHERE status IN ('queued','processing') AND created_at < ?"
    ).bind(row.created_at).first();
    out.queue_ahead = n;
  }
  if (row.status === "done") {
    out.lyrics = row.lyrics;
    out.audio_url = `${new URL(request.url).origin}/api/audio/${row.id}`;
  }
  return json(out);
}

async function getAudio(id, request, env) {
  const row = await env.DB.prepare("SELECT audio_key, recipient FROM orders WHERE id = ? AND status = 'done'").bind(id).first();
  if (!row || !row.audio_key) return json({ error: "not found" }, 404);

  const headers = new Headers();
  headers.set("Content-Type", "audio/mpeg");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=86400");
  const filename = encodeURIComponent(`給${row.recipient}的歌.mp3`);
  headers.set("Content-Disposition", `inline; filename*=UTF-8''${filename}`);

  if (!env.AUDIO) return serveFromKV(row.audio_key, request, env, headers);

  const obj = await env.AUDIO.get(row.audio_key, { range: request.headers });
  if (!obj) return json({ error: "not found" }, 404);
  headers.set("ETag", obj.httpEtag);

  if (obj.range && request.headers.has("Range")) {
    const start = obj.range.offset ?? 0;
    const end = start + (obj.range.length ?? obj.size - start) - 1;
    headers.set("Content-Range", `bytes ${start}-${end}/${obj.size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(request.method === "HEAD" ? null : obj.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response(request.method === "HEAD" ? null : obj.body, { status: 200, headers });
}

async function serveFromKV(key, request, env, headers) {
  const buf = await env.AUDIO_KV.get(key, { type: "arrayBuffer", cacheTtl: 3600 });
  if (!buf) return json({ error: "not found" }, 404);
  const size = buf.byteLength;

  const m = (request.headers.get("Range") || "").match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start, end;
    if (m[1]) { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; }
    else { start = Math.max(0, size - +m[2]); end = size - 1; }
    if (start > end || start >= size) {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(request.method === "HEAD" ? null : buf.slice(start, end + 1), { status: 206, headers });
  }
  headers.set("Content-Length", String(size));
  return new Response(request.method === "HEAD" ? null : buf, { status: 200, headers });
}

// ---------- worker 端點 ----------

async function claim(env) {
  const now = Date.now();
  const staleMs = parseInt(env.STALE_MINUTES || "20", 10) * 60_000;
  // worker 中途掛掉的訂單重新排隊
  await env.DB.prepare(
    "UPDATE orders SET status = 'queued', started_at = NULL WHERE status = 'processing' AND started_at < ?"
  ).bind(now - staleMs).run();

  // 原子領取：只有仍是 queued 的那筆會被改成 processing
  const row = await env.DB.prepare(
    `UPDATE orders SET status = 'processing', started_at = ?
     WHERE id = (SELECT id FROM orders WHERE status = 'queued' ORDER BY created_at LIMIT 1)
       AND status = 'queued'
     RETURNING id, recipient, sender, relationship, occasion, story, genre, voice, custom_lyrics`
  ).bind(now).first();

  return json({ order: row || null });
}

async function putAudio(id, request, env) {
  const row = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(id).first();
  if (!row || row.status !== "processing") return json({ error: "訂單不在處理中" }, 409);
  const key = `songs/${id}.mp3`;
  if (env.AUDIO) {
    await env.AUDIO.put(key, request.body, { httpMetadata: { contentType: "audio/mpeg" } });
  } else {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > 24 * 1024 * 1024) return json({ error: "音檔超過 KV 上限 25MB" }, 413);
    await env.AUDIO_KV.put(key, buf);
  }
  await env.DB.prepare("UPDATE orders SET audio_key = ? WHERE id = ?").bind(key, id).run();
  return json({ ok: true, key });
}

async function complete(id, request, env) {
  const { lyrics = "" } = await request.json().catch(() => ({}));
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'done', lyrics = ?, finished_at = ? WHERE id = ? AND status = 'processing' AND audio_key != ''"
  ).bind(String(lyrics).slice(0, 5000), Date.now(), id).run();
  if (!res.meta.changes) return json({ error: "無法完成：訂單狀態不對或尚未上傳音檔" }, 409);
  return json({ ok: true });
}

async function fail(id, request, env) {
  const { error = "" } = await request.json().catch(() => ({}));
  await env.DB.prepare(
    "UPDATE orders SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'processing'"
  ).bind(String(error).slice(0, 1000), Date.now(), id).run();
  return json({ ok: true });
}

// ---------- 工具 ----------

function match(path, re) { return path.match(re); }

function isWorker(request, env) {
  const auth = request.headers.get("Authorization") || "";
  return !!env.WORKER_SECRET && auth === `Bearer ${env.WORKER_SECRET}`;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = {
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Range",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length",
    "Vary": "Origin",
  };
  if (allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extra },
  });
}
