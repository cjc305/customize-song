// 兩步驟：1. 填資料 → AI 寫歌詞草稿　2. 確認 / 修改歌詞 → 建立訂單
const API = window.SONG_API_BASE;
const form = document.getElementById("order");
const errorEl = document.getElementById("error");
const review = document.getElementById("review");
const lyricsEl = document.getElementById("lyrics");
const countEl = document.getElementById("lyrics-count");
const reviewErr = document.getElementById("review-error");
const btnNext = form.querySelector("button[type=submit]");
const btnBack = document.getElementById("back");
const btnRegen = document.getElementById("regen");
const btnConfirm = document.getElementById("confirm");

function formData() {
  // disabled 的「請選擇」不會出現在 FormData，補成空字串
  return { occasion: "", ...Object.fromEntries(new FormData(form).entries()) };
}

function friendly(err) {
  return err.message === "Failed to fetch" ? "連不上伺服器，請稍後再試" : err.message;
}

async function post(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `請求失敗（${res.status}）`);
  return out;
}

function busy(btn, on, label) {
  btn.disabled = on;
  if (label) btn.textContent = label;
}

function updateCount() {
  countEl.textContent = lyricsEl.value.length;
}
lyricsEl.addEventListener("input", updateCount);

function showReview(text) {
  lyricsEl.value = text;
  updateCount();
  reviewErr.textContent = "";
  form.hidden = true;
  review.hidden = false;
  review.scrollIntoView({ behavior: "smooth", block: "start" });
  lyricsEl.focus({ preventScroll: true });
}

async function draft() {
  const out = await post("/api/lyrics", formData());
  return out.lyrics;
}

// 步驟 1：寫歌詞
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.textContent = "";
  const d = formData();
  if (!d.recipient.trim()) {
    errorEl.textContent = "請填寫要送給誰";
    form.recipient.focus();
    return;
  }
  if (!d.occasion) {
    errorEl.textContent = "請選擇場合";
    form.occasion.focus();
    return;
  }
  if (d.custom_lyrics.trim()) return showReview(d.custom_lyrics.trim());
  if (!d.story.trim()) {
    errorEl.textContent = "請寫一些故事或回憶，或展開「我已經有歌詞了」";
    form.story.focus();
    return;
  }

  busy(btnNext, true, "AI 寫歌詞中…");
  try {
    showReview(await draft());
  } catch (err) {
    errorEl.textContent = friendly(err);
  } finally {
    busy(btnNext, false, "下一步：寫歌詞");
  }
});

btnBack.addEventListener("click", () => {
  review.hidden = true;
  form.hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
});

btnRegen.addEventListener("click", async () => {
  if (lyricsEl.dataset.edited === "1" && !confirm("重寫會蓋掉你目前修改的歌詞，確定嗎？")) return;
  reviewErr.textContent = "";
  if (!formData().story.trim()) {
    reviewErr.textContent = "要 AI 重寫，請先回上一步寫一些故事";
    return;
  }
  busy(btnRegen, true, "重寫中…");
  btnConfirm.disabled = true;
  try {
    lyricsEl.value = await draft();
    lyricsEl.dataset.edited = "";
    updateCount();
  } catch (err) {
    reviewErr.textContent = friendly(err);
  } finally {
    busy(btnRegen, false, "重寫一版");
    btnConfirm.disabled = false;
  }
});
lyricsEl.addEventListener("input", () => { lyricsEl.dataset.edited = "1"; });

// 「（主歌 1）」「【副歌】」「副歌：」→ [Verse 1]、[Chorus]（ACE-Step 認得的段落標籤）
const SECTIONS = [
  [/^(前奏|intro)$/i, "Intro"],
  [/^(預副歌|導歌|pre-?chorus)$/i, "Pre-Chorus"],
  [/^(副歌|chorus|hook)$/i, "Chorus"],
  [/^(主歌|verse)$/i, "Verse"],
  [/^(橋段|bridge)$/i, "Bridge"],
  [/^(間奏|instrumental)$/i, "Instrumental Break"],
  [/^(尾聲|結尾|outro|ending)$/i, "Outro"],
];
const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function normalizeLyrics(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (/^《[^》]*》$|^歌名[:：]/.test(s)) continue;
    const m = s.length <= 20 && s.match(/^[\[（(【〔<]?\s*([^\]）)】〕>\s:：0-9０-９一二三四五六七八九十]+)\s*([0-9０-９一二三四五六七八九十]*)\s*[\]）)】〕>]?\s*[:：]?$/);
    const hit = m && SECTIONS.find(([re]) => re.test(m[1]));
    if (hit) {
      const num = [...m[2]].map((c) => CN_NUM[c] ?? (/[０-９]/.test(c) ? c.charCodeAt(0) - 0xff10 : c)).join("");
      out.push(`[${hit[1]}${num ? " " + num : ""}]`);
    } else out.push(line);
  }
  return out.join("\n").trim();
}

// 步驟 2：確定歌詞 → 建立訂單
btnConfirm.addEventListener("click", async () => {
  reviewErr.textContent = "";
  const lyrics = normalizeLyrics(lyricsEl.value);
  if (lyrics.length < 20) {
    reviewErr.textContent = "歌詞太短了，至少寫幾句吧";
    lyricsEl.focus();
    return;
  }
  busy(btnConfirm, true, "送出中…");
  btnRegen.disabled = btnBack.disabled = true;
  try {
    const out = await post("/api/orders", { ...formData(), custom_lyrics: lyrics });
    location.href = `song.html?id=${encodeURIComponent(out.id)}`;
  } catch (err) {
    reviewErr.textContent = friendly(err);
    busy(btnConfirm, false, "確定，做成歌曲");
    btnRegen.disabled = btnBack.disabled = false;
  }
});
