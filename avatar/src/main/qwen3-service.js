/**
 * qwen3-service.js — Layanan Manajemen Mesin Qwen3-TTS, Deteksi GPU, & Profil Audio Referensi Karakter
 */

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const VOICE_PROFILE_ALLOWED_EXTS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a'])
export const QWEN3_COLAB_NEW_URL = 'https://colab.research.google.com/#create=true'
export const QWEN3_COLAB_NOTEBOOK_URL = 'https://colab.research.google.com/github/KarmaSenzu/Hermes-Desktop-Pet/blob/main/colab/hermes_qwen3_tts.ipynb'
export const QWEN3_COLAB_NOTEBOOK_RAW_URL = 'https://raw.githubusercontent.com/KarmaSenzu/Hermes-Desktop-Pet/main/colab/hermes_qwen3_tts.ipynb'

export function resolveLocalColabNotebookPath() {
  const candidates = [
    process.resourcesPath ? join(process.resourcesPath, 'colab', 'hermes_qwen3_tts.ipynb') : null,
    fileURLToPath(new URL('../../../colab/hermes_qwen3_tts.ipynb', import.meta.url)),
    join(process.cwd(), 'colab', 'hermes_qwen3_tts.ipynb'),
    join(process.cwd(), '..', 'colab', 'hermes_qwen3_tts.ipynb')
  ].filter(Boolean)
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

/**
 * Cek apakah notebook `colab/hermes_qwen3_tts.ipynb` sudah tersedia di GitHub `main`.
 * Bila belum (404), kembalikan mode `fallback-create` agar Colab tidak pernah membuka halaman 404.
 */
export async function resolveColabNotebookLaunch({ fetchFn = fetch } = {}) {
  const localPath = resolveLocalColabNotebookPath()
  try {
    const resp = await fetchFn(QWEN3_COLAB_NOTEBOOK_RAW_URL, {
      method: 'HEAD',
      signal: AbortSignal.timeout(2500)
    })
    if (resp?.ok) {
      return {
        ok: true,
        mode: 'github-notebook',
        url: QWEN3_COLAB_NOTEBOOK_URL,
        localPath
      }
    }
  } catch {
    // Offline atau tidak terjangkau -> lanjut ke fallback aman
  }
  return {
    ok: true,
    mode: 'fallback-create',
    url: QWEN3_COLAB_NEW_URL,
    snippet: getQwen3ColabSnippet(),
    localPath
  }
}

const MIME_BY_EXT = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4'
}

function defaultExecFile(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => {
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || err?.message || '')
        })
      })
    } catch (err) {
      resolve({ code: 1, stdout: '', stderr: String(err?.message || err) })
    }
  })
}

/**
 * Deteksi ketersediaan akselerator GPU (NVIDIA CUDA / Apple Silicon MPS) untuk Qwen3-TTS lokal.
 */
export async function detectGpuHardware({
  platform = process.platform,
  arch = process.arch,
  execFileFn = null
} = {}) {
  if (platform === 'darwin' && arch === 'arm64') {
    return {
      supported: true,
      type: 'mps',
      name: 'Apple Silicon (MPS)',
      label: 'Apple Silicon GPU (MPS) — Siap Lokal'
    }
  }

  const runner = execFileFn || defaultExecFile
  if (platform === 'win32' || platform === 'linux') {
    const res = await runner(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader'],
      { timeout: 2500, env: process.env }
    )
    if (res.code === 0 && res.stdout.trim()) {
      const firstLine = res.stdout.trim().split(/\r?\n/)[0].trim()
      if (firstLine) {
        return {
          supported: true,
          type: 'cuda',
          name: firstLine,
          label: `NVIDIA GPU (${firstLine}) — Siap Lokal`
        }
      }
    }
  }

  return {
    supported: false,
    type: 'cpu',
    name: null,
    label: 'CPU Saja (Tanpa GPU NVIDIA) — Disarankan Remote / Google Colab'
  }
}

