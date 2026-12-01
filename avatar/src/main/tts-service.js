/**
 * tts-service.js — Layanan Text-to-Speech (Qwen3-TTS Voice Clone, Kokoro-TTS lokal, Hermes Dashboard /speak, Windows SAPI, msedge-tts)
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'

const uploadedRefCache = new Set()

export function clearQwen3RefCache() {
  uploadedRefCache.clear()
}

export function resolveTtsUrl(customWsUrl) {
  const wsUrl = customWsUrl || process.env['HERMES_WS_URL'] || 'ws://127.0.0.1:9119/api/ws'
  try {
    const u = new URL(wsUrl)
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:'
    u.pathname = '/api/audio/speak'
    u.search = ''
    u.hash = ''
    return u.toString()
  } catch {
    return 'http://127.0.0.1:9119/api/audio/speak'
  }
}

function mapQwenLanguage(lang) {
  const l = String(lang || '').trim().toLowerCase()
  if (l === 'ja' || l === 'jp' || l === 'japanese') return 'Japanese'
  if (l === 'id' || l === 'indonesian') return 'Indonesian'
  if (l === 'zh' || l === 'cn' || l === 'chinese') return 'Chinese'
  if (l.startsWith('en') || l === 'english') return 'English'
  return 'Auto'
}

export function resolveEdgeFallbackVoice(chosenVoice, lang) {
  const l = String(lang || '').trim().toLowerCase()
  const v = String(chosenVoice || '').trim()
  if ((l === 'ja' || l === 'jp') && !/^ja-/i.test(v)) {
    return /(_m|ardi|adam|michael|george|lewis|fenrir|onyx|keita)/i.test(v)
      ? 'ja-JP-KeitaNeural'
      : 'ja-JP-NanamiNeural'
  }
  return /^[a-z]{2}_/i.test(v) ? 'id-ID-GadisNeural' : (v || 'id-ID-GadisNeural')
}

function isLoopbackHttpUrl(urlStr) {
  try {
    const u = new URL(urlStr)
    const h = u.hostname.toLowerCase()
    return h === '127.0.0.1' || h === 'localhost' || h === '::1'
  } catch {
    return true
  }
}

export async function synthesizeTts({
  text,
  voice,
  options = {},
  sessionToken,
  isPortOpen,
  startKokoro,
  kokoroPort = 8880
}) {
  const chosenVoice = voice || 'af_heart'
  const isQwen3 = options.provider === 'qwen3'
  const isKokoro = !isQwen3 && (options.provider === 'kokoro' || /^[a-z]{2}_/i.test(chosenVoice))

  // 0) Jalur Qwen3-TTS (Voice Cloning GPU Lokal atau Remote Server)
  if (isQwen3) {
    const endpoint = String(options.qwen3Endpoint || 'http://127.0.0.1:8890').trim() || 'http://127.0.0.1:8890'
    const qwenUrl = endpoint.endsWith('/speech')
      ? endpoint
      : `${endpoint.replace(/\/+$/, '')}/v1/audio/speech`
    const refAudioPath = String(options.refAudioPath || '').trim()
    const refText = String(options.refText || '').trim()
    let refAudioBuf = null
    let refAudioHash = ''

    if (refAudioPath && !isLoopbackHttpUrl(qwenUrl) && existsSync(refAudioPath)) {
      try {
        const st = await stat(refAudioPath)
        if (st.isFile() && st.size > 0 && st.size <= 15 * 1024 * 1024) {
          refAudioBuf = await readFile(refAudioPath)
          refAudioHash = createHash('sha256').update(refAudioBuf).digest('hex').slice(0, 24)
        }
      } catch {
        // Abaikan bila file tidak dapat dibaca
      }
    }

    const cacheKey = refAudioHash ? `${qwenUrl}|${refAudioHash}` : ''
    const alreadyCached = Boolean(cacheKey && uploadedRefCache.has(cacheKey))

    const sendQwenRequest = async (includeBase64) => {
      const payload = {
        model: 'qwen3-tts',
        input: String(text),
        voice: chosenVoice,
        language: mapQwenLanguage(options.lang),
        speed: options.speed || 1.0,
        ref_audio: refAudioPath,
        ref_text: refText,
        xvec_only: !refText,
        x_vector_only_mode: !refText,
        response_format: 'wav'
      }
      if (refAudioPath) {
        payload.ref_audio_ext = extname(refAudioPath).toLowerCase() || '.wav'
      }
      if (refAudioHash) {
        payload.ref_audio_hash = refAudioHash
      }
      if (includeBase64 && refAudioBuf) {
        payload.ref_audio_base64 = refAudioBuf.toString('base64')
      }
      return await fetch(qwenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify(payload)
      })
    }

    let qwenError = ''
    try {
      let resp = await sendQwenRequest(!alreadyCached)
      if (resp.status === 409 && refAudioBuf && alreadyCached) {
        uploadedRefCache.delete(cacheKey)
        resp = await sendQwenRequest(true)
      }
      if (resp.ok) {
        if (cacheKey && resp.headers?.get?.('x-qwen3-ref-cached') === '1') {
          uploadedRefCache.add(cacheKey)
        }
        const arrayBuf = await resp.arrayBuffer()
        const buf = Buffer.from(arrayBuf)
        const base64 = buf.toString('base64')
        return {
          ok: true,
          dataUrl: `data:audio/wav;base64,${base64}`,
          base64,
          mimeType: 'audio/wav',
          isQwen3: true,
          voice: chosenVoice
        }
      }
      const errBody = await resp.text().catch(() => '')
      qwenError = `HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 160)}` : ''}`
      console.warn('[tts-service] Qwen3-TTS error:', qwenError)
    } catch (err) {
      qwenError = err?.message || String(err)
      console.warn('[tts-service] Server Qwen3-TTS tidak terjangkau, mencoba jalur cadangan:', qwenError)
    }

    if (options.noFallback) {
      const needsColabScriptUpdate = /ref_text is required/i.test(qwenError)
      const hint = needsColabScriptUpdate
        ? ' Server Qwen3 yang aktif masih menjalankan skrip versi lama (tanpa mode xvec_only otomatis). Klik "⚡ Buka Colab Baru + Salin Skrip" lalu jalankan ulang sel Colab dengan skrip terbaru — atau isi kolom Transkrip Audio pada Langkah 2.'
        : ' Pastikan qwen3_tts_server.py (GPU) atau endpoint remote aktif.'
      return {
        ok: false,
        error: `Server Qwen3-TTS tidak merespons di ${qwenUrl}${qwenError ? ` (${qwenError})` : ''}.${hint}`
      }
    }
  }

  // 1) Jalur Kokoro-TTS (Lokal AI Anime — Apache 2.0 Komersial)
  // Juga dicoba sebagai cadangan cepat jika Qwen3 offline tetapi daemon Kokoro sudah aktif di portnya.
  const qwenFallbackKokoroWarm = isQwen3 && typeof isPortOpen === 'function' && await isPortOpen(kokoroPort).catch(() => false)
  if (isKokoro || qwenFallbackKokoroWarm) {
    const endpoint = options.kokoroEndpoint || 'http://127.0.0.1:8880'
    const kokoroUrl = endpoint.endsWith('/speech')
      ? endpoint
      : `${endpoint.replace(/\/+$/, '')}/v1/audio/speech`
    const kokoroVoice = /^[a-z]{2}_/i.test(chosenVoice)
      ? chosenVoice
      : (options.lang === 'ja' ? 'jf_alpha' : 'af_heart')

    const attemptKokoroFetch = async () => {
      const resp = await fetch(kokoroUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          model: 'kokoro',
          input: String(text),
          voice: kokoroVoice,
          speed: options.speed || 1.0,
          intonation: options.intonation || 'anime',
          lang: options.lang,
          response_format: 'wav'
        })
      })

      if (resp.ok) {
        const arrayBuf = await resp.arrayBuffer()
        const buf = Buffer.from(arrayBuf)
        const base64 = buf.toString('base64')
        return {
          ok: true,
          dataUrl: `data:audio/wav;base64,${base64}`,
          base64,
          mimeType: 'audio/wav',
          isKokoro: true,
          isFallback: isQwen3,
          voice: kokoroVoice
        }
      }
      const errBody = await resp.text().catch(() => '')
      console.warn(`[tts-service] Kokoro server HTTP ${resp.status}:`, errBody)
      return null
    }

    let kokoroStartError = ''
    try {
      let result = null
      const portWasOpen = typeof isPortOpen === 'function' ? await isPortOpen(kokoroPort) : true

      if (portWasOpen) {
        try {
          result = await attemptKokoroFetch()
        } catch (fetchErr) {
          console.warn('[tts-service] Percobaan awal Kokoro gagal, mencoba start ulang server:', fetchErr?.message || fetchErr)
          result = null
        }
      }

      if (!result && isKokoro && typeof startKokoro === 'function') {
        console.log(`[tts-service] Kokoro belum siap di port ${kokoroPort} — menyalakan server otomatis...`)
        const startRes = await startKokoro()
        if (startRes?.ok) {
          result = await attemptKokoroFetch()
        } else if (startRes?.error) {
          kokoroStartError = String(startRes.error)
        }
      }

      if (result) return result
    } catch (err) {
      kokoroStartError = err?.message || String(err)
      console.warn('[tts-service] Kokoro server offline / gagal diakses, mencoba jalur cadangan:', kokoroStartError)
    }

    if (isKokoro && options.noFallback) {
      return {
        ok: false,
        error: kokoroStartError
          ? `Server Kokoro-TTS (port ${kokoroPort}) gagal dijalankan: ${kokoroStartError}`
          : `Server Kokoro-TTS (port ${kokoroPort}) belum aktif atau tidak merespons. Silakan buka tab Package Hub lalu klik 'Jalankan di Background App' atau 'Buka Terminal & Jalankan Server' terlebih dahulu.`
      }
    }
  }

  // 2) Jalur utama cadangan: endpoint TTS Hermes
  const token = sessionToken
  const ttsUrl = resolveTtsUrl()
  const fallbackVoice = resolveEdgeFallbackVoice(chosenVoice, options.lang)
  const fallbackWarning = isQwen3
    ? `Server Qwen3-TTS offline. Sistem beralih sementara ke suara cadangan (${fallbackVoice}).`
    : (isKokoro
      ? `Server Kokoro offline di port 8880. Sistem beralih sementara ke suara cadangan (${fallbackVoice}).`
      : null)

  try {
    const hermesHeaders = { 'Content-Type': 'application/json' }
    if (token) hermesHeaders['X-Hermes-Session-Token'] = token
    const resp = await fetch(ttsUrl, {
      method: 'POST',
      headers: hermesHeaders,
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ text: String(text), voice: fallbackVoice })
    })
    if (resp.ok) {
      const data = await resp.json()
      if (data && data.ok && data.data_url) {
        // Sertakan base64 juga agar renderer tak bergantung pada parsing data URL.
        const ci = String(data.data_url).indexOf(',')
        const b64 = ci >= 0 ? String(data.data_url).slice(ci + 1) : ''
        return {
          ok: true,
          dataUrl: data.data_url,
          base64: b64,
          mimeType: data.mime_type || 'audio/mpeg',
          isFallback: isKokoro || isQwen3,
          warning: fallbackWarning
        }
      }
    }
  } catch {
    // Hermes tidak terjangkau → jatuh ke fallback Windows SAPI di bawah.
  }

  // 3) Fallback Offline Cepat & Pasti: Windows System.Speech SAPI
  if (process.platform === 'win32') {
    try {
      const cleanT = String(text).replace(/[\r\n\t]+/g, ' ').replace(/"/g, '""').trim()
      const b64Input = Buffer.from(cleanT, 'utf8').toString('base64')
      const psScript = `
        Add-Type -AssemblyName System.Speech
        $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
        $female = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Gender -eq 'Female' } | Select-Object -First 1
        if ($female) { $s.SelectVoice($female.VoiceInfo.Name) }
        $ms = New-Object System.IO.MemoryStream
        $s.SetOutputToWaveStream($ms)
        $bytes = [System.Convert]::FromBase64String("${b64Input}")
        $txt = [System.Text.Encoding]::UTF8.GetString($bytes)
        $s.Speak($txt)
        [System.Convert]::ToBase64String($ms.ToArray())
      `
      const base64Wav = await new Promise((res, rej) => {
        execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 12000, windowsHide: true }, (err, stdout) => {
          if (err) return rej(err)
          res(stdout.trim())
        })
      })

      if (base64Wav) {
        return {
          ok: true,
          dataUrl: `data:audio/wav;base64,${base64Wav}`,
          base64: base64Wav,
          mimeType: 'audio/wav',
          isFallback: isKokoro || isQwen3,
          warning: fallbackWarning
        }
      }
    } catch (err) {
      console.warn('[tts-service] Windows SAPI fallback gagal:', err?.message || err)
    }
  }

  // 4) Fallback darurat: msedge-tts
  try {
    const { MsEdgeTTS, OUTPUT_FORMAT } = await import('msedge-tts')
    const tts = new MsEdgeTTS()
    await tts.setMetadata(fallbackVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)

    const stream = tts.toStream(String(text))
    const chunks = []
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk))
    }
    const buffer = Buffer.concat(chunks)
    if (!buffer.length) {
      throw new Error('Edge-TTS mengembalikan audio kosong')
    }
    return {
      ok: true,
      base64: buffer.toString('base64'),
      mimeType: 'audio/mpeg',
      isFallback: isKokoro || isQwen3,
      warning: fallbackWarning
    }
  } catch (err) {
    const errMsg = err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err))
    return { ok: false, error: errMsg }
  }
}
