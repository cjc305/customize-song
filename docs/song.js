const view = document.getElementById("view");
const id = new URLSearchParams(location.search).get("id");
let timer = null;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}

function render(...nodes) {
  view.replaceChildren(...nodes);
}

function renderWaiting(order) {
  const msg = order.status === "processing"
    ? "AI 正在為你作詞作曲，大約需要幾分鐘…"
    : order.queue_ahead > 0
      ? `排隊中，前面還有 ${order.queue_ahead} 首歌`
      : "排隊中，馬上就輪到你";
  render(
    el("div", { class: "status" },
      el("div", { class: "spinner" }),
      el("h2", {}, `給${order.recipient}的歌`),
      el("p", {}, msg),
      el("p", { class: "note" }, "這個頁面會自動更新。你可以先收藏網址，稍後再回來聽。"),
    ),
  );
}

function renderLyrics(text) {
  const box = el("div", { class: "lyrics" });
  for (const line of (text || "").split("\n")) {
    const m = line.match(/^\s*\[(.+)\]\s*$/);
    if (m) box.append(el("span", { class: "tag" }, m[1]));
    else box.append(line + "\n");
  }
  return box;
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
    el("h1", { class: "song-title" }, `給${order.recipient}的歌`),
    el("p", { class: "song-sub" }, [order.occasion, order.sender && `來自 ${order.sender}`].filter(Boolean).join(" · ")),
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
  if (!id) return renderError("連結不完整，找不到歌曲編號。");
  try {
    const res = await fetch(`${window.SONG_API_BASE}/api/orders/${encodeURIComponent(id)}`);
    const order = await res.json();
    if (!res.ok) return renderError(order.error || "找不到這首歌。");

    if (order.status === "done") return renderDone(order);
    if (order.status === "failed") return renderError("很抱歉，這首歌生成失敗了。請回首頁再試一次。");
    renderWaiting(order);
    timer = setTimeout(load, 8000);
  } catch {
    renderError("連不上伺服器，稍後會自動重試…");
    timer = setTimeout(load, 15000);
  }
}

load();
