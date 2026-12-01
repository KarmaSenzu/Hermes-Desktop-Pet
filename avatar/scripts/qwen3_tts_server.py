"""
qwen3_tts_server.py
Lightweight OpenAI-compatible Local/Remote Voice Cloning & Anime TTS Server
using Qwen3-TTS (`FasterQwen3TTS` / `Qwen3TTSModel`).
Part of Hermes 3D Avatar.

Requirements (CUDA / MPS recommended):
    py -m pip install faster-qwen3-tts soundfile
  (or fallback backend: py -m pip install qwen-tts soundfile torch)

Run:
    py scripts/qwen3_tts_server.py
"""

from __future__ import annotations

import base64
import hashlib
import inspect
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.request

ALLOWED_REF_EXTS = {".wav", ".mp3", ".ogg", ".flac", ".m4a"}
REF_CACHE_DIR = os.path.join(tempfile.gettempdir(), "hermes_qwen3_refs")


def _safe_ref_hash(raw: str) -> str:
    val = str(raw or "").strip().lower()
    return val if re.fullmatch(r"[a-f0-9]{8,64}", val) else ""


def _store_cached_wav(ref_hash: str, src_path: str) -> str:
    safe_hash = _safe_ref_hash(ref_hash)
    if not safe_hash or not src_path or not os.path.isfile(src_path):
        return src_path
    try:
        os.makedirs(REF_CACHE_DIR, exist_ok=True)
        entries = []
        for fname in os.listdir(REF_CACHE_DIR):
            if fname.endswith(".wav"):
                fpath = os.path.join(REF_CACHE_DIR, fname)
                try:
                    entries.append((os.path.getmtime(fpath), fpath))
                except Exception:
                    pass
        if len(entries) >= 32:
            entries.sort()
            for _, old_path in entries[:-31]:
                try:
                    os.remove(old_path)
                except Exception:
                    pass
        dest = os.path.join(REF_CACHE_DIR, f"{safe_hash}.wav")
        tmp_dest = f"{dest}.{os.getpid()}.tmp"
        shutil.copyfile(src_path, tmp_dest)
        os.replace(tmp_dest, dest)
        return dest
    except Exception:
        return src_path


def _resolve_ref_ext(raw_ext: str, ref_audio_path: str) -> str:
    candidate = str(raw_ext or "").strip().lower()
    if not candidate and ref_audio_path:
        candidate = os.path.splitext(ref_audio_path)[1].lower()
    if candidate and not candidate.startswith("."):
        candidate = f".{candidate}"
    return candidate if candidate in ALLOWED_REF_EXTS else ".wav"


def _ensure_wav_ref(path_str: str) -> tuple[str, str | None]:
    ext = os.path.splitext(path_str)[1].lower()
    if ext == ".wav":
        return path_str, None
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return path_str, None
    fd, out_wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        subprocess.run(
            [ffmpeg_bin, "-y", "-loglevel", "error", "-i", path_str, "-ar", "24000", "-ac", "1", out_wav],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=30,
        )
        return out_wav, out_wav
    except Exception:
        try:
            os.remove(out_wav)
        except Exception:
            pass
        return path_str, None

try:
    from http.server import ThreadingHTTPServer as BaseHTTPServer, BaseHTTPRequestHandler
except ImportError:
    from http.server import HTTPServer as BaseHTTPServer, BaseHTTPRequestHandler

if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8", errors="replace")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8", errors="replace")

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def safe_print(*args, **kwargs):
    sep = kwargs.get("sep", " ")
    end = kwargs.get("end", "\n")
    msg = sep.join(str(a) for a in args)
    try:
        sys.stdout.write(msg + end)
        sys.stdout.flush()
    except Exception:
        try:
            sys.stdout.write(msg.encode("ascii", "replace").decode("ascii") + end)
            sys.stdout.flush()
        except Exception:
            pass


PORT = int(os.environ.get("QWEN3_TTS_PORT", "8890"))
HOST = os.environ.get("QWEN3_TTS_HOST", "127.0.0.1")
MODEL_ID = os.environ.get("QWEN3_TTS_MODEL", "Qwen/Qwen3-TTS-12Hz-0.6B-Base")

