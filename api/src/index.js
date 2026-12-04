// 客製歌曲 API（Cloudflare Worker + D1 + R2）
//
import { draftLyrics } from "./lyrics.js";
import { GENRES } from "./genres.js";

// 公開端點（前端用）：
//   POST /api/lyrics                  用 Gemini 寫歌詞草稿（使用者確認後才送單）
//   POST /api/orders                  建立訂單（直接做整首；試聽流程已停用，端點保留）
//   GET  /api/orders/:id              查訂單狀態 / 歌詞 / 試聽與整首音檔網址
//   POST /api/orders/:id/confirm      試聽滿意 → 排隊做整首（從試聽延伸）
//   POST /api/orders/:id/retry        重新試聽（換一個版本，最多 MAX_PREVIEWS 次）
//   GET  /api/audio/:id[?kind=preview] 串流音檔（支援 Range）
// 生成端點（本地 worker 用，需 Authorization: Bearer WORKER_SECRET）：
//   POST /api/worker/claim            領取下一筆排隊中的工作（試聽優先），回傳 stage
//   PUT  /api/worker/orders/:id/audio?kind=preview|full  上傳 mp3
//   POST /api/worker/orders/:id/preview_done  { lyrics }
//   POST /api/worker/orders/:id/complete      { lyrics }
//   POST /api/worker/orders/:id/fail          { error }
//
// 狀態：queued / processing（搭配 stage = preview | full）→ preview_ready → … → done / failed

const VOICES = ["female", "male", "duet"];
const MAX_PREVIEWS = 3;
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
  if (m === "POST" && (p = match(path, /^\/api\/orders\/([0-9a-f-]{36})\/confirm$/))) return confirmOrder(p[1], env);
  if (m === "POST" && (p = match(path, /^\/api\/orders\/([0-9a-f-]{36})\/retry$/))) return retryPreview(p[1], env);
  if ((m === "GET" || m === "HEAD") && (p = match(path, /^\/api\/audio\/([0-9a-f-]{36})$/))) return getAudio(p[1], url, request, env);

  if (path.startsWith("/api/worker/")) {
    if (!isWorker(request, env)) return json({ error: "unauthorized" }, 401);
    if (m === "POST" && path === "/api/worker/claim") return claim(env);
    if (m === "PUT" && (p = match(path, /^\/api\/worker\/orders\/([0-9a-f-]{36})\/audio$/))) return putAudio(p[1], request, env);
    if (m === "POST" && (p = match(path, /^\/api\/worker\/orders\/([0-9a-f-]{36})\/preview_done$/))) return previewDone(p[1], request, env);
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
  const limit = parseInt(env.DAILY_LYRICS_LIMIT_PER_IP || "0", 10); // 0 = 不限制
  if (limit > 0) {
    const { n } = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM lyric_drafts WHERE ip = ? AND created_at > ?"
    ).bind(ip, now - 86400_000).first();
    if (n >= limit) return json({ error: `今天寫歌詞的次數已達上限（${limit} 次），請明天再來` }, 429);
  }
  await env.DB.prepare("INSERT INTO lyric_drafts (ip, created_at) VALUES (?, ?)").bind(ip, now).run();

  try {
    return json({ lyrics: await draftLyrics(o, env) });
  } catch (err) {
    console.error("draftLyrics", err);
    return json({ error: "AI 寫歌詞暫時失敗，請稍後再試，或展開「我已經有歌詞了」" }, 502);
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
  const limit = parseInt(env.DAILY_LIMIT_PER_IP || "0", 10); // 0 = 不限制
  if (limit > 0) {
    const { n } = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM orders WHERE ip = ? AND created_at > ?"
    ).bind(ip, now - 86400_000).first();
    if (n >= limit) return json({ error: `今天已達上限（每天 ${limit} 首），請明天再來` }, 429);
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO orders (id, stage, recipient, sender, relationship, occasion, story, genre, voice, custom_lyrics, ip, created_at)
     VALUES (?, 'full', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, o.recipient, o.sender, o.relationship, o.occasion, o.story, o.genre, o.voice, o.custom_lyrics, ip, now).run();

  return json({ id }, 201);
}

