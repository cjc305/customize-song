"""本地生成 worker：輪詢 API 領訂單 → 寫歌詞 → ACE-Step 生成 → 上傳 mp3。

模型只在啟動時載入一次，之後一直常駐。設定放在 worker/.env（參考 .env.example）。
執行：run_worker.bat
"""

import json
import os
import shutil
import sys
import tempfile
import time
import traceback
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ACE_ROOT = os.path.abspath(os.path.join(HERE, "..", "ACE-Step-1.5"))


def load_env(path):
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env(os.path.join(HERE, ".env"))
sys.path.insert(0, ACE_ROOT)
sys.path.insert(0, HERE)

from lyrics import write_lyrics  # noqa: E402

API_BASE = os.environ.get("API_BASE", "http://127.0.0.1:8787").rstrip("/")
SECRET = os.environ.get("WORKER_SECRET", "")
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "10"))
LM_MODEL = os.environ.get("LM_MODEL", "acestep-5Hz-lm-1.7B")
OFFLOAD = os.environ.get("OFFLOAD", "0") == "1"

# 曲風：key 要和 api/src/index.js 的 GENRES、docs/index.html 的選項一致
GENRES = {
    # key: (caption, bpm)
    "ballad": ("A warm, heartfelt Mandarin pop ballad with gentle piano and soft strings, emotional build into the chorus", 72),
    "pop": ("Bright modern Mandarin pop with punchy drums, synths and a catchy, uplifting chorus", 110),
    "acoustic": ("Intimate Mandarin acoustic pop with fingerpicked guitar, light percussion, warm and sincere", 96),
    "ukulele": ("Sunny Mandarin acoustic pop with bright ukulele strumming, hand claps and light percussion, cheerful and playful", 112),
    "piano": ("Minimal Mandarin ballad accompanied only by solo piano, intimate, tender and emotional", 68),
    "folk": ("Gentle Mandarin folk song with acoustic guitar and harmonica touches, nostalgic and storytelling", 84),
    "rnb": ("Smooth Mandarin R&B with soft electric piano, groovy bass and laid-back drums, romantic", 88),
    "citypop": ("Retro Mandarin city pop with funky bass, glossy electric piano, 80s synths and groovy drums, nostalgic and stylish", 104),
    "lofi": ("Chill Mandarin lo-fi pop with dusty drums, mellow electric piano, vinyl crackle and soft bass, relaxed and cozy", 80),
    "jazz": ("Cozy Mandarin jazz-pop with brushed drums, upright bass and piano, warm and elegant", 100),
    "bossa": ("Gentle Mandarin bossa nova with nylon-string guitar, soft brushed percussion and light upright bass, breezy and romantic", 124),
    "country": ("Warm Mandarin country pop with acoustic guitar, banjo, pedal steel and steady drums, heartfelt", 100),
    "reggae": ("Laid-back Mandarin reggae with offbeat guitar skanks, deep bass and relaxed one-drop drums, sunny", 80),
    "latin": ("Mandarin Latin pop with a reggaeton groove, Spanish guitar and hand percussion, warm and danceable", 96),
    "rock": ("Energetic Mandarin pop-rock with driving electric guitars, live drums and an anthemic chorus", 124),
    "punk": ("Fast, energetic Mandarin pop-punk with distorted power chords and driving drums, youthful and rebellious", 168),
    "blues": ("Soulful Mandarin blues with expressive electric guitar licks, Hammond organ and a shuffle rhythm", 78),
    "hiphop": ("Mandarin hip-hop with boom-bap drums, deep bass and a melodic sung hook, confident and rhythmic", 90),
    "edm": ("Uplifting Mandarin electronic pop with a four-on-the-floor beat, shimmering synths and a big drop chorus", 126),
    "kpop": ("Polished K-pop style Mandarin dance-pop with crisp beats, layered synths and an explosive, catchy chorus", 118),
    "anime": ("High-energy anime theme song style Mandarin pop-rock with soaring melodies, bright guitars and driving drums", 150),
    "chinese": ("Mandarin Chinese-style pop blending guzheng, erhu and bamboo flute with modern drums and strings, poetic and elegant", 76),
    "orchestral": ("Cinematic Mandarin orchestral pop with sweeping strings, brass, choir and big timpani, epic and moving", 90),
    "kids": ("Playful Mandarin children's song with xylophone, ukulele, hand claps and a simple bouncy rhythm, cute and cheerful", 110),
}
GENRE_CAPTION = {k: v[0] for k, v in GENRES.items()}
GENRE_BPM = {k: v[1] for k, v in GENRES.items()}
# 人聲描述放在 caption 最前面，DiT 對開頭的描述最敏感
VOICE_CAPTION = {
    # 不要寫 "no female vocals"：文字條件裡出現 female 反而會引出女聲
    "female": "A tender, clear female vocal sings the whole song solo",
    "male": "A warm, sincere male vocal sings the whole song solo",
    "duet": "Male and female duet, the two singers trading lines and harmonizing together in the chorus",
}

