"""人聲性別對照測試：多種 caption / LM 設定 × 多個 seed，生成後用 ACE-Step 自己的
understand_music 描述音訊，統計描述裡出現 male / female / duet。

執行（worker 要先停掉，GPU 放不下兩份）：
    cd ACE-Step-1.5
    .venv\\Scripts\\python.exe ..\\worker\\test_voice_ab.py
"""
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("WORKER_SECRET", "test")
import worker  # noqa: E402
from acestep.inference import GenerationParams, GenerationConfig, generate_music, understand_music  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test_output", "voice_ab")
os.makedirs(OUT, exist_ok=True)

LYRICS = """[Verse 1]
美國的薩吉諾 有我們的從前
笨手笨腳甩魚竿 竟然鉤到妳的手邊

[Chorus]
我的 Cloudy 呀 謝謝妳陪我向前
柴米油鹽的日子 有妳就不會累
不管走到哪裡去 有妳就是晴天
牽著妳的手 我們一直到永遠"""

STYLE = "Intimate Mandarin acoustic pop with fingerpicked guitar, light percussion, warm and sincere."
VARIANTS = {
    # 上一版（含 "no female vocals"）
    "A_prev": dict(caption="Solo male singer, warm and sincere male vocals throughout, no female vocals. " + STYLE,
                   thinking=True, use_cot_caption=False),
    # 敘述句、完全不提 female
    "B_prose": dict(caption="A warm, sincere male vocal sings the whole song solo. " + STYLE,
                    thinking=True, use_cot_caption=False),
    # B + 不用 LM 產生 audio codes（只用 DiT）
    "C_nothink": dict(caption="A warm, sincere male vocal sings the whole song solo. " + STYLE,
                      thinking=False, use_cot_caption=False),
    # B + LM 改寫 caption（官方預設）
    "D_cot": dict(caption="A warm, sincere male vocal sings the whole song solo. " + STYLE,
                  thinking=True, use_cot_caption=True),
}
SEEDS = [11, 22]


def judge(dit, llm, path):
    codes = dit.convert_src_audio_to_codes(path)
    if not codes or codes.startswith("❌"):
        return f"(轉碼失敗 {codes[:60]})", "?"
    r = understand_music(llm, codes, temperature=0.3)
    cap = (r.caption or "").lower()
    if re.search(r"duet|male and female|female and male|both male", cap):
        tag = "DUET"
    elif re.search(r"\bfemale\b|woman|girl", cap):
        tag = "FEMALE"
    elif re.search(r"\bmale\b|\bman\b|boy", cap):
        tag = "MALE"
    else:
        tag = "?"
    return r.caption, tag


def main():
    dit, llm = worker.load_models()
    results = []

    # 先驗證裁判：上一次使用者聽到「男女對唱」的檔案
    prev_dir = os.path.join(OUT, "..", "voice_male")
    for f in os.listdir(prev_dir) if os.path.isdir(prev_dir) else []:
        cap, tag = judge(dit, llm, os.path.join(prev_dir, f))
        print(f"[judge-check] 使用者回報為對唱 -> 裁判判定 {tag}｜{cap[:160]}", flush=True)
        results.append({"variant": "user_reported_duet", "tag": tag, "caption": cap})

    for name, v in VARIANTS.items():
        for seed in SEEDS:
            params = GenerationParams(
                task_type="text2music", lyrics=LYRICS, bpm=96, vocal_language="zh", duration=-1,
                inference_steps=8, shift=3.0, seed=seed, use_cot_language=False, **v,
            )
            config = GenerationConfig(batch_size=1, audio_format="mp3", use_random_seed=False, seeds=[seed])
            t0 = time.time()
            res = generate_music(dit, llm, params=params, config=config, save_dir=os.path.join(OUT, f"{name}_s{seed}"))
            if not res.success:
                print(f"[ab] {name} s{seed} 生成失敗 {res.status_message}", flush=True)
                continue
            path = res.audios[0]["path"]
            cap, tag = judge(dit, llm, path)
            secs = time.time() - t0
            print(f"[ab] {name} s{seed} {secs:.0f}s -> {tag}｜{cap[:160]}", flush=True)
            results.append({"variant": name, "seed": seed, "tag": tag, "caption": cap, "path": path})

    with open(os.path.join(OUT, "results.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print("[ab] done", flush=True)


if __name__ == "__main__":
    main()