async function getOrder(id, request, env) {
  const row = await env.DB.prepare(
    `SELECT id, status, stage, recipient, sender, occasion, lyrics, custom_lyrics, audio_key, preview_key, preview_count,
            created_at, finished_at FROM orders WHERE id = ?`
  ).bind(id).first();
  if (!row) return json({ error: "找不到這首歌" }, 404);

  const origin = new URL(request.url).origin;
  const out = {
    id: row.id,
    status: row.status,
    stage: row.stage,
    recipient: row.recipient,
    sender: row.sender,
    occasion: row.occasion,
    created_at: row.created_at,
    finished_at: row.finished_at,
    previews_left: Math.max(0, MAX_PREVIEWS - (row.preview_count || 0)),
  };
  if (row.status === "queued") {
    // 試聽優先處理，所以試聽只算前面的試聽；整首算前面所有工作
    const q = row.stage === "preview"
      ? "SELECT COUNT(*) AS n FROM orders WHERE (status = 'processing' OR (status = 'queued' AND stage = 'preview')) AND created_at < ?"
      : "SELECT COUNT(*) AS n FROM orders WHERE status IN ('queued','processing') AND created_at < ?";
    out.queue_ahead = (await env.DB.prepare(q).bind(row.created_at).first()).n;
  }
  if (row.preview_key) out.preview_url = `${origin}/api/audio/${row.id}?kind=preview&v=${row.preview_count}`;
  // 製作中還沒有 worker 回傳的歌詞，先顯示使用者確認過的歌詞
  if (row.lyrics || row.custom_lyrics) out.lyrics = row.lyrics || row.custom_lyrics;
  if (row.status === "done") out.audio_url = `${origin}/api/audio/${row.id}`;
  return json(out);
}

async function confirmOrder(id, env) {
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'queued', stage = 'full' WHERE id = ? AND status = 'preview_ready'"
  ).bind(id).run();
  if (!res.meta.changes) return json({ error: "目前無法確認（試聽還沒好或已經在做整首）" }, 409);
  return json({ ok: true });
}

async function retryPreview(id, env) {
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'queued', stage = 'preview' WHERE id = ? AND status = 'preview_ready' AND preview_count < ?"
  ).bind(id, MAX_PREVIEWS).run();
  if (!res.meta.changes) return json({ error: `重新試聽最多 ${MAX_PREVIEWS} 次` }, 409);
  return json({ ok: true });
}

async function getAudio(id, url, request, env) {
  const preview = url.searchParams.get("kind") === "preview";
  const row = await env.DB.prepare("SELECT status, audio_key, preview_key, recipient FROM orders WHERE id = ?").bind(id).first();
  const key = !row ? "" : preview ? row.preview_key : row.status === "done" ? row.audio_key : "";
  if (!key) return json({ error: "not found" }, 404);

  const headers = new Headers();
  headers.set("Content-Type", "audio/mpeg");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=86400");
  const filename = encodeURIComponent(`給${row.recipient}的歌${preview ? "（試聽）" : ""}.mp3`);
  headers.set("Content-Disposition", `inline; filename*=UTF-8''${filename}`);

  if (!env.AUDIO) return serveFromKV(key, request, env, headers);

  const obj = await env.AUDIO.get(key, { range: request.headers });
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
     WHERE id = (SELECT id FROM orders WHERE status = 'queued'
                 ORDER BY (stage = 'preview') DESC, created_at LIMIT 1)
       AND status = 'queued'
     RETURNING id, stage, recipient, sender, relationship, occasion, story, genre, voice, custom_lyrics,
               lyrics, preview_key, preview_count`
  ).bind(now).first();

  return json({ order: row || null });
}

async function putAudio(id, request, env) {
  const kind = new URL(request.url).searchParams.get("kind") === "preview" ? "preview" : "full";
  const row = await env.DB.prepare("SELECT status, stage, preview_count FROM orders WHERE id = ?").bind(id).first();
  if (!row || row.status !== "processing" || row.stage !== kind) return json({ error: "訂單不在這個處理階段" }, 409);
  // 試聽每版用不同 key，避免 KV 快取播到舊版本
  const key = kind === "preview" ? `previews/${id}-${(row.preview_count || 0) + 1}.mp3` : `songs/${id}.mp3`;
  if (env.AUDIO) {
    await env.AUDIO.put(key, request.body, { httpMetadata: { contentType: "audio/mpeg" } });
  } else {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > 24 * 1024 * 1024) return json({ error: "音檔超過 KV 上限 25MB" }, 413);
    await env.AUDIO_KV.put(key, buf);
  }
  const col = kind === "preview" ? "pending_preview_key" : "audio_key";
  await env.DB.prepare(`UPDATE orders SET ${col} = ? WHERE id = ?`).bind(key, id).run();
  return json({ ok: true, key });
}

async function previewDone(id, request, env) {
  const { lyrics = "" } = await request.json().catch(() => ({}));
  const res = await env.DB.prepare(
    `UPDATE orders SET status = 'preview_ready', preview_key = pending_preview_key, pending_preview_key = '',
            preview_count = preview_count + 1, lyrics = ?
     WHERE id = ? AND status = 'processing' AND stage = 'preview' AND pending_preview_key != ''`
  ).bind(String(lyrics).slice(0, 5000), id).run();
  if (!res.meta.changes) return json({ error: "無法完成試聽：狀態不對或尚未上傳" }, 409);
  return json({ ok: true });
}

async function complete(id, request, env) {
  const { lyrics = "" } = await request.json().catch(() => ({}));
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'done', lyrics = ?, finished_at = ? WHERE id = ? AND status = 'processing' AND stage = 'full' AND audio_key != ''"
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