# ---------- API ----------

def api(method, path, body=None, raw=None, timeout=60):
    # Cloudflare 會擋 Python-urllib 預設 UA（error 1010），要自訂
    headers = {"Authorization": f"Bearer {SECRET}", "User-Agent": "customize-song-worker/1.0"}
    data = None
    if raw is not None:
        data = raw
        headers["Content-Type"] = "audio/mpeg"
    elif body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(API_BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path} -> HTTP {e.code}: {e.read()[:300]!r}") from e


# ---------- 生成 ----------

def load_models():
    from acestep.handler import AceStepHandler
    from acestep.llm_inference import LLMHandler

    t0 = time.time()
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(project_root=ACE_ROOT, config_path="acestep-v15-turbo",
                                     device="auto", offload_to_cpu=OFFLOAD)
    if not ok:
        raise SystemExit(f"DiT 載入失敗：{msg}")
    llm = LLMHandler()
    msg, ok = llm.initialize(checkpoint_dir=os.path.join(ACE_ROOT, "checkpoints"), lm_model_path=LM_MODEL,
                             backend="pt", device="auto", offload_to_cpu=OFFLOAD, dtype=None)
    if not ok:
        raise SystemExit(f"LM 載入失敗：{msg}")
    print(f"[worker] 模型載入完成（{time.time() - t0:.0f}s）", flush=True)
    return dit, llm


def generate(dit, llm, order, lyrics, out_dir):
    from acestep.inference import GenerationParams, GenerationConfig, generate_music

    genre = order.get("genre") or "ballad"
    voice = VOICE_CAPTION.get(order.get("voice"), VOICE_CAPTION["female"])
    caption = f"{voice}. {GENRE_CAPTION.get(genre, GENRE_CAPTION['ballad'])}."
    params = GenerationParams(
        task_type="text2music", thinking=True, caption=caption, lyrics=lyrics,
        bpm=GENRE_BPM.get(genre), vocal_language="zh", duration=-1,
        inference_steps=8, shift=3.0, seed=-1,
        # 預設會讓 LM 改寫 caption，改寫後常把「男聲」弄丟 → 關掉，DiT 直接用我們的 caption
        use_cot_caption=False,
        use_cot_language=False,
    )
    print(f"[worker] caption: {caption}", flush=True)
    config = GenerationConfig(batch_size=1, audio_format="mp3")
    result = generate_music(dit, llm, params=params, config=config, save_dir=out_dir)
    if not result.success or not result.audios:
        raise RuntimeError(f"生成失敗：{result.status_message}")
    return result.audios[0]["path"]


def process(dit, llm, order):
    oid = order["id"]
    t0 = time.time()
    print(f"[worker] 開始 {oid}（給 {order['recipient']}）", flush=True)
    out_dir = tempfile.mkdtemp(prefix="song_")
    try:
        lyrics = write_lyrics(order)
        path = generate(dit, llm, order, lyrics, out_dir)
        with open(path, "rb") as f:
            api("PUT", f"/api/worker/orders/{oid}/audio", raw=f.read(), timeout=300)
        api("POST", f"/api/worker/orders/{oid}/complete", body={"lyrics": lyrics})
        print(f"[worker] 完成 {oid}（{time.time() - t0:.0f}s）", flush=True)
    except Exception as e:
        traceback.print_exc()
        try:
            api("POST", f"/api/worker/orders/{oid}/fail", body={"error": str(e)[:900]})
        except Exception:
            traceback.print_exc()
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)


def main():
    if not SECRET:
        raise SystemExit("請在 worker/.env 設定 WORKER_SECRET")
    once = "--once" in sys.argv
    dit, llm = load_models()
    print(f"[worker] 開始輪詢 {API_BASE}（每 {POLL_SECONDS}s）", flush=True)
    while True:
        try:
            order = api("POST", "/api/worker/claim").get("order")
        except Exception as e:
            print(f"[worker] 連不上 API：{e}", flush=True)
            order = None
        if order:
            process(dit, llm, order)
            continue
        if once:
            break
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
