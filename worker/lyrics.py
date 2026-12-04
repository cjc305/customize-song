"""歌詞生成：有 GEMINI_API_KEY 就用 Gemini 免費額度寫詞，沒有就用模板。"""

import json
import os
import re
import urllib.error
import urllib.request

PROMPT = """你是專業的華語流行歌作詞人。請根據以下資訊，為一首客製歌曲寫歌詞。

送給：{recipient}
送歌的人：{sender}
關係：{relationship}
場合：{occasion}
曲風：{genre}
故事與想說的話：
{story}

要求：
1. 使用繁體中文，口語、真誠、好唱，避免艱澀詞彙。
2. 結構：[Verse 1]、[Chorus]、[Verse 2]、[Chorus]、[Bridge]、[Chorus]、[Outro]，每個段落標籤單獨一行。
3. 每段 4 行，每行 7–14 字，可用空格斷句；副歌要好記、可重複。
4. 副歌中自然地唱出「{recipient}」的名字至少一次。
5. 盡量用上故事裡的具體細節（地點、事件、口頭禪），不要空泛。
6. 全部原創，不要引用或改寫任何現有歌曲的歌詞。
7. 只輸出歌詞本身，不要標題、說明或 markdown。"""

GENRE_ZH = {
    "ballad": "抒情",
    "pop": "流行",
    "acoustic": "木吉他",
    "ukulele": "烏克麗麗",
    "piano": "鋼琴",
    "folk": "民謠",
    "rnb": "R&B",
    "citypop": "City Pop",
    "lofi": "Lo-fi",
    "jazz": "爵士",
    "bossa": "巴薩諾瓦",
    "country": "鄉村",
    "reggae": "雷鬼",
    "latin": "拉丁",
    "rock": "搖滾",
    "punk": "龐克",
    "blues": "藍調",
    "hiphop": "嘻哈",
    "edm": "電子",
    "kpop": "韓流",
    "anime": "動漫主題曲",
    "chinese": "中國風",
    "orchestral": "史詩管弦",
    "kids": "童謠",
}


# 中文段落標示 → ACE-Step 認得的英文標籤
SECTION_MAP = [
    (r"前奏|intro", "Intro"),
    (r"預副歌|導歌|pre-?chorus", "Pre-Chorus"),
    (r"副歌|chorus|hook", "Chorus"),
    (r"主歌|verse", "Verse"),
    (r"橋段|bridge", "Bridge"),
    (r"間奏|instrumental", "Instrumental Break"),
    (r"尾聲|結尾|outro|ending", "Outro"),
]
_HEADER = re.compile(r"^\s*[\[（(【〔<]?\s*([^\]）)】〕>\s:：]+?)\s*([0-9０-９一二三四五六七八九十]*)\s*[\]）)】〕>]?\s*[:：]?\s*$", re.I)
_CN_NUM = {"一": "1", "二": "2", "三": "3", "四": "4", "五": "5", "六": "6", "七": "7", "八": "8", "九": "9", "十": "10"}


def normalize_lyrics(text: str) -> str:
    """把（主歌 1）、【副歌】、副歌：這類段落標示轉成 [Verse 1]、[Chorus]，並拿掉《歌名》行。"""
    out = []
    for line in (text or "").splitlines():
        s = line.strip()
        if re.fullmatch(r"《[^》]*》|歌名[:：].*", s):
            continue
        m = _HEADER.match(s) if s and len(s) <= 20 else None
        if m:
            name, num = m.group(1).lower(), m.group(2)
            for pat, tag in SECTION_MAP:
                if re.fullmatch(f"(?:{pat})", name, re.I):
                    num = "".join(_CN_NUM.get(c, c) for c in num).translate(str.maketrans("０１２３４５６７８９", "0123456789"))
                    line = f"[{tag}{' ' + num if num else ''}]"
                    break
        out.append(line)
    return "\n".join(out).strip()


def write_lyrics(order: dict) -> str:
    custom = (order.get("custom_lyrics") or "").strip()
    if custom:
        return normalize_lyrics(custom)

    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key:
        try:
            return _gemini(order, key)
        except Exception as e:  # 失敗就退回模板，不要讓整筆訂單失敗
            print(f"[lyrics] Gemini 失敗，改用模板：{e}", flush=True)
    return _template(order)


def _gemini(order: dict, key: str) -> str:
    model = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")
    prompt = PROMPT.format(
        recipient=order["recipient"],
        sender=order.get("sender") or "（未提供）",
        relationship=order.get("relationship") or "（未提供）",
        occasion=order.get("occasion") or "（未提供）",
        genre=GENRE_ZH.get(order.get("genre"), "抒情"),
        story=order.get("story") or "（未提供）",
    )
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.9},
    }).encode("utf-8")
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        data=body,
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code}: {e.read()[:300]!r}") from e

    text = data["candidates"][0]["content"]["parts"][0]["text"]
    return _clean(text)


def _clean(text: str) -> str:
    text = re.sub(r"```\w*", "", text)
    text = text.replace("**", "").strip()
    if "[" not in text:
        raise RuntimeError("回傳的歌詞沒有段落標籤")
    return text[:3000]


# 模板副歌第二句依場合換，避免「感謝快樂」這種句子
OCCASION_LINE = {
    "生日": "生日快樂 願你天天開心",
    "週年紀念": "週年快樂 謝謝你一直都在",
    "告白": "我喜歡你 這句話想親口說",
    "婚禮": "新婚快樂 從今以後牽手走",
    "母親節": "母親節快樂 謝謝你的愛",
    "父親節": "父親節快樂 謝謝你的肩膀",
    "感謝": "真的謝謝你 一路陪著我",
    "畢業": "畢業快樂 勇敢走向明天",
    "想念": "好想念你 不管相隔多遠",
}


def _template(order: dict) -> str:
    name = order["recipient"]
    line2 = OCCASION_LINE.get(order.get("occasion"), "說聲謝謝你 有你真好")
    sender = order.get("sender") or "我"
    # 取故事的第一個短句（在標點處斷開），太長就退回通用句
    clauses = [c.strip() for c in re.split(r"[，。,.!！?？、；;\n「」\"]", order.get("story") or "") if c.strip()]
    memory = clauses[0] if clauses and len(clauses[0]) <= 14 else "那些平凡的日子"
    return f"""[Verse 1]
還記得 {memory}
你的笑 一直在我心裡
日子很長 也很普通
因為有你 才有了意義

[Chorus]
{name} 這首歌送給你
{line2}
不管未來 走到哪裡
{sender} 都會陪在你身邊

[Verse 2]
有些話 平常說不出口
就讓旋律 替我說清楚
每一天 都想好好珍惜
每一刻 都想和你一起

[Chorus]
{name} 這首歌送給你
{line2}
不管未來 走到哪裡
{sender} 都會陪在你身邊

[Outro]
{name} 謝謝你"""
