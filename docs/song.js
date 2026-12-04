// 歌曲頁：試聽製作中 → 試聽完成（滿意 / 重新試聽）→ 整首製作中 → 完成
const API = window.SONG_API_BASE;
const view = document.getElementById("view");
const id = new URLSearchParams(location.search).get("id");
let timer = null;
let lastKey = "";
let msgEl = null; // 等待中的狀態文字，輪詢時只更新它，不重建播放器

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null && c !== false) node.append(c);
  return node;
}

function render(...nodes) {
  view.replaceChildren(...nodes.filter((n) => n != null && n !== false && n !== ""));
}

function title(order) {
  return el("h1", { class: "song-title" }, `給${order.recipient}的歌`);
}

function sub(order) {
  const t = [order.occasion, order.sender && `來自 ${order.sender}`].filter(Boolean).join(" · ");
  return t ? el("p", { class: "song-sub" }, t) : null;
}

function renderLyrics(text, onlyFirst = false) {
  const box = el("div", { class: "lyrics" });
  let gotLyric = false;
  for (const line of (text || "").split("\n")) {
    const m = line.match(/^\s*\[(.+)\]\s*$/);
    if (m && onlyFirst && gotLyric) break;
    if (m) box.append(el("span", { class: "tag" }, m[1]));
    else {
      box.append(line + "\n");
      if (line.trim()) gotLyric = true;
    }
  }
  return box;
}

function waitingMsg(order) {
  const what = order.stage === "preview" ? "試聽" : "整首歌";
  if (order.status === "processing") {
    if (order.stage === "preview") return "AI 正在做 Verse 1 試聽，大約 1 分鐘…";
    return order.preview_url ? "正在從試聽接著完成整首歌，大約 2 分鐘…" : "AI 正在作曲，大約 1～3 分鐘…";
  }
  return order.queue_ahead > 0 ? `排隊中，前面還有 ${order.queue_ahead} 首歌` : `馬上開始做${what}…`;
}

function renderWaitingPreview(order) {
  msgEl = el("p", {}, waitingMsg(order));
  render(
    el("div", { class: "status" },
      el("div", { class: "spinner" }),
      el("h2", {}, `給${order.recipient}的歌`),
      msgEl,
      el("p", { class: "note" }, "會先做第一段主歌讓你試聽，滿意了再做整首。頁面會自動更新，也可以先收藏網址。"),
    ),
  );
}

async function act(path, btn, label) {
  btn.disabled = true;
  btn.textContent = label;
  try {
    const res = await fetch(`${API}/api/orders/${encodeURIComponent(id)}/${path}`, { method: "POST" });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `失敗（${res.status}）`);
    lastKey = "";
    load();
  } catch (err) {
    alert(err.message === "Failed to fetch" ? "連不上伺服器，請稍後再試" : err.message);
    lastKey = "";
    load();
  }
}

function renderPreviewReady(order) {
  const ok = el("button", { type: "button", class: "primary" }, "滿意，做成整首歌");
  ok.addEventListener("click", () => act("confirm", ok, "送出中…"));

  const retry = el("button", { type: "button", class: "secondary" },
    order.previews_left > 0 ? `換一個版本再試聽（剩 ${order.previews_left} 次）` : "已用完重新試聽次數");
  retry.disabled = order.previews_left <= 0;
  retry.addEventListener("click", () => act("retry", retry, "送出中…"));

  render(
    title(order),
    sub(order),
    el("p", { class: "preview-badge" }, "試聽：第一段主歌"),
    el("audio", { controls: "", preload: "auto", src: order.preview_url }),
    el("p", { class: "note" }, "滿意的話，整首會從這段試聽「接著唱下去」，聲音和曲調都會延續。不滿意可以換一個版本，歌聲和編曲都會重新生成。"),
    renderLyrics(order.lyrics, true),
    el("div", { class: "review-actions" }, retry),
    ok,
  );
}

function renderWaitingFull(order) {
  msgEl = el("p", { class: "song-sub" }, waitingMsg(order));
  render(
    title(order),
    el("div", { class: "status compact" }, el("div", { class: "spinner" }), msgEl),
    order.preview_url && el("p", { class: "preview-badge" }, "等待時可以再聽一次試聽"),
    order.preview_url && el("audio", { controls: "", preload: "metadata", src: order.preview_url }),
    renderLyrics(order.lyrics),
  );
}

function renderDone(order) {
  document.title = `給${order.recipient}的歌`;
  const share = el("button", { type: "button" }, "複製分享連結");
  share.addEventListener("click", async () => {
    try {
      if (navigator.share) await navigator.share({ title: document.title, url: location.href });
      else { await navigator.clipboard.writeText(location.href); share.textContent = "已複製"; }
    } catch { /* 使用者取消 */ }
  });

  render(
    title(order),
    sub(order),
    el("audio", { controls: "", preload: "metadata", src: order.audio_url }),
    renderLyrics(order.lyrics),
    el("div", { class: "actions" },
      share,
      el("a", { href: order.audio_url, download: `給${order.recipient}的歌.mp3` }, "下載 mp3"),
    ),
  );
}

function renderError(text) {
  render(el("div", { class: "status" }, el("h2", {}, "😢"), el("p", {}, text)));
}

async function load() {
  clearTimeout(timer);
  if (!id) return renderError("連結不完整，找不到歌曲編號。");
  try {
    const res = await fetch(`${API}/api/orders/${encodeURIComponent(id)}`);
    const order = await res.json();
    if (!res.ok) return renderError(order.error || "找不到這首歌。");

    const waiting = order.status === "queued" || order.status === "processing";
    const key = `${order.status}|${order.stage}|${order.preview_url || ""}`;
    if (key === lastKey) {
      if (waiting && msgEl) msgEl.textContent = waitingMsg(order);
    } else {
      lastKey = key;
      msgEl = null;
      if (order.status === "done") renderDone(order);
      else if (order.status === "failed") renderError("很抱歉，這首歌生成失敗了。請回首頁再試一次。");
      else if (order.status === "preview_ready") renderPreviewReady(order);
      else if (order.stage === "full") renderWaitingFull(order);
      else renderWaitingPreview(order);
    }
    if (waiting) timer = setTimeout(load, 5000);
  } catch {
    if (!lastKey) renderError("連不上伺服器，稍後會自動重試…");
    timer = setTimeout(load, 15000);
  }
}

load();