_engine_lock = threading.Lock()
_engine_instance = None
_engine_backend = None
_engine_device = "cpu"
_engine_error = ""


def _detect_device() -> str:
    try:
        import torch
        if torch.cuda.is_available():
            return "cuda"
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return "mps"
    except Exception:
        pass
    return "cpu"


def _patch_qwen_tts_compat():
    """Kompatibilitas transformers >=5.16 di mana MimiModel.upsample menjadi read-only @property."""
    try:
        from qwen_tts.core.tokenizer_12hz.modeling_qwen3_tts_tokenizer_v2 import Qwen3TTSTokenizerV2Encoder
        prop = getattr(Qwen3TTSTokenizerV2Encoder, "upsample", None)
        if isinstance(prop, property) and prop.fset is None:
            orig_fget = prop.fget

            def _get_upsample(self):
                if "_qwen_upsample_override" in self.__dict__:
                    return self.__dict__["_qwen_upsample_override"]
                return orig_fget(self) if orig_fget else None

            def _set_upsample(self, val):
                self.__dict__["_qwen_upsample_override"] = val

            Qwen3TTSTokenizerV2Encoder.upsample = property(_get_upsample, _set_upsample)
    except Exception:
        pass


def get_engine():
    global _engine_instance, _engine_backend, _engine_device, _engine_error
    if _engine_instance is not None:
        return _engine_instance, _engine_backend

    with _engine_lock:
        if _engine_instance is not None:
            return _engine_instance, _engine_backend

        _engine_device = _detect_device()
        _patch_qwen_tts_compat()
        if _engine_device == "cuda":
            try:
                from faster_qwen3_tts import FasterQwen3TTS
                safe_print(f"[Qwen3-TTS] Memuat FasterQwen3TTS ({MODEL_ID}) di device={_engine_device}...")
                _engine_instance = FasterQwen3TTS.from_pretrained(MODEL_ID)
                _engine_backend = "faster_qwen3_tts"
                _engine_error = ""
                safe_print("[Qwen3-TTS] FasterQwen3TTS siap digunakan!")
                return _engine_instance, _engine_backend
            except ImportError:
                pass
            except Exception as exc:
                _engine_error = f"FasterQwen3TTS gagal dimuat: {exc}"
                safe_print(f"[Qwen3-TTS] {_engine_error}")

        try:
            from qwen_tts import Qwen3TTSModel
            safe_print(f"[Qwen3-TTS] Memuat Qwen3TTSModel ({MODEL_ID}) di device={_engine_device}...")
            _engine_instance = Qwen3TTSModel.from_pretrained(MODEL_ID)
            _engine_backend = "qwen_tts"
            _engine_error = ""
            safe_print("[Qwen3-TTS] Qwen3TTSModel siap digunakan!")
            return _engine_instance, _engine_backend
        except ImportError:
            _engine_error = (
                "Dependensi Python Qwen3-TTS belum terpasang. "
                "Jalankan: pip install faster-qwen3-tts soundfile"
            )
            raise RuntimeError(_engine_error)
        except Exception as exc:
            _engine_error = f"Qwen3TTSModel gagal dimuat: {exc}"
            raise RuntimeError(_engine_error) from exc


def _normalize_language(raw_lang: str, clean_text: str) -> str:
    val = str(raw_lang or "").strip()
    lower = val.lower()
    mapping = {
        "ja": "Japanese",
        "jp": "Japanese",
        "japanese": "Japanese",
        "id": "Indonesian",
        "indonesian": "Indonesian",
        "en": "English",
        "en-us": "English",
        "en-gb": "English",
        "english": "English",
        "zh": "Chinese",
        "cn": "Chinese",
        "chinese": "Chinese",
    }
    if lower in mapping:
        return mapping[lower]
    if val:
        return val
    if re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", clean_text):
        return "Japanese"
    return "Auto"


