const form = document.getElementById("order");
const errorEl = document.getElementById("error");

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.textContent = "";

  const data = Object.fromEntries(new FormData(form).entries());
  if (!data.recipient.trim()) {
    errorEl.textContent = "請填寫要送給誰";
    form.recipient.focus();
    return;
  }
  if (!data.story.trim() && !data.custom_lyrics.trim()) {
    errorEl.textContent = "請寫一些故事或回憶，或直接提供歌詞";
    form.story.focus();
    return;
  }

  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "送出中…";
  try {
    const res = await fetch(`${window.SONG_API_BASE}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `送出失敗（${res.status}）`);
    location.href = `song.html?id=${encodeURIComponent(out.id)}`;
  } catch (err) {
    errorEl.textContent = err.message === "Failed to fetch" ? "連不上伺服器，請稍後再試" : err.message;
    btn.disabled = false;
    btn.textContent = "開始寫歌";
  }
});
