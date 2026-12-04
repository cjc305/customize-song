"""中文客製歌曲品質測試：用 ACE-Step 1.5 生成幾首「送人」情境的歌。

執行（在 ACE-Step-1.5 目錄內）：
    python -m uv run python ..\\test_zh_songs.py
環境變數：
    LM_MODEL=acestep-5Hz-lm-1.7B | acestep-5Hz-lm-0.6B   (預設 1.7B)
    OFFLOAD=1  若 VRAM 不夠，開啟 CPU offload
"""

import os
import sys
import time

ACE_ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ACE-Step-1.5")
sys.path.insert(0, ACE_ROOT)

from acestep.handler import AceStepHandler  # noqa: E402
from acestep.llm_inference import LLMHandler  # noqa: E402
from acestep.inference import GenerationParams, GenerationConfig, generate_music  # noqa: E402

SAVE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_output")
LM_MODEL = os.environ.get("LM_MODEL", "acestep-5Hz-lm-1.7B")
OFFLOAD = os.environ.get("OFFLOAD", "0") == "1"

SONGS = [
    {
        "name": "mom_birthday_ballad",
        "caption": "A warm, heartfelt Mandarin pop ballad with gentle piano and soft strings, "
                   "tender female vocal, emotional build into the chorus, sentimental and grateful mood.",
        "lyrics": """[Verse 1]
清晨的廚房 總有你的身影
一碗熱湯 暖了整個冬季
你說不累 笑著把燈關起
我卻看見 你眼角的痕跡

[Chorus]
媽媽 生日快樂
謝謝你把愛 全都給了我
時間啊 請你走慢一點
讓我陪她 再多看幾個春天

[Verse 2]
小時候的手 是你牽著長大
如今換我 牽你走過晚霞
那些叮嚀 我都記在心底
一句我愛你 現在說給你

[Chorus]
媽媽 生日快樂
謝謝你把愛 全都給了我
時間啊 請你走慢一點
讓我陪她 再多看幾個春天

[Outro]
生日快樂 我的媽媽""",
        "bpm": 72,
    },
    {
        "name": "anniversary_upbeat",
        "caption": "Upbeat, sunny Mandarin acoustic pop with ukulele, claps and light drums, "
                   "cheerful male vocal, romantic and playful, catchy sing-along chorus.",
        "lyrics": """[Verse 1]
第一次見面 在那間咖啡店
你點了拿鐵 我忘了說再見
三年過去 每天都像初戀
你的笑容 還是那麼耀眼

[Chorus]
小美 謝謝你在我身邊
每個平凡日子 都變成紀念
牽著你的手 一起走好遠
我愛你 今天明天每一天

[Bridge]
就算偶爾吵架 也會一起晚餐
你是我的答案 不用再找了

[Chorus]
小美 謝謝你在我身邊
每個平凡日子 都變成紀念
牽著你的手 一起走好遠
我愛你 今天明天每一天""",
        "bpm": 112,
    },
]


def main():
    os.makedirs(SAVE_DIR, exist_ok=True)

    t0 = time.time()
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(
        project_root=ACE_ROOT,
        config_path="acestep-v15-turbo",
        device="auto",
        offload_to_cpu=OFFLOAD,
    )
    print(f"[DiT] {msg} ({time.time() - t0:.1f}s)", flush=True)
    if not ok:
        sys.exit(1)

    t0 = time.time()
    llm = LLMHandler()
    msg, ok = llm.initialize(
        checkpoint_dir=os.path.join(ACE_ROOT, "checkpoints"),
        lm_model_path=LM_MODEL,
        backend="vllm",
        device="auto",
        offload_to_cpu=OFFLOAD,
        dtype=None,
    )
    print(f"[LM] {msg} ({time.time() - t0:.1f}s)", flush=True)
    if not ok:
        sys.exit(1)

    for song in SONGS:
        params = GenerationParams(
            task_type="text2music",
            thinking=True,
            caption=song["caption"],
            lyrics=song["lyrics"],
            bpm=song["bpm"],
            vocal_language="zh",
            duration=-1,
            inference_steps=8,
            shift=3.0,
            seed=-1,
        )
        config = GenerationConfig(batch_size=1, audio_format="mp3")
        t0 = time.time()
        result = generate_music(dit, llm, params=params, config=config,
                                save_dir=os.path.join(SAVE_DIR, song["name"]))
        elapsed = time.time() - t0
        if result.success:
            for a in result.audios:
                print(f"[OK] {song['name']} {elapsed:.1f}s -> {a.get('path')}", flush=True)
        else:
            print(f"[FAIL] {song['name']} {elapsed:.1f}s: {result.status_message}", flush=True)


if __name__ == "__main__":
    main()