function normalizeQwen3BaseUrl(endpoint = 'http://127.0.0.1:8890') {
  const raw = String(endpoint || 'http://127.0.0.1:8890').trim() || 'http://127.0.0.1:8890'
  const u = new URL(raw)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Protokol endpoint tidak valid: ${u.protocol}`)
  }
  return u.toString().replace(/\/+(?:v1\/audio\/speech|api\/audio\/speak|health)?\/?$/i, '')
}

/**
 * Periksa status kesehatan server Qwen3-TTS (`GET /health`).
 */
export async function probeQwen3Health(
  endpoint = 'http://127.0.0.1:8890',
  { fetchFn = fetch } = {}
) {
  let base = 'http://127.0.0.1:8890'
  try {
    base = normalizeQwen3BaseUrl(endpoint)
  } catch (err) {
    return { ok: true, online: false, endpoint: String(endpoint || ''), info: null, error: err.message }
  }

  try {
    const resp = await fetchFn(`${base}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(2500)
    })
    if (!resp.ok) {
      return { ok: true, online: false, endpoint: base, info: null, error: `HTTP ${resp.status}` }
    }
    const info = await resp.json().catch(() => null)
    const isQwenEngine = !info || String(info.engine || '').toLowerCase().includes('qwen3') || info.status === 'ok'
    return {
      ok: true,
      online: Boolean(isQwenEngine),
      endpoint: base,
      info
    }
  } catch (err) {
    return {
      ok: true,
      online: false,
      endpoint: base,
      info: null,
      error: err?.message || String(err)
    }
  }
}

/**
 * Periksa apakah dependensi Python Qwen3-TTS (`faster_qwen3_tts`/`qwen_tts` + `soundfile`) terpasang.
 */
export async function checkQwen3PythonDeps({ pythonCmd = null, execFileFn = null } = {}) {
  if (!pythonCmd) {
    return { installed: false, backend: null, hasSoundfile: false, pythonCmd: null }
  }
  const runner = execFileFn || defaultExecFile
  const probeScript = [
    'import importlib.util as u',
    'b = "faster_qwen3_tts" if u.find_spec("faster_qwen3_tts") else ("qwen_tts" if u.find_spec("qwen_tts") else "")',
    'sf = bool(u.find_spec("soundfile"))',
    'print(f"{b}|{1 if sf else 0}")'
  ].join('; ')

  const res = await runner(pythonCmd, ['-c', probeScript], { timeout: 4500, env: process.env })
  if (res.code !== 0 || !res.stdout) {
    return { installed: false, backend: null, hasSoundfile: false, pythonCmd }
  }
  const lastLine = res.stdout.trim().split(/\r?\n/).pop() || ''
  const [backendRaw = '', sfRaw = '0'] = lastLine.split('|')
  const backend = backendRaw.trim() || null
  const hasSoundfile = sfRaw.trim() === '1'
  return {
    installed: Boolean(backend && hasSoundfile),
    backend,
    hasSoundfile,
    pythonCmd
  }
}

/**
 * Pasang paket Python `faster-qwen3-tts` (atau fallback `qwen-tts`) + `soundfile`.
 */