def _call_voice_clone(
    engine,
    backend_name: str,
    clean_text: str,
    language: str,
    ref_audio: str,
    ref_text: str,
):
    use_xvec = not bool(ref_text)
    kw = {
        "text": clean_text,
        "language": language,
        "ref_audio": ref_audio,
        "ref_text": ref_text if ref_text else "",
    }
    primary_key = "xvec_only" if backend_name == "faster_qwen3_tts" else "x_vector_only_mode"
    alt_key = "x_vector_only_mode" if primary_key == "xvec_only" else "xvec_only"
    kw[primary_key] = use_xvec
    try:
        return engine.generate_voice_clone(**kw)
    except TypeError as exc:
        err_msg = str(exc)
        if primary_key in err_msg or "unexpected keyword argument" in err_msg:
            kw.pop(primary_key, None)
            kw[alt_key] = use_xvec
            return engine.generate_voice_clone(**kw)
        raise


class Qwen3TtsHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        try:
            safe_print(f"[Qwen3-TTS] {self.address_string()} - {format % args}")
        except Exception:
            pass

    def _send_json(self, code: int, payload: dict):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path in ("/", "/health"):
            self._send_json(200, {
                "status": "ok",
                "engine": "Qwen3-TTS",
                "model": MODEL_ID,
                "ready": _engine_instance is not None,
                "backend": _engine_backend or "unloaded",
                "device": _engine_device,
                "supports_xvec_only": True,
                "supports_x_vector_only": True,
                "server_version": "2",
                "error": _engine_error or None,
            })
        else:
            self._send_json(404, {"error": "Not found"})

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_POST(self):
        if self.path not in ("/v1/audio/speech", "/api/audio/speak"):
            self._send_json(404, {"error": "Not found"})
            return

        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length).decode("utf-8", errors="replace")
        try:
            data = json.loads(body) if body else {}
        except Exception:
            data = {}

        text = str(data.get("input") or data.get("text") or "").strip()
        if not text:
            self._send_json(400, {"error": "Text is empty"})
            return

        clean_text = re.sub(r"[\U00010000-\U0010ffff\u2600-\u26ff\u2700-\u27bf]", "", text)
        clean_text = re.sub(r"[\r\n\t]+", " ", clean_text).strip() or text

        language = _normalize_language(data.get("language") or data.get("lang") or "", clean_text)
        ref_audio = str(data.get("ref_audio") or "").strip()
        ref_audio_b64 = str(data.get("ref_audio_base64") or "").strip()
        ref_hash = _safe_ref_hash(data.get("ref_audio_hash") or "")
        ref_ext = _resolve_ref_ext(data.get("ref_audio_ext") or "", ref_audio)
        ref_text = str(data.get("ref_text") or "").strip()

        tmp_ref_path = None
        tmp_converted_path = None
        cached_ref_used = False
        try:
            import soundfile as sf
        except ImportError:
            self._send_json(503, {"error": "Modul 'soundfile' belum terpasang. Jalankan: pip install soundfile"})
            return

        try:
            engine, backend_name = get_engine()
            if ref_audio_b64:
                wav_bytes_in = base64.b64decode(ref_audio_b64)
                if not ref_hash:
                    ref_hash = hashlib.sha256(wav_bytes_in).hexdigest()[:24]
                with tempfile.NamedTemporaryFile(suffix=ref_ext, delete=False) as tf:
                    tf.write(wav_bytes_in)
                    tmp_ref_path = tf.name
                ref_audio, tmp_converted_path = _ensure_wav_ref(tmp_ref_path)
                ref_audio = _store_cached_wav(ref_hash, ref_audio)
                cached_ref_used = True
            elif ref_hash and not (ref_audio and os.path.isfile(ref_audio)):
                cached_path = os.path.join(REF_CACHE_DIR, f"{ref_hash}.wav")
                if os.path.isfile(cached_path):
                    ref_audio = cached_path
                    cached_ref_used = True
                else:
                    self._send_json(409, {
                        "error": "Reference audio not cached on server yet",
                        "code": "REF_AUDIO_CACHE_MISS",
                    })
                    return
            elif ref_audio and os.path.isfile(ref_audio):
                ref_audio, tmp_converted_path = _ensure_wav_ref(ref_audio)

            with _engine_lock:
                if ref_audio and os.path.isfile(ref_audio) and hasattr(engine, "generate_voice_clone"):
                    wavs, sr = _call_voice_clone(
                        engine,
                        backend_name,
                        clean_text,
                        language,
                        ref_audio,
                        ref_text,
                    )
                elif hasattr(engine, "generate_custom_voice"):
                    wavs, sr = engine.generate_custom_voice(
                        text=clean_text,
                        language=language,
                        speaker=str(data.get("voice") or "Vivian"),
                    )
                elif hasattr(engine, "generate_voice_clone"):
                    self._send_json(400, {
                        "error": "Model Base Qwen3-TTS membutuhkan file audio referensi (.wav) karakter."
                    })
                    return
                else:
                    raise RuntimeError("Backend Qwen3-TTS tidak mendukung metode generasi audio.")

            audio_arr = wavs[0] if isinstance(wavs, (list, tuple)) else wavs
            if hasattr(audio_arr, "detach"):
                audio_arr = audio_arr.detach().cpu().numpy()
            buf = io.BytesIO()
            sf.write(buf, audio_arr, sr, format="WAV")
            wav_bytes = buf.getvalue()

            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav_bytes)))
            self.send_header("Access-Control-Allow-Origin", "*")
            if cached_ref_used:
                self.send_header("X-Qwen3-Ref-Cached", "1")
            self.end_headers()
            self.wfile.write(wav_bytes)
        except Exception as err:
            safe_print(f"[Qwen3-TTS Error] {err}")
            code = 503 if "belum terpasang" in str(err) else 500
            self._send_json(code, {"error": str(err)})
        finally:
            for cleanup_path in (tmp_ref_path, tmp_converted_path):
                if cleanup_path and os.path.exists(cleanup_path):
                    try:
                        os.remove(cleanup_path)
                    except Exception:
                        pass


