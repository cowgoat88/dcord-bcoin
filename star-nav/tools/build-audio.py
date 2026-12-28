"""Makes audio/*.mp3 from the phonemes in say.js. Needs node, ffmpeg and kokoro-onnx.

    pip install kokoro-onnx
    python star-nav/tools/build-audio.py kokoro-v1.0.onnx voices-v1.0.bin

Model files: https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
"""
import json, os, subprocess, sys
import numpy as np
from kokoro_onnx import Kokoro

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
table = json.loads(subprocess.check_output(["node", "-e",
    "const s=require(process.argv[1]);console.log(JSON.stringify(Object.entries(s.names).map(([n,v])=>[n,v.ipa,s.file(n)])))",
    os.path.join(root, "say.js")]))
# Kokoro writes some sounds with single letters of its own.
SOUNDS = [("eɪ", "A"), ("aɪ", "I"), ("oʊ", "O"), ("aʊ", "W"), ("ɔɪ", "Y"), ("dʒ", "ʤ"), ("tʃ", "ʧ"),
          ("ɜː", "ɜɹ"), ("ɚɹ", "əɹ"), ("ɚ", "əɹ"), ("ɾ", "T"), ("ː", "")]
kokoro = Kokoro(sys.argv[1], sys.argv[2])
os.makedirs(os.path.join(root, "audio"), exist_ok=True)
for name, ipa, out in table:
    for a, b in SOUNDS:
        ipa = ipa.replace(a, b)
    unknown = set(ipa) - set(kokoro.tokenizer.vocab)
    assert not unknown, (name, unknown)
    # Slower than 0.9 and the voice adds a false consonant before opening vowels.
    sound, rate = kokoro.create(ipa + ".", voice="af_bella", speed=0.9, is_phonemes=True, trim=False)
    sound = np.asarray(sound).squeeze() / np.abs(sound).max() * 0.8
    loud = np.where(np.abs(sound) > 0.01)[0]
    sound = sound[max(0, loud[0] - rate // 20):loud[-1] + rate // 10].copy()
    fade = rate // 100
    sound[:fade] *= np.linspace(0, 1, fade); sound[-fade:] *= np.linspace(1, 0, fade)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "-",
        "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "48k", os.path.join(root, out)],
        input=(sound * 32767).astype("<i2").tobytes(), check=True)
print(len(table), "clips")