export async function installQwen3Deps({
  pythonCmd,
  platform = process.platform,
  execFileFn = null
} = {}) {
  if (!pythonCmd) {
    return { ok: false, backend: null, error: 'Python 3.10+ belum terdeteksi di sistem.' }
  }
  const runner = execFileFn || defaultExecFile
  const runPip = async (pkgs, extra = []) => {
    return await runner(
      pythonCmd,
      ['-m', 'pip', 'install', '--prefer-binary', '--disable-pip-version-check', '--no-warn-script-location', ...pkgs, ...extra],
      { timeout: 600000, env: { ...process.env, PYTHONUTF8: '1' } }
    )
  }

  let res = await runPip(['faster-qwen3-tts', 'transformers==5.15.1', 'soundfile'])
  let backend = 'faster-qwen3-tts'
  if (res.code !== 0 && platform !== 'win32') {
    res = await runPip(['faster-qwen3-tts', 'transformers==5.15.1', 'soundfile'], ['--break-system-packages'])
  }

  if (res.code !== 0) {
    backend = 'qwen-tts'
    res = await runPip(['qwen-tts', 'transformers==4.57.3', 'soundfile'])
    if (res.code !== 0 && platform !== 'win32') {
      res = await runPip(['qwen-tts', 'transformers==4.57.3', 'soundfile'], ['--break-system-packages'])
    }
  }

  if (res.code !== 0) {
    const errText = `${res.stderr || ''}\n${res.stdout || ''}`.trim().split(/\r?\n/).slice(-3).join(' | ')
    return {
      ok: false,
      backend: null,
      error: errText || 'Gagal memasang modul Qwen3-TTS via pip'
    }
  }

  return {
    ok: true,
    backend,
    output: res.stdout.trim()
  }
}

export function sanitizeVoiceProfileCharId(characterId) {
  const safe = String(characterId || 'default')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
  return safe || 'default'
}

/**
 * Salin file audio referensi karakter ke penyimpanan permanen lokal `~/.hermes-avatar/voice-profiles/<charId>/`.
 */
export async function saveCharacterVoiceProfileAudio({
  characterId = 'default',
  sourcePath,
  baseDir = join(homedir(), '.hermes-avatar')
} = {}) {
  const cleanSrc = String(sourcePath || '').trim()
  if (!cleanSrc || !existsSync(cleanSrc)) {
    return { ok: false, error: 'File audio referensi tidak ditemukan.' }
  }

  const ext = extname(cleanSrc).toLowerCase()
  if (!VOICE_PROFILE_ALLOWED_EXTS.has(ext)) {
    return { ok: false, error: `Format audio tidak didukung (${ext || 'tanpa ekstensi'}). Gunakan .wav, .mp3, .ogg, .flac, atau .m4a.` }
  }

  const st = await stat(cleanSrc)
  if (!st.isFile() || st.size <= 0) {
    return { ok: false, error: 'File audio kosong atau tidak valid.' }
  }
  if (st.size > 25 * 1024 * 1024) {
    return { ok: false, error: 'Ukuran file audio referensi terlalu besar (maksimal 25 MB; cukup klip 3–10 detik).' }
  }

  const safeCharId = sanitizeVoiceProfileCharId(characterId)
  const charDir = join(baseDir, 'voice-profiles', safeCharId)
  await mkdir(charDir, { recursive: true })

  // Bersihkan file referensi lama milik karakter yang sama agar tidak menumpuk
  try {
    const entries = await readdir(charDir)
    for (const f of entries) {
      if (f.startsWith('ref.')) {
        await rm(join(charDir, f), { force: true }).catch(() => {})
      }
    }
  } catch {
    // Abaikan jika gagal listing awal
  }

  const destPath = join(charDir, `ref${ext}`)
  await copyFile(cleanSrc, destPath)

  return {
    ok: true,
    characterId: safeCharId,
    path: destPath,
    fileName: basename(cleanSrc),
    sizeKb: Math.max(1, Math.round(st.size / 1024))
  }
}

/**
 * Hapus salinan audio referensi karakter di `~/.hermes-avatar/voice-profiles/<charId>/`.
 */
export async function deleteCharacterVoiceProfileAudio({
  characterId = 'default',
  baseDir = join(homedir(), '.hermes-avatar')
} = {}) {
  const safeCharId = sanitizeVoiceProfileCharId(characterId)
  const charDir = join(baseDir, 'voice-profiles', safeCharId)
  await rm(charDir, { recursive: true, force: true }).catch(() => {})
  return { ok: true, characterId: safeCharId }
}

/**
 * Baca file audio referensi lokal sebagai data URL base64 untuk diputar di Settings (Preview Asli).
 */