def cli_status() -> int:
    try:
        req = urllib.request.Request(f"http://{HOST}:{PORT}/health")
        with urllib.request.urlopen(req, timeout=2) as resp:
            if resp.status == 200:
                info = json.loads(resp.read().decode("utf-8"))
                safe_print(f"[Qwen3-TTS] AKTIF di http://{HOST}:{PORT} (model={info.get('model')}, device={info.get('device')})")
                return 0
    except Exception:
        pass
    safe_print(f"[Qwen3-TTS] TIDAK AKTIF di port {PORT}")
    return 1


def cli_stop():
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(f"netstat -ano | findstr :{PORT}", shell=True).decode()
            pids = {
                line.split()[-1]
                for line in out.strip().splitlines()
                if len(line.split()) >= 5 and f":{PORT}" in line.split()[1]
            }
            for pid in pids:
                if pid and pid != "0":
                    subprocess.run(
                        f"taskkill /F /PID {pid}",
                        shell=True,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
        except Exception:
            pass
    safe_print(f"[Qwen3-TTS] Port {PORT} dihentikan.")


def _prewarm_worker():
    try:
        get_engine()
    except Exception as exc:
        safe_print(f"[Qwen3-TTS] Prewarm gagal: {exc}")


def run_server_foreground():
    safe_print("=" * 60)
    safe_print(" [Qwen3-TTS] Hermes 3D Avatar - Voice Cloning TTS Server")
    safe_print(f" [Qwen3-TTS] Listen : http://{HOST}:{PORT}")
    safe_print(f" [Qwen3-TTS] Model  : {MODEL_ID}")
    safe_print(" [Qwen3-TTS] Endpoint: /v1/audio/speech")
    safe_print("=" * 60)
    if os.environ.get("QWEN3_PREWARM", "").strip().lower() in ("1", "true", "yes"):
        threading.Thread(target=_prewarm_worker, daemon=True).start()
    server = BaseHTTPServer((HOST, PORT), Qwen3TtsHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        safe_print("\n[Qwen3-TTS] Server dihentikan.")
        server.server_close()


def main():
    args = sys.argv[1:]
    if not args:
        run_server_foreground()
        return
    cmd = args[0].lower()
    if cmd in ("status", "--status", "-s"):
        sys.exit(cli_status())
    elif cmd in ("stop", "kill"):
        cli_stop()
    elif cmd in ("help", "--help", "-h"):
        safe_print("Hermes Qwen3-TTS Server CLI")
        safe_print("  python qwen3_tts_server.py          Jalankan server HTTP di port 8890")
        safe_print("  python qwen3_tts_server.py status   Periksa status server")
        safe_print("  python qwen3_tts_server.py stop     Hentikan server port 8890")
    else:
        run_server_foreground()


if __name__ == "__main__":
    main()
