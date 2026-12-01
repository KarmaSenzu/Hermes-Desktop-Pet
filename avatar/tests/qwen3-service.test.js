import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  detectGpuHardware,
  probeQwen3Health,
  checkQwen3PythonDeps,
  saveCharacterVoiceProfileAudio,
  deleteCharacterVoiceProfileAudio,
  readVoiceProfilePreviewDataUrl,
  getQwen3ColabSnippet,
  resolveColabNotebookLaunch,
  extractHttpUrlFromText,
  listVoiceLibrary,
  addVoiceLibraryItem,
  updateVoiceLibraryItem,
  deleteVoiceLibraryItem
} from '../src/main/qwen3-service.js'

const tempDirs = []
async function makeTempDir(prefix = 'hermes-qwen3-test-') {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})

describe('qwen3-service', () => {
  it('detectGpuHardware mendeteksi Apple Silicon MPS, NVIDIA CUDA, dan CPU fallback', async () => {
    const mps = await detectGpuHardware({ platform: 'darwin', arch: 'arm64' })
    expect(mps.supported).toBe(true)
    expect(mps.type).toBe('mps')

    const cuda = await detectGpuHardware({
      platform: 'win32',
      arch: 'x64',
      execFileFn: vi.fn(async () => ({ code: 0, stdout: 'NVIDIA GeForce RTX 4060, 8188 MiB\n', stderr: '' }))
    })
    expect(cuda.supported).toBe(true)
    expect(cuda.type).toBe('cuda')
    expect(cuda.name).toContain('RTX 4060')

    const cpu = await detectGpuHardware({
      platform: 'win32',
      arch: 'x64',
      execFileFn: vi.fn(async () => ({ code: 1, stdout: '', stderr: 'not found' }))
    })
    expect(cpu.supported).toBe(false)
    expect(cpu.type).toBe('cpu')
  })

  it('probeQwen3Health membaca status server HTTP 200 & menangani server offline dengan bersih', async () => {
    const okRes = await probeQwen3Health('http://127.0.0.1:8890/', {
      fetchFn: vi.fn(async (url) => {
        expect(url).toBe('http://127.0.0.1:8890/health')
        return {
          ok: true,
          json: async () => ({ status: 'ok', engine: 'Qwen3-TTS', device: 'cuda' })
        }
      })
    })
    expect(okRes.online).toBe(true)
    expect(okRes.info.device).toBe('cuda')

    const offRes = await probeQwen3Health('http://127.0.0.1:8890', {
      fetchFn: vi.fn(async () => {
        throw new Error('ECONNREFUSED')
      })
    })
    expect(offRes.ok).toBe(true)
    expect(offRes.online).toBe(false)
  })

  it('checkQwen3PythonDeps mem-parsing hasil probe backend & soundfile', async () => {
    const res = await checkQwen3PythonDeps({
      pythonCmd: 'python',
      execFileFn: vi.fn(async () => ({ code: 0, stdout: 'faster_qwen3_tts|1\n', stderr: '' }))
    })
    expect(res.installed).toBe(true)
    expect(res.backend).toBe('faster_qwen3_tts')
    expect(res.hasSoundfile).toBe(true)
  })

  it('saveCharacterVoiceProfileAudio, readVoiceProfilePreviewDataUrl, dan deleteCharacterVoiceProfileAudio bekerja lengkap', async () => {
    const dir = await makeTempDir()
    const badSrc = join(dir, 'virus.exe')
    await writeFile(badSrc, 'MZ', 'utf8')
    const rejected = await saveCharacterVoiceProfileAudio({
      characterId: 'mother-live2d',
      sourcePath: badSrc,
      baseDir: dir
    })
    expect(rejected.ok).toBe(false)

    const wavSrc = join(dir, 'chara_voice.wav')
    await writeFile(wavSrc, Buffer.from([82, 73, 70, 70, 0, 0, 0, 0]))
    const savedWav = await saveCharacterVoiceProfileAudio({
      characterId: 'mother-live2d',
      sourcePath: wavSrc,
      baseDir: dir
    })
    expect(savedWav.ok).toBe(true)
    expect(savedWav.path.endsWith('ref.wav')).toBe(true)
    expect(existsSync(savedWav.path)).toBe(true)

    const preview = await readVoiceProfilePreviewDataUrl(savedWav.path)
    expect(preview.ok).toBe(true)
    expect(preview.dataUrl.startsWith('data:audio/wav;base64,')).toBe(true)

    // Mengganti dengan .mp3 harus menghapus ref.wav lama
    const mp3Src = join(dir, 'chara_voice.mp3')
    await writeFile(mp3Src, Buffer.from([73, 68, 51]))
    const savedMp3 = await saveCharacterVoiceProfileAudio({
      characterId: 'mother-live2d',
      sourcePath: mp3Src,
      baseDir: dir
    })
    expect(savedMp3.ok).toBe(true)
    expect(savedMp3.path.endsWith('ref.mp3')).toBe(true)
    expect(existsSync(savedWav.path)).toBe(false)
    expect(existsSync(savedMp3.path)).toBe(true)

    await deleteCharacterVoiceProfileAudio({ characterId: 'mother-live2d', baseDir: dir })
    expect(existsSync(savedMp3.path)).toBe(false)
  })

  it('getQwen3ColabSnippet menyediakan skrip Google Colab T4 self-contained yang siap dijalankan', () => {
    const snippet = getQwen3ColabSnippet()
    expect(snippet).toContain('faster-qwen3-tts')
    expect(snippet).toContain('transformers==5.15.1')
    expect(snippet).toContain('sox')
    expect(snippet).toContain('qwen3_tts_server.py')
    expect(snippet).toContain('trycloudflare')
    expect(snippet).toContain('xvec_only')
    expect(snippet).toContain('x_vector_only_mode')
    expect(snippet).toContain('_call_voice_clone')
    expect(snippet).toContain('supports_xvec_only')
    expect(snippet).toContain('ref_audio_base64')
    expect(snippet).toContain('ref_audio_hash')
    expect(snippet).toContain('_patch_qwen_tts_compat')
    expect(snippet).toContain('ffmpeg')
    expect(snippet).not.toContain('raw.githubusercontent.com')
  })

  it('extractHttpUrlFromText memilih URL tunnel Colab/ngrok dari teks clipboard', () => {
    expect(extractHttpUrlFromText('TEMPEL URL INI: https://abc-demo.trycloudflare.com/ atau info')).toBe('https://abc-demo.trycloudflare.com')
    expect(extractHttpUrlFromText('Lihat https://example.com lalu https://my-voice.ngrok-free.app')).toBe('https://my-voice.ngrok-free.app')
    expect(extractHttpUrlFromText('bukan url sama sekali')).toBeNull()
  })

  it('Voice Library CRUD & migrasi legacy voice-profiles bekerja lengkap', async () => {
    const dir = await makeTempDir()

    // Simulasikan file legacy di ~/.hermes-avatar/voice-profiles/mother-live2d/ref.wav
    const legacyDir = join(dir, 'voice-profiles', 'mother-live2d')
    await mkdir(legacyDir, { recursive: true })
    await writeFile(join(legacyDir, 'ref.wav'), Buffer.from([82, 73, 70, 70, 1, 2]))

    const migrated = await listVoiceLibrary({ baseDir: dir })
    expect(migrated.ok).toBe(true)
    expect(migrated.items).toHaveLength(1)
    expect(migrated.items[0].legacyCharId).toBe('mother-live2d')
    expect(existsSync(migrated.items[0].path)).toBe(true)

    // Tambah suara baru ke pustaka
    const mp3Src = join(dir, 'jingliu_jp.mp3')
    await writeFile(mp3Src, Buffer.from([73, 68, 51, 3, 0]))
    const added = await addVoiceLibraryItem({
      name: 'Jingliu JP',
      sourcePath: mp3Src,
      refText: 'こんにちは',
      baseDir: dir
    })
    expect(added.ok).toBe(true)
    expect(added.item.name).toBe('Jingliu JP')
    expect(added.items).toHaveLength(2)

    // Ubah nama & transkrip
    const updated = await updateVoiceLibraryItem({
      id: added.item.id,
      name: 'Jingliu Anime',
      refText: 'おはよう！',
      baseDir: dir
    })
    expect(updated.ok).toBe(true)
    expect(updated.item.name).toBe('Jingliu Anime')
    expect(updated.item.refText).toBe('おはよう！')

    // Hapus dari pustaka
    const deleted = await deleteVoiceLibraryItem({ id: added.item.id, baseDir: dir })
    expect(deleted.ok).toBe(true)
    expect(existsSync(added.item.path)).toBe(false)
    expect(deleted.items).toHaveLength(1)
  })

  it('colab/hermes_qwen3_tts.ipynb valid nbformat 4 dengan default GPU T4 & script Qwen3 lengkap', async () => {
    const nbPath = resolve(__dirname, '../../colab/hermes_qwen3_tts.ipynb')
    expect(existsSync(nbPath)).toBe(true)
    const nb = JSON.parse(await readFile(nbPath, 'utf8'))
    expect(nb.nbformat).toBe(4)
    expect(nb.metadata?.colab?.gpuType).toBe('T4')
    const codeSrc = nb.cells.filter((c) => c.cell_type === 'code').map((c) => c.source.join('')).join('\n')
    expect(codeSrc).toContain('faster-qwen3-tts')
    expect(codeSrc).toContain('transformers==5.15.1')
    expect(codeSrc).toContain('NGROK_STATIC_DOMAIN')
    expect(codeSrc).toContain('ref_audio_hash')
    expect(codeSrc).toContain('_call_voice_clone')
  })

  it('resolveColabNotebookLaunch beralih ke fallback-create saat GitHub 404 & github-notebook saat 200', async () => {
    const okLaunch = await resolveColabNotebookLaunch({
      fetchFn: vi.fn(async () => ({ ok: true, status: 200 }))
    })
    expect(okLaunch.mode).toBe('github-notebook')
    expect(okLaunch.url).toContain('colab.research.google.com/github/')

    const fallbackLaunch = await resolveColabNotebookLaunch({
      fetchFn: vi.fn(async () => ({ ok: false, status: 404 }))
    })
    expect(fallbackLaunch.mode).toBe('fallback-create')
    expect(fallbackLaunch.url).toBe('https://colab.research.google.com/#create=true')
    expect(fallbackLaunch.snippet).toContain('_call_voice_clone')
  })
})
