"""實測：先生成 Verse 1 試聽，再用 repaint 往後延伸（outpainting）成整首。

    cd ACE-Step-1.5
    .venv\\Scripts\\python.exe ..\\worker\\test_preview_extend.py
"""
import os
import sys
import time

import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("WORKER_SECRET", "test")
import worker  # noqa: E402
from acestep.inference import GenerationParams, GenerationConfig, generate_music  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test_output", "preview_extend")
os.makedirs(OUT, exist_ok=True)

FULL = """[Verse 1]
美國的薩吉諾 有我們的從前
笨手笨腳甩魚竿 竟然鉤到妳的手邊
馬基諾島的風 吹著我們的笑臉
搖上車窗不小心 夾到妳的脖子邊

[Chorus]
我的 Cloudy 呀 謝謝妳陪我向前
柴米油鹽的日子 有妳就不會累
不管走到哪裡去 有妳就是晴天
牽著妳的手 我們一直到永遠

[Verse 2]
台灣的高山百岳 我們一步步爬過
看著妳照顧寶貝 從沒聽過妳喊累
謝謝妳把這個家 扛得溫暖又甜美
妳的笑容就是我 心中最美的風景

[Chorus]
我的 Cloudy 呀 謝謝妳陪我向前
柴米油鹽的日子 有妳就不會累
不管走到哪裡去 有妳就是晴天
牽著妳的手 我們一直到永遠

[Outro]
我的 Cloudy 謝謝妳"""

order = {"genre": "ukulele", "voice": "male"}
voice = worker.VOICE_CAPTION["male"]
caption = f"{voice}. {worker.GENRE_CAPTION['ukulele']}."


def lyric_lines(text):
    return [l for l in text.splitlines() if l.strip() and not l.strip().startswith("[")]


def main():
    dit, llm = worker.load_models()
    verse1 = FULL.split("[Chorus]")[0].strip()

    # 1) 試聽：只唱 Verse 1
    t0 = time.time()
    p = GenerationParams(task_type="text2music", thinking=True, caption=caption, lyrics=verse1,
                         bpm=112, vocal_language="zh", duration=-1, inference_steps=8, shift=3.0, seed=7,
                         use_cot_caption=False, use_cot_language=False)
    r = generate_music(dit, llm, p, GenerationConfig(batch_size=1, audio_format="wav", use_random_seed=False, seeds=[7]),
                       save_dir=os.path.join(OUT, "1_preview"))
    prev = r.audios[0]["path"]
    d1 = sf.info(prev).duration
    print(f"[test] preview {time.time() - t0:.0f}s, 長度 {d1:.1f}s -> {prev}", flush=True)

    # 2) 延伸：保留試聽，從結尾往後生成
    n1, nall = len(lyric_lines(verse1)), len(lyric_lines(FULL))
    total = min(240.0, max(d1 + 30, d1 * nall / n1 + 8))
    start = max(0.0, d1 - 1.5)  # 和試聽重疊一點，讓銜接自然
    t0 = time.time()
    p2 = GenerationParams(task_type="repaint", src_audio=prev, repainting_start=start, repainting_end=total,
                          chunk_mask_mode="explicit", caption=caption, lyrics=FULL, bpm=112, vocal_language="zh",
                          inference_steps=8, shift=3.0, seed=7)
    r2 = generate_music(dit, llm, p2, GenerationConfig(batch_size=1, audio_format="mp3", use_random_seed=False, seeds=[7]),
                        save_dir=os.path.join(OUT, "2_full"))
    if not r2.success:
        print(f"[test] extend FAILED {r2.status_message}", flush=True)
        return
    full = r2.audios[0]["path"]
    print(f"[test] extend {time.time() - t0:.0f}s, 目標長度 {total:.0f}s, 實際 {sf.info(full).duration:.1f}s -> {full}", flush=True)


if __name__ == "__main__":
    main()