export async function readVoiceProfilePreviewDataUrl(filePath) {
  const cleanPath = String(filePath || '').trim()
  if (!cleanPath || !existsSync(cleanPath)) {
    return { ok: false, error: 'File audio referensi tidak ditemukan.' }
  }
  const ext = extname(cleanPath).toLowerCase()
  const mime = MIME_BY_EXT[ext]
  if (!mime) {
    return { ok: false, error: `Format audio tidak didukung untuk preview (${ext}).` }
  }
  const st = await stat(cleanPath)
  if (!st.isFile() || st.size <= 0) {
    return { ok: false, error: 'File audio kosong.' }
  }
  if (st.size > 15 * 1024 * 1024) {
    return { ok: false, error: 'File terlalu besar untuk preview instan (> 15 MB).' }
  }
  const buf = await readFile(cleanPath)
  return {
    ok: true,
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    fileName: basename(cleanPath),
    sizeKb: Math.max(1, Math.round(st.size / 1024))
  }
}

/**
 * Ekstrak URL HTTP/HTTPS valid dari teks clipboard (memprioritaskan URL tunnel Colab/ngrok).
 */
export function extractHttpUrlFromText(raw) {
  const matches = String(raw || '').match(/https?:\/\/[^\s"'<>)\]]+/gi)
  if (!matches || matches.length === 0) return null

  const cleaned = []
  for (const m of matches) {
    const stripped = m.replace(/[.,;:!?]+$/, '')
    try {
      const u = new URL(stripped)
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        cleaned.push(stripped.replace(/\/+$/, ''))
      }
    } catch {
      // Lewati token URL yang rusak
    }
  }
  if (cleaned.length === 0) return null

  const preferred = cleaned.find((u) => /trycloudflare\.com|ngrok|modal\.run|hf\.space|localhost|127\.0\.0\.1/i.test(u))
  return preferred || cleaned[0]
}

async function readVoiceLibraryIndex(libDir) {
  const indexPath = join(libDir, 'library.json')
  try {
    if (!existsSync(indexPath)) return []
    const raw = await readFile(indexPath, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function writeVoiceLibraryIndex(libDir, items) {
  await mkdir(libDir, { recursive: true })
  const indexPath = join(libDir, 'library.json')
  await writeFile(indexPath, JSON.stringify(items, null, 2), 'utf8')
}

async function validateSourceAudioFile(sourcePath) {
  const cleanSrc = String(sourcePath || '').trim()
  if (!cleanSrc || !existsSync(cleanSrc)) {
    return { ok: false, error: 'File audio referensi tidak ditemukan.' }
  }
  const ext = extname(cleanSrc).toLowerCase()
  if (!VOICE_PROFILE_ALLOWED_EXTS.has(ext)) {
    return { ok: false, error: `Format audio tidak didukung (${ext || 'tanpa ekstensi'}). Gunakan .wav, .mp3, .ogg, .flac, atau .m4a.` }
  }
  const st = await stat(cleanSrc)
  if (!st.isFile() || st.size <= 0) {
    return { ok: false, error: 'File audio kosong atau tidak valid.' }
  }
  if (st.size > 25 * 1024 * 1024) {
    return { ok: false, error: 'Ukuran file audio referensi terlalu besar (maksimal 25 MB; cukup klip 3–10 detik).' }
  }
  return {
    ok: true,
    cleanSrc,
    ext,
    fileName: basename(cleanSrc),
    sizeKb: Math.max(1, Math.round(st.size / 1024))
  }
}

/**
 * Daftar seluruh suara di Pustaka Suara lokal (`~/.hermes-avatar/voice-library/`),
 * sekaligus mengimpor otomatis file legacy dari `~/.hermes-avatar/voice-profiles/` bila ada.
 */
export async function listVoiceLibrary({ baseDir = join(homedir(), '.hermes-avatar') } = {}) {
  const libDir = join(baseDir, 'voice-library')
  await mkdir(libDir, { recursive: true })

  let items = await readVoiceLibraryIndex(libDir)
  let changed = false

  // Buang entri yang file audionya sudah hilang
  const validItems = items.filter((it) => it && typeof it.path === 'string' && existsSync(it.path))
  if (validItems.length !== items.length) {
    items = validItems
    changed = true
  }

  // Migrasi otomatis file lama di voice-profiles/<charId>/ref.<ext> agar tidak hilang
  const legacyDir = join(baseDir, 'voice-profiles')
  if (existsSync(legacyDir)) {
    try {
      const charDirs = await readdir(legacyDir, { withFileTypes: true })
      for (const dirent of charDirs) {
        if (!dirent.isDirectory()) continue
        const charId = dirent.name
        if (items.some((it) => it.legacyCharId === charId)) continue
        const subDir = join(legacyDir, charId)
        const files = await readdir(subDir).catch(() => [])
        const refFile = files.find((f) => /^ref\.[a-z0-9]+$/i.test(f))
        if (!refFile) continue
        const legacyPath = join(subDir, refFile)
        const info = await validateSourceAudioFile(legacyPath)
        if (!info.ok) continue
        const id = `v-${randomUUID().slice(0, 8)}`
        const destPath = join(libDir, `${id}${info.ext}`)
        await copyFile(legacyPath, destPath)
        items.push({
          id,
          name: charId === 'default' ? 'Suara Karakter' : charId,
          fileName: info.fileName,
          path: destPath,
          ext: info.ext,
          refText: '',
          sizeKb: info.sizeKb,
          legacyCharId: charId,
          createdAt: new Date().toISOString()
        })
        changed = true
      }
    } catch {
      // Abaikan kegagalan pemindaian direktori legacy
    }
  }

  if (changed) {
    await writeVoiceLibraryIndex(libDir, items)
  }
  return { ok: true, items }
}

/**
 * Tambah klip suara baru ke Pustaka Suara permanen (`~/.hermes-avatar/voice-library/`).
 */
export async function addVoiceLibraryItem({
  name = '',
  sourcePath,
  refText = '',
  baseDir = join(homedir(), '.hermes-avatar')
} = {}) {
  const info = await validateSourceAudioFile(sourcePath)
  if (!info.ok) return info

  const libDir = join(baseDir, 'voice-library')
  const { items } = await listVoiceLibrary({ baseDir })

  const defaultName = info.fileName.replace(/\.[^.]+$/, '') || 'Suara Kustom'
  const cleanName = String(name || '').trim() || defaultName
  const id = `v-${randomUUID().slice(0, 8)}`
  const destPath = join(libDir, `${id}${info.ext}`)

  await mkdir(libDir, { recursive: true })
  await copyFile(info.cleanSrc, destPath)

  const item = {
    id,
    name: cleanName.slice(0, 80),
    fileName: info.fileName,
    path: destPath,
    ext: info.ext,
    refText: String(refText || '').trim(),
    sizeKb: info.sizeKb,
    createdAt: new Date().toISOString()
  }

  const nextItems = [...items, item]
  await writeVoiceLibraryIndex(libDir, nextItems)
  return { ok: true, item, items: nextItems }
}

/**
 * Ubah nama tampilan atau transkrip suara pada entri Pustaka Suara.
 */
export async function updateVoiceLibraryItem({
  id,
  name,
  refText,
  baseDir = join(homedir(), '.hermes-avatar')
} = {}) {
  const cleanId = String(id || '').trim()
  if (!cleanId) return { ok: false, error: 'ID suara wajib diisi.' }

  const libDir = join(baseDir, 'voice-library')
  const { items } = await listVoiceLibrary({ baseDir })
  const target = items.find((it) => it.id === cleanId)
  if (!target) {
    return { ok: false, error: 'Entri suara tidak ditemukan di pustaka.' }
  }

  if (typeof name === 'string' && name.trim()) {
    target.name = name.trim().slice(0, 80)
  }
  if (typeof refText === 'string') {
    target.refText = refText.trim()
  }

  await writeVoiceLibraryIndex(libDir, items)
  return { ok: true, item: target, items }
}

/**
 * Hapus satu suara beserta file audionya dari Pustaka Suara lokal.
 */
export async function deleteVoiceLibraryItem({
  id,
  baseDir = join(homedir(), '.hermes-avatar')
} = {}) {
  const cleanId = String(id || '').trim()
  if (!cleanId) return { ok: false, error: 'ID suara wajib diisi.' }

  const libDir = join(baseDir, 'voice-library')
  const { items } = await listVoiceLibrary({ baseDir })
  const target = items.find((it) => it.id === cleanId)
  if (target?.path) {
    await rm(target.path, { force: true }).catch(() => {})
  }
  const nextItems = items.filter((it) => it.id !== cleanId)
  await writeVoiceLibraryIndex(libDir, nextItems)
  return { ok: true, deletedId: cleanId, items: nextItems }
}

/**
 * Skrip siap-salin Google Colab GPU T4 gratis untuk laptop tanpa GPU lokal.
 * Sepenuhnya self-contained (menulis qwen3_tts_server.py langsung di Colab tanpa curl GitHub).
 */
export function getQwen3ColabSnippet() {
  return String.raw`# Jalankan di Google Colab (Runtime -> Change runtime type -> T4 GPU)
!apt-get -qq update && apt-get -qq install -y sox > /dev/null 2>&1
!pip install -q faster-qwen3-tts "transformers==5.15.1" soundfile
!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared

import torch
if not torch.cuda.is_available():
    print("\n" + "!" * 64)
    print("PERINGATAN: Google Colab masih berjalan di CPU (bukan GPU T4)!")
    print("Klik menu: Runtime -> Ubah jenis runtime -> T4 GPU -> Simpan, lalu jalankan ulang sel ini.")
    print("Melanjutkan mode CPU sementara (lebih lambat saat memuat model)...")
    print("!" * 64 + "\n", flush=True)

SERVER_PY = r'''
import base64, hashlib, inspect, io, json, os, re, shutil, subprocess, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("QWEN3_TTS_PORT", "8890"))
MODEL_ID = os.environ.get("QWEN3_TTS_MODEL", "Qwen/Qwen3-TTS-12Hz-0.6B-Base")
ALLOWED_EXTS = {".wav", ".mp3", ".ogg", ".flac", ".m4a"}
REF_CACHE_DIR = os.path.join(tempfile.gettempdir(), "hermes_qwen3_refs")
_lock = threading.Lock()
_engine = None
_backend = None
_device = "cpu"
_error = ""

def _safe_ref_hash(raw):
    val = str(raw or "").strip().lower()
    return val if re.fullmatch(r"[a-f0-9]{8,64}", val) else ""

def _store_cached_wav(ref_hash, src_path):
    h = _safe_ref_hash(ref_hash)
    if not h or not src_path or not os.path.isfile(src_path):
        return src_path
    try:
        os.makedirs(REF_CACHE_DIR, exist_ok=True)
        dest = os.path.join(REF_CACHE_DIR, f"{h}.wav")
        tmp_dest = f"{dest}.{os.getpid()}.tmp"
        shutil.copyfile(src_path, tmp_dest)
        os.replace(tmp_dest, dest)
        return dest
    except Exception:
        return src_path

def _patch_qwen_tts_compat():
    try:
        from qwen_tts.core.tokenizer_12hz.modeling_qwen3_tts_tokenizer_v2 import Qwen3TTSTokenizerV2Encoder
        prop = getattr(Qwen3TTSTokenizerV2Encoder, "upsample", None)
        if isinstance(prop, property) and prop.fset is None:
            orig_fget = prop.fget
            def _get_u(self):
                if "_qwen_upsample_override" in self.__dict__:
                    return self.__dict__["_qwen_upsample_override"]
                return orig_fget(self) if orig_fget else None
            def _set_u(self, val):
                self.__dict__["_qwen_upsample_override"] = val
            Qwen3TTSTokenizerV2Encoder.upsample = property(_get_u, _set_u)
    except Exception:
        pass

def get_engine():
    global _engine, _backend, _device, _error
    if _engine is not None:
        return _engine, _backend
    with _lock:
        if _engine is not None:
            return _engine, _backend
        try:
            import torch
            _device = "cuda" if torch.cuda.is_available() else "cpu"
        except Exception:
            _device = "cpu"
        _patch_qwen_tts_compat()
        print(f"[Qwen3-TTS] Memuat {MODEL_ID} di {_device}...", flush=True)
        if _device == "cuda":
            try:
                from faster_qwen3_tts import FasterQwen3TTS
                _engine = FasterQwen3TTS.from_pretrained(MODEL_ID)
                _backend = "faster_qwen3_tts"
                _error = ""
                print("[Qwen3-TTS] FasterQwen3TTS siap!", flush=True)
                return _engine, _backend
            except Exception as exc:
                _error = str(exc)
                print(f"[Qwen3-TTS] FasterQwen3TTS fallback: {exc}", flush=True)
        from qwen_tts import Qwen3TTSModel
        _engine = Qwen3TTSModel.from_pretrained(MODEL_ID)
        _backend = "qwen_tts"
        _error = ""
        print("[Qwen3-TTS] Qwen3TTSModel siap!", flush=True)
        return _engine, _backend

def _prewarm():
    global _error
    try:
        get_engine()
    except Exception as exc:
        _error = str(exc)
        print(f"[Qwen3-TTS] Gagal memuat model: {exc}", flush=True)

def _ensure_wav(path_str):
    if os.path.splitext(path_str)[1].lower() == ".wav":
        return path_str, None
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return path_str, None
    fd, out_wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", path_str, "-ar", "24000", "-ac", "1", out_wav], check=True, timeout=30)
        return out_wav, out_wav
    except Exception:
        try: os.remove(out_wav)
        except Exception: pass
        return path_str, None

def _call_voice_clone(eng, backend_name, clean_text, lang, ref_path, ref_text):
    use_xvec = not bool(ref_text)
    kw = {"text": clean_text, "language": lang, "ref_audio": ref_path, "ref_text": ref_text if ref_text else ""}
    primary_key = "xvec_only" if backend_name == "faster_qwen3_tts" else "x_vector_only_mode"
    alt_key = "x_vector_only_mode" if primary_key == "xvec_only" else "xvec_only"
    kw[primary_key] = use_xvec
    try:
        return eng.generate_voice_clone(**kw)
    except TypeError as exc:
        err_msg = str(exc)
        if primary_key in err_msg or "unexpected keyword argument" in err_msg:
            kw.pop(primary_key, None)
            kw[alt_key] = use_xvec
            return eng.generate_voice_clone(**kw)
        raise

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args): pass
    def _json(self, code, obj):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(raw)
    def do_GET(self):
        if self.path in ("/", "/health"):
            self._json(200, {"status": "ok", "engine": "Qwen3-TTS", "model": MODEL_ID, "ready": _engine is not None, "backend": _backend or "unloaded", "device": _device, "supports_xvec_only": True, "supports_x_vector_only": True, "server_version": "2", "error": _error or None})
        else:
            self._json(404, {"error": "Not found"})
    def do_POST(self):
        if self.path not in ("/v1/audio/speech", "/api/audio/speak"):
            return self._json(404, {"error": "Not found"})
        n = int(self.headers.get("Content-Length", 0))
        data = json.loads(self.rfile.read(n).decode("utf-8", "replace") or "{}")
        text = str(data.get("input") or data.get("text") or "").strip()
        if not text:
            return self._json(400, {"error": "Text is empty"})
        clean_text = re.sub(r"[\r\n\t]+", " ", text).strip()
        lang_raw = str(data.get("language") or data.get("lang") or "").strip().lower()
        lang = {"ja": "Japanese", "jp": "Japanese", "id": "Indonesian", "en": "English", "zh": "Chinese"}.get(lang_raw, "Japanese" if re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", clean_text) else "Auto")
        ref_b64 = str(data.get("ref_audio_base64") or "").strip()
        ref_hash = _safe_ref_hash(data.get("ref_audio_hash") or "")
        ref_ext = str(data.get("ref_audio_ext") or ".wav").strip().lower()
        if ref_ext not in ALLOWED_EXTS: ref_ext = ".wav"
        ref_text = str(data.get("ref_text") or "").strip()
        tmp_in = tmp_wav = None
        cached_used = False
        try:
            import soundfile as sf
            eng, backend_name = get_engine()
            ref_path = ""
            if ref_b64:
                raw_ref = base64.b64decode(ref_b64)
                if not ref_hash:
                    ref_hash = hashlib.sha256(raw_ref).hexdigest()[:24]
                with tempfile.NamedTemporaryFile(suffix=ref_ext, delete=False) as tf:
                    tf.write(raw_ref)
                    tmp_in = tf.name
                converted, tmp_wav = _ensure_wav(tmp_in)
                ref_path = _store_cached_wav(ref_hash, converted)
                cached_used = True
            elif ref_hash:
                cached_candidate = os.path.join(REF_CACHE_DIR, f"{ref_hash}.wav")
                if os.path.isfile(cached_candidate):
                    ref_path = cached_candidate
                    cached_used = True
                else:
                    return self._json(409, {"error": "Reference audio not cached on server yet", "code": "REF_AUDIO_CACHE_MISS"})
            with _lock:
                if ref_path and os.path.isfile(ref_path) and hasattr(eng, "generate_voice_clone"):
                    wavs, sr = _call_voice_clone(eng, backend_name, clean_text, lang, ref_path, ref_text)
                else:
                    wavs, sr = eng.generate_custom_voice(text=clean_text, language=lang, speaker=str(data.get("voice") or "Vivian"))
            arr = wavs[0] if isinstance(wavs, (list, tuple)) else wavs
            if hasattr(arr, "detach"): arr = arr.detach().cpu().numpy()
            buf = io.BytesIO()
            sf.write(buf, arr, sr, format="WAV")
            wav = buf.getvalue()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav)))
            self.send_header("Access-Control-Allow-Origin", "*")
            if cached_used:
                self.send_header("X-Qwen3-Ref-Cached", "1")
            self.end_headers()
            self.wfile.write(wav)
        except Exception as err:
            self._json(500, {"error": str(err)})
        finally:
            for p in (tmp_in, tmp_wav):
                if p and os.path.exists(p):
                    try: os.remove(p)
                    except Exception: pass

if os.environ.get("QWEN3_PREWARM", "") in ("1", "true", "yes"):
    threading.Thread(target=_prewarm, daemon=True).start()
print(f"[Qwen3-TTS] Listening on 127.0.0.1:{PORT}", flush=True)
ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
'''

with open("qwen3_tts_server.py", "w", encoding="utf-8") as f:
    f.write(SERVER_PY.lstrip())

import os, subprocess, threading, time, re, urllib.request
env = {**os.environ, "QWEN3_PREWARM": "1"}
srv = subprocess.Popen(["python3", "-u", "qwen3_tts_server.py"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
threading.Thread(target=lambda: [print(line, end="", flush=True) for line in srv.stdout], daemon=True).start()

for _ in range(30):
    try:
        if urllib.request.urlopen("http://127.0.0.1:8890/health", timeout=1).status == 200:
            break
    except Exception:
        time.sleep(0.5)

tun = subprocess.Popen(["cloudflared", "tunnel", "--url", "http://127.0.0.1:8890"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
for line in tun.stdout:
    m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
    if m:
        url = m.group(0)
        print("\n" + "=" * 60, flush=True)
        print("TEMPEL URL INI KE HERMES DESKTOP PET:", url, flush=True)
        print("=" * 60 + "\n", flush=True)`
}
