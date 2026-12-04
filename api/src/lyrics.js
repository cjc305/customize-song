// 用 Gemini 寫歌詞草稿（前端確認、修改後才送單生成）
// 與 worker/lyrics.py 的 PROMPT 保持一致

const GENRE_ZH = {
  ballad: "抒情", pop: "流行", acoustic: "木吉他", folk: "民謠",
  rnb: "R&B", rock: "搖滾", jazz: "爵士", edm: "電子",
};

function buildPrompt(o) {
  const na = (v) => (v && String(v).trim()) || "（未提供）";
  return `你是專業的華語流行歌作詞人。請根據以下資訊，為一首客製歌曲寫歌詞。

送給：${o.recipient}
送歌的人：${na(o.sender)}
關係：${na(o.relationship)}
場合：${na(o.occasion)}
曲風：${GENRE_ZH[o.genre] || "抒情"}
故事與想說的話：
${na(o.story)}

要求：
1. 使用繁體中文，口語、真誠、好唱，避免艱澀詞彙。
2. 結構：[Verse 1]、[Chorus]、[Verse 2]、[Chorus]、[Bridge]、[Chorus]、[Outro]，每個段落標籤單獨一行。
3. 每段 4 行，每行 7–14 字，可用空格斷句；副歌要好記、可重複。
4. 副歌中自然地唱出「${o.recipient}」的名字至少一次。
5. 盡量用上故事裡的具體細節（地點、事件、口頭禪），不要空泛。
6. 全部原創，不要引用或改寫任何現有歌曲的歌詞。
7. 只輸出歌詞本身，不要標題、說明或 markdown。`;
}

export async function draftLyrics(order, env) {
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY 未設定");
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildPrompt(order) }] }],
        generationConfig: { temperature: 0.9 },
      }),
    },
  );
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  let text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  text = text.replace(/```\w*/g, "").replaceAll("**", "").trim();
  if (!text.includes("[")) throw new Error("回傳的歌詞沒有段落標籤");
  return text.slice(0, 3000);
}
