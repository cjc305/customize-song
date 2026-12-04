"""用 worker 的 generate() 直接生成一首，測試人聲設定。執行：run_worker.bat 換成本檔，或
   ..\\ACE-Step-1.5\\.venv\\Scripts\\python.exe test_voice.py male
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("WORKER_SECRET", "test")
import worker  # noqa: E402

voice = sys.argv[1] if len(sys.argv) > 1 else "male"
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test_output", f"voice_{voice}")
os.makedirs(out, exist_ok=True)

lyrics = """[Verse 1]
美國的薩吉諾 有我們的從前
笨手笨腳甩魚竿 竟然鉤到妳的手邊

[Chorus]
我的 Cloudy 呀 謝謝妳陪我向前
柴米油鹽的日子 有妳就不會累
不管走到哪裡去 有妳就是晴天
牽著妳的手 我們一直到永遠"""

dit, llm = worker.load_models()
t0 = time.time()
path = worker.text2music(dit, llm, {"genre": "acoustic", "voice": voice}, lyrics, out)
print(f"[test] {voice} {time.time() - t0:.0f}s -> {path}", flush=True)
