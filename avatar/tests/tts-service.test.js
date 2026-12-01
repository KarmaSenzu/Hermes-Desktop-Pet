import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveTtsUrl, synthesizeTts, clearQwen3RefCache } from '../src/main/tts-service.js'

describe('tts-service.resolveTtsUrl', () => {
  it('mengubah ws:// dan wss:// ke endpoint /api/audio/speak HTTP(S)', () => {
    expect(resolveTtsUrl('ws://127.0.0.1:9119/api/ws?token=abc')).toBe('http://127.0.0.1:9119/api/audio/speak')
    expect(resolveTtsUrl('wss://example.com:8443/api/ws')).toBe('https://example.com:8443/api/audio/speak')
  })

  it('fallback aman ke localhost:9119 bila URL tidak valid', () => {
    expect(resolveTtsUrl('not-a-valid-url')).toBe('http://127.0.0.1:9119/api/audio/speak')
  })
})

describe('tts-service.synthesizeTts — alur Kokoro & fallback', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('menyalakan Kokoro secara otomatis dan tetap menunggu saat port 8880 mati (noFallback)', async () => {
    const startKokoro = vi.fn(async () => ({ ok: true, already: false }))
    const isPortOpen = vi.fn(async () => false)
    const wavBytes = Uint8Array.from([82, 73, 70, 70]).buffer // "RIFF"
    const fetchMock = vi.fn(async (url) => {
      expect(url).toBe('http://127.0.0.1:8880/v1/audio/speech')
      return {
        ok: true,
        arrayBuffer: async () => wavBytes
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await synthesizeTts({
      text: 'Halo Kokoro!',
      voice: 'jf_alpha',
      options: { provider: 'kokoro', intonation: 'anime', speed: 1.25, noFallback: true },
      isPortOpen,
      startKokoro
    })

    expect(startKokoro).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(res).not.toBeNull()
    expect(res.ok).toBe(true)
    expect(res.isKokoro).toBe(true)
    expect(res.voice).toBe('jf_alpha')
    expect(res.mimeType).toBe('audio/wav')
    expect(res.dataUrl).toBe('data:audio/wav;base64,UklGRg==')
  })

  it('tidak pernah mengembalikan null bila startKokoro gagal dan noFallback aktif', async () => {
    const startKokoro = vi.fn(async () => ({ ok: false, error: 'Python tidak ditemukan' }))
    const isPortOpen = vi.fn(async () => false)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await synthesizeTts({
      text: 'Tes uji kokoro',
      voice: 'af_heart',
      options: { provider: 'kokoro', noFallback: true },
      isPortOpen,
      startKokoro
    })

    expect(startKokoro).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(res).not.toBeNull()
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/Python tidak ditemukan/i)
  })

  it('jatuh ke fallback Hermes /api/audio/speak bila Kokoro gagal dan noFallback false', async () => {
    const startKokoro = vi.fn(async () => ({ ok: false, error: 'Kokoro offline' }))
    const isPortOpen = vi.fn(async () => false)
    const fetchMock = vi.fn(async (url, init) => {
      expect(url).toBe('http://127.0.0.1:9119/api/audio/speak')
      const body = JSON.parse(init.body)
      expect(body.voice).toBe('id-ID-GadisNeural')
      return {
        ok: true,
        json: async () => ({
          ok: true,
          data_url: 'data:audio/mpeg;base64,AAAA',
          mime_type: 'audio/mpeg'
        })
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await synthesizeTts({
      text: 'Halo dari fallback Hermes',
      voice: 'jf_alpha',
      options: { provider: 'kokoro' },
      sessionToken: 'tok-123',
      isPortOpen,
      startKokoro
    })

    expect(startKokoro).toHaveBeenCalledTimes(1)
    expect(res).not.toBeNull()
    expect(res.ok).toBe(true)
    expect(res.isFallback).toBe(true)
    expect(res.mimeType).toBe('audio/mpeg')
    expect(res.base64).toBe('AAAA')
  })

  it('mencoba startKokoro ulang bila port awal terbuka namun fetch Kokoro gagal', async () => {
    const isPortOpen = vi.fn(async () => true)
    const startKokoro = vi.fn(async () => ({ ok: true }))
    const wavBytes = Uint8Array.from([82, 73, 70, 70]).buffer
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => wavBytes
      })
    vi.stubGlobal('fetch', fetchMock)

    const res = await synthesizeTts({
      text: 'Coba lagi',
      voice: 'af_heart',
      options: { provider: 'kokoro', noFallback: true },
      isPortOpen,
      startKokoro
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(startKokoro).toHaveBeenCalledTimes(1)
    expect(res.ok).toBe(true)
    expect(res.mimeType).toBe('audio/wav')
  })

  it('Qwen3-TTS mengirim parameter voice cloning & bahasa Jepang saat aktif', async () => {
    const wavBytes = Uint8Array.from([82, 73, 70, 70]).buffer
    const fetchMock = vi.fn(async (url, init) => {
      expect(url).toBe('http://127.0.0.1:8890/v1/audio/speech')
      const body = JSON.parse(init.body)
      expect(body.language).toBe('Japanese')
      expect(body.ref_audio).toBe('C:/voices/chara_ref.wav')
      expect(body.ref_text).toBe('おはよう！')
      return { ok: true, arrayBuffer: async () => wavBytes }
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await synthesizeTts({
      text: 'おはようございます！',
      voice: 'jf_alpha',
      options: {
        provider: 'qwen3',
        lang: 'ja',
        qwen3Endpoint: 'http://127.0.0.1:8890',
        refAudioPath: 'C:/voices/chara_ref.wav',
        refText: 'おはよう！',
        noFallback: true
      }
    })

    expect(res.ok).toBe(true)
    expect(res.isQwen3).toBe(true)
    expect(res.mimeType).toBe('audio/wav')
  })

  it('Qwen3-TTS gagal mengembalikan error saat noFallback=true dan fallback ke ja-JP-NanamiNeural saat noFallback=false', async () => {
    const fetchFail = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })
    vi.stubGlobal('fetch', fetchFail)

    const errRes = await synthesizeTts({
      text: 'こんにちは',
      voice: 'jf_alpha',
      options: { provider: 'qwen3', lang: 'ja', noFallback: true }
    })
    expect(errRes.ok).toBe(false)
    expect(errRes.error).toMatch(/Qwen3-TTS/i)

    const isPortOpen = vi.fn(async () => false)
    const fetchFallback = vi.fn(async (url, init) => {
      if (url.includes(':8890')) {
        throw new Error('Qwen3 offline')
      }
      expect(url).toBe('http://127.0.0.1:9119/api/audio/speak')
      const body = JSON.parse(init.body)
      expect(body.voice).toBe('ja-JP-NanamiNeural')
      return {
        ok: true,
        json: async () => ({
          ok: true,
          data_url: 'data:audio/mpeg;base64,BBBB',
          mime_type: 'audio/mpeg'
        })
      }
    })
    vi.stubGlobal('fetch', fetchFallback)

    const fbRes = await synthesizeTts({
      text: 'こんにちは',
      voice: 'jf_alpha',
      options: { provider: 'qwen3', lang: 'ja' },
      isPortOpen
    })
    expect(fbRes.ok).toBe(true)
    expect(fbRes.isFallback).toBe(true)
    expect(fbRes.base64).toBe('BBBB')
  })

  it('Qwen3-TTS remote (Colab/trycloudflare) membaca file .mp3 lokal lalu mengirim ref_audio_base64 dan ref_audio_ext', async () => {
    clearQwen3RefCache()
    const dir = mkdtempSync(join(tmpdir(), 'hermes-tts-mp3-'))
    const mp3Path = join(dir, 'sample.mp3')
    writeFileSync(mp3Path, Buffer.from([73, 68, 51, 3, 0]))
    try {
      const wavBytes = Uint8Array.from([82, 73, 70, 70]).buffer
      const fetchMock = vi.fn(async (url, init) => {
        expect(url).toBe('https://demo.trycloudflare.com/v1/audio/speech')
        const body = JSON.parse(init.body)
        expect(body.ref_audio_ext).toBe('.mp3')
        expect(body.ref_audio_hash).toMatch(/^[a-f0-9]{24}$/)
        expect(body.ref_audio_base64).toBe(Buffer.from([73, 68, 51, 3, 0]).toString('base64'))
        return { ok: true, headers: new Headers(), arrayBuffer: async () => wavBytes }
      })
      vi.stubGlobal('fetch', fetchMock)

      const res = await synthesizeTts({
        text: 'こんにちは',
        voice: 'jf_alpha',
        options: {
          provider: 'qwen3',
          lang: 'ja',
          qwen3Endpoint: 'https://demo.trycloudflare.com',
          refAudioPath: mp3Path,
          noFallback: true
        }
      })
      expect(res.ok).toBe(true)
      expect(res.isQwen3).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Qwen3-TTS remote skip upload base64 saat cache hit & otomatis retry saat server 409 CACHE_MISS', async () => {
    clearQwen3RefCache()
    const dir = mkdtempSync(join(tmpdir(), 'hermes-tts-hash-'))
    const wavPath = join(dir, 'ref.wav')
    writeFileSync(wavPath, Buffer.from([82, 73, 70, 70, 9, 8, 7, 6]))
    try {
      const wavBytes = Uint8Array.from([82, 73, 70, 70]).buffer
      let callCount = 0
      const fetchMock = vi.fn(async (_url, init) => {
        callCount += 1
        const body = JSON.parse(init.body)
        if (callCount === 1) {
          expect(body.ref_audio_base64).toBeTruthy()
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'x-qwen3-ref-cached': '1' }),
            arrayBuffer: async () => wavBytes
          }
        }
        if (callCount === 2) {
          // Request kedua tidak perlu mengirim ref_audio_base64
          expect(body.ref_audio_base64).toBeUndefined()
          expect(body.ref_audio_hash).toMatch(/^[a-f0-9]{24}$/)
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'x-qwen3-ref-cached': '1' }),
            arrayBuffer: async () => wavBytes
          }
        }
        if (callCount === 3) {
          // Simulasi server Colab restart -> cache hilang -> 409
          expect(body.ref_audio_base64).toBeUndefined()
          return {
            ok: false,
            status: 409,
            headers: new Headers(),
            text: async () => JSON.stringify({ code: 'REF_AUDIO_CACHE_MISS' })
          }
        }
        // Call ke-4 adalah retry otomatis dengan ref_audio_base64
        expect(body.ref_audio_base64).toBeTruthy()
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-qwen3-ref-cached': '1' }),
          arrayBuffer: async () => wavBytes
        }
      })
      vi.stubGlobal('fetch', fetchMock)

      const opts = {
        provider: 'qwen3',
        lang: 'ja',
        qwen3Endpoint: 'https://cache-demo.trycloudflare.com',
        refAudioPath: wavPath,
        noFallback: true
      }
      const r1 = await synthesizeTts({ text: 'satu', voice: 'jf_alpha', options: opts })
      const r2 = await synthesizeTts({ text: 'dua', voice: 'jf_alpha', options: opts })
      const r3 = await synthesizeTts({ text: 'tiga', voice: 'jf_alpha', options: opts })
      expect(r1.ok).toBe(true)
      expect(r2.ok).toBe(true)
      expect(r3.ok).toBe(true)
      expect(callCount).toBe(4)
    } finally {
      clearQwen3RefCache()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
