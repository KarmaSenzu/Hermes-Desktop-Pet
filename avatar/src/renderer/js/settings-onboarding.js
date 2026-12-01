/**
 * settings-onboarding.js
 * Tur interaktif 5 langkah untuk pengguna baru (User Onboarding / FTUE)
 * agar memahami fungsi sistem, suara/karakter, dan alur tercepat menuju "Mulai".
 */

import { renderIcon } from './icons.js'
import { escapeHtml } from './utils.js'

export const ONBOARDING_VERSION = 1

const STEPS_DATA = {
  id: [
    {
      id: 'welcome',
      badge: '1 / 5',
      shortLabel: '1. Kenalan',
      icon: 'sparkles',
      title: 'Selamat Datang di Hermes Desktop Pet',
      subtitle: 'Asisten AI interaktif berwujud avatar Live2D & 3D yang hidup di atas layar kerja Anda.',
      pillars: [
        {
          icon: 'user-round',
          title: 'Avatar Ekspresif di Desktop',
          desc: 'Karakter 2D Live2D & 3D (.vrm/.glb/.pmx/.fbx) dengan gerak fisik, ekspresi emosi, dan lip-sync real-time.'
        },
        {
          icon: 'brain',
          title: 'Otak AI + Memori Mnemosyne',
          desc: 'Terhubung ke agen Hermes yang mampu berpikir, memakai tools, serta mengingat preferensi & konteks kerja Anda.'
        },
        {
          icon: 'puzzle',
          title: 'Bisa Belajar Skill Baru Sendiri',
          desc: 'Bila menemukan tugas baru yang belum dikuasai, Hermes dapat mencari & memasang skill tambahan lewat find-skills.'
        }
      ],
      langLabel: 'Bahasa Antarmuka',
      modeLabel: 'Tingkat Tampilan Menu',
      modeSimple: 'Mode Sederhana (Pemula — 4 menu inti)',
      modeDeveloper: 'Mode Developer (Lengkap — 11 menu teknis)'
    },
    {
      id: 'features',
      badge: '2 / 5',
      shortLabel: '2. Fungsi',
      icon: 'zap',
      title: 'Apa Saja Kegunaan Sistem Ini?',
      subtitle: 'Klik salah satu kartu fungsi di bawah untuk melihat contoh penggunaan nyatanya.',
      features: [
        {
          id: 'chat-voice',
          icon: 'message-circle',
          title: 'Ngobrol Teks & Suara 2-Arah',
          desc: 'Tanya jawab langsung lewat bubble chat maupun mikrofon (Speech-to-Text + Voice).' ,
          exampleTitle: 'Contoh perintah ngobrol langsung:',
          exampleText: '"Ringkaskan agenda penting hari ini dan jelaskan langkah prioritasnya dengan santai."'
        },
        {
          id: 'voice-clone',
          icon: 'mic',
          title: 'Kloning Suara & Mode Anime JP',
          desc: 'Pilih Edge-TTS (siap pakai), Kokoro offline, atau Qwen3 Voice Clone untuk meniru suara karakter pilihan Anda.',
          exampleTitle: 'Contoh di menu Suara & TTS:',
          exampleText: 'Upload klip suara 3–10 dtk ke Pustaka Suara, bundel ke karakter favorit, lalu aktifkan Mode Anime Jepang + Subtitle Indonesia.'
        },
        {
          id: 'pc-control',
          icon: 'terminal',
          title: 'Kontrol PC, Aplikasi & Shortcut',
          desc: 'Buka aplikasi terpasang, atur timer Pomodoro, putar musik, dan panggil avatar instan lewat shortcut global.',
          exampleTitle: 'Contoh perintah kerja harian:',
          exampleText: '"Tolong buka Visual Studio Code dan pasang pengingat istirahat 25 menit dari sekarang."'
        },
        {
          id: 'web-bridge',
          icon: 'globe',
          title: 'Web Companion Chrome / Edge',
          desc: 'Kirim teks, artikel, atau halaman web yang sedang dibaca di browser langsung ke avatar desktop Anda.',
          exampleTitle: 'Cara pakai dari browser:',
          exampleText: 'Klik ekstensi Hermes Bridge di Chrome/Edge → pilih teks/halaman → minta "Jelaskan poin utama artikel ini dalam bahasa sederhana."'
        },
        {
          id: 'brain-cron',
          icon: 'database',
          title: 'Ingatan Jangka Panjang & Otomasi Cron',
          desc: 'Menyimpan fakta penting lintas sesi (Mnemosyne) serta menjadwalkan tugas otomatis & papan Kanban.',
          exampleTitle: 'Contoh memori & jadwal:',
          exampleText: '"Ingat bahwa saya sedang mengerjakan proyek Electron React-free, dan buatkan ringkasan rutin setiap jam 9 pagi."'
        },
        {
          id: 'auto-skill',
          icon: 'puzzle',
          title: 'Auto-Cari & Pasang Skill Baru',
          desc: 'Sistem menilai kemampuannya sendiri dan menawarkan untuk menginstal skill baru agar tugas yang tadinya tak bisa jadi bisa.',
          exampleTitle: 'Respons cerdas saat skill belum ada:',
          exampleText: 'Jika Anda meminta tugas baru yang belum terpasang tool-nya, Hermes akan menawarkan mencarikan skill yang tepat lalu mengujinya ulang.'
        }
      ]
    },
    {
      id: 'character-voice',
      badge: '3 / 5',
      shortLabel: '3. Karakter',
      icon: 'volume-2',
      title: 'Pilih Karakter & Gaya Suara Awal',
      subtitle: 'Setiap karakter membundel model visual dan profil suaranya masing-masing (bisa diubah kapan saja).',
      charTitle: 'Karakter Aktif (Klik untuk Memilih)',
      speechLabel: 'Bahasa Ucapan Avatar',
      speechId: 'Bahasa Indonesia (Langsung)',
      speechJpSubId: 'Anime Jepang + Subtitle Indonesia',
      engineHint: 'Secara default Edge-TTS langsung aktif tanpa instalasi. Untuk meniru suara karakter khusus, buka Suara & TTS → Qwen3 (GPU lokal atau Google Colab T4 gratis) setelah tur ini.'
    },
    {
      id: 'llm-brain',
      badge: '4 / 5',
      shortLabel: '4. Otak AI',
      icon: 'brain',
      title: 'Hubungkan Otak AI (Cukup 1 Model LLM)',
      subtitle: 'Layanan Hermes Agent berjalan otomatis di latar belakang. Agar avatar dapat menjawab pertanyaan, pastikan 1 model AI sudah terhubung.',
      hermesLabel: 'Mesin Agen Hermes (:9119)',
      hermesDesc: 'Mengelola percakapan, memori Mnemosyne, skill, dan tools',
      llmLabel: 'Model AI / LLM Aktif',
      llmMissingDesc: 'Belum ada model AI dipilih — disarankan Google Gemini (gratis) atau OpenRouter.',
      connectBtnLabel: 'Pilih / Hubungkan Model AI Sekarang',
      skipLlmHint: 'Atau lanjutkan ke langkah terakhir jika ingin melihat panduan interaksi dulu.'
    },
    {
      id: 'ready',
      badge: '5 / 5',
      shortLabel: '5. Mulai!',
      icon: 'play',
      title: 'Semua Siap — Begini Cara Memakainya',
      subtitle: 'Catatan ringkas interaksi harian begitu avatar muncul di layar desktop Anda:',
      cheats: [
        {
          icon: 'user-round',
          text: 'Seret (drag) avatar ke sudut layar mana saja; klik karakter atau tombol chat untuk membuka panel ngobrol, emosi, & pemutar musik.'
        },
        {
          icon: 'mic',
          text: 'Klik ikon mikrofon untuk bicara langsung, atau aktifkan Mode Percakapan Berkelanjutan di Suara & TTS agar bebas hands-free.'
        },
        {
          icon: 'shield-check',
          text: 'Bila memakai suara kloning Qwen3 Colab namun servernya sedang mati, avatar tetap otomatis bicara lewat cadangan Edge/Kokoro tanpa macet.'
        },
        {
          icon: 'info',
          text: 'Tur ini dapat dibuka ulang kapan saja melalui tombol "Panduan" di pojok kanan atas jendela Pengaturan.'
        }
      ],
      finishStartBtn: '🚀 Selesai & Mulai Avatar',
      finishHomeBtn: 'Selesai & Buka Beranda'
    }
  ],
  en: [
    {
      id: 'welcome',
      badge: '1 / 5',
      shortLabel: '1. Welcome',
      icon: 'sparkles',
      title: 'Welcome to Hermes Desktop Pet',
      subtitle: 'An interactive Live2D & 3D AI companion living directly above your desktop workspace.',
      pillars: [
        {
          icon: 'user-round',
          title: 'Expressive Desktop Avatar',
          desc: 'Live2D & 3D models (.vrm/.glb/.pmx/.fbx) with physics motion, emotion expressions, and real-time lip-sync.'
        },
        {
          icon: 'brain',
          title: 'Hermes AI Brain + Mnemosyne Memory',
          desc: 'Connects to the Hermes agent to think, invoke tools, and remember your preferences across sessions.'
        },
        {
          icon: 'puzzle',
          title: 'Self-Growing Skill Discovery',
          desc: 'When facing an unfamiliar task, Hermes can search and install new capabilities automatically via find-skills.'
        }
      ],
      langLabel: 'Interface Language',
      modeLabel: 'Menu Complexity',
      modeSimple: 'Simple Mode (Beginner — 4 core tabs)',
      modeDeveloper: 'Developer Mode (Full — 11 technical tabs)'
    },
    {
      id: 'features',
      badge: '2 / 5',
      shortLabel: '2. Features',
      icon: 'zap',
      title: 'What Can This System Do?',
      subtitle: 'Click any capability card below to inspect real commands you can try.',
      features: [
        {
          id: 'chat-voice',
          icon: 'message-circle',
          title: 'Two-Way Text & Voice Chat',
          desc: 'Chat naturally via text bubbles or speak directly with microphone Speech-to-Text + TTS playback.',
          exampleTitle: 'Example voice/chat prompt:',
          exampleText: '"Summarize my top priorities for today and give me concise actionable steps."'
        },
        {
          id: 'voice-clone',
          icon: 'mic',
          title: 'Voice Cloning & Anime JP Mode',
          desc: 'Choose instant Edge-TTS, offline Kokoro, or Qwen3 Voice Clone bundled per character.',
          exampleTitle: 'How to clone a character voice:',
          exampleText: 'Upload a 3–10s clean audio clip into Voice Library, bind it to your character, and optionally toggle Japanese Anime + English/ID subtitles.'
        },
        {
          id: 'pc-control',
          icon: 'terminal',
          title: 'App Launcher, Shortcuts & Pomodoro',
          desc: 'Launch installed desktop apps, run focus timers, play Lo-Fi/music, and summon chat via global shortcuts.',
          exampleTitle: 'Example desktop command:',
          exampleText: '"Open Visual Studio Code and start a 25-minute focus timer."'
        },
        {
          id: 'web-bridge',
          icon: 'globe',
          title: 'Browser Web Companion',
          desc: 'Send highlighted text or full web pages from Chrome/Edge straight to your desktop avatar.',
          exampleTitle: 'Browser workflow:',
          exampleText: 'Click the Hermes Bridge extension in Chrome/Edge and ask the avatar to explain or summarize the active article.'
        },
        {
          id: 'brain-cron',
          icon: 'database',
          title: 'Long-Term Memory & Cron Automation',
          desc: 'Persistent Mnemosyne memory across chats, scheduled Cron prompts, and task boards.',
          exampleTitle: 'Example memory & schedule:',
          exampleText: '"Remember my coding preferences and prepare a quick status briefing every morning."'
        },
        {
          id: 'auto-skill',
          icon: 'puzzle',
          title: 'Automatic Skill Learning',
          desc: 'Assesses missing capabilities and offers to find & install new skills when needed.',
          exampleTitle: 'Smart capability expansion:',
          exampleText: 'If you ask for a specialized workflow not yet installed, Hermes offers to find and add the matching skill and retry.'
        }
      ]
    },
    {
      id: 'character-voice',
      badge: '3 / 5',
      shortLabel: '3. Character',
      icon: 'volume-2',
      title: 'Pick Your Character & Voice Style',
      subtitle: 'Each character bundles its own visual model and cloned voice profile (changeable anytime).',
      charTitle: 'Active Character (Click to Select)',
      speechLabel: 'Avatar Speech Language',
      speechId: 'Native Interface Language',
      speechJpSubId: 'Japanese Anime Voice + Subtitles',
      engineHint: 'Edge-TTS works out of the box with zero setup. To clone custom character voices, visit Voice & TTS → Qwen3 (local GPU or free Google Colab T4) after this tour.'
    },
    {
      id: 'llm-brain',
      badge: '4 / 5',
      shortLabel: '4. AI Brain',
      icon: 'brain',
      title: 'Connect Your AI Brain (1 LLM Model)',
      subtitle: 'The Hermes daemon runs automatically in the background. Connect at least 1 AI model so your avatar can converse.',
      hermesLabel: 'Hermes Agent Daemon (:9119)',
      hermesDesc: 'Handles reasoning, Mnemosyne memory, skills, and tools',
      llmLabel: 'Active AI / LLM Model',
      llmMissingDesc: 'No AI model selected yet — Google Gemini (free tier) or OpenRouter recommended.',
      connectBtnLabel: 'Select / Connect AI Model Now',
      skipLlmHint: 'Or continue to the final step if you want to finish the tour first.'
    },
    {
      id: 'ready',
      badge: '5 / 5',
      shortLabel: '5. Launch!',
      icon: 'play',
      title: 'Ready to Go — Quick Interaction Guide',
      subtitle: 'Keep these handy tips in mind once the avatar appears on your desktop:',
      cheats: [
        {
          icon: 'user-round',
          text: 'Drag the avatar anywhere on screen; click the character or chat toggle to open chat, emotions, and music controls.'
        },
        {
          icon: 'mic',
          text: 'Use the mic button or enable Continuous Conversation in Voice & TTS for hands-free talking.'
        },
        {
          icon: 'shield-check',
          text: 'If remote Qwen3 Colab is offline when you speak, the avatar smoothly falls back to Edge/Kokoro without blocking.'
        },
        {
          icon: 'info',
          text: 'You can reopen this walkthrough anytime using the "Guide" button in the top-right header.'
        }
      ],
      finishStartBtn: '🚀 Finish & Start Avatar',
      finishHomeBtn: 'Finish & Open Home'
    }
  ]
}

export function getOnboardingSteps(locale = 'id') {
  return locale === 'en' ? STEPS_DATA.en : STEPS_DATA.id
}

export function initOnboarding({
  modalEl,
  openBtnEl,
  getSettings,
  saveSettings,
  getLocale,
  setLocale,
  applyTranslations,
  getCurrentUiMode,
  setUiMode,
  selectCharacter,
  saveVoiceSpeechMode,
  getCharacterThumb,
  getServiceStatus,
  checkLlmStatus,
  navigateToSection,
  startAvatar,
  showToast
} = {}) {
  if (!modalEl) return { open: () => {} }

  let stepIdx = 0
  let selectedFeatureId = 'chat-voice'
  let liveBrainState = { loading: true, hermesOk: false, llmOk: false, modelLabel: '' }

  const markCompleted = () => {
    const s = getSettings?.()
    if (!s) return
    s.onboarding = { completed: true, version: ONBOARDING_VERSION }
    saveSettings?.(s)
  }

  const closeModal = ({ complete = true } = {}) => {
    if (complete) markCompleted()
    modalEl.hidden = true
  }

  const probeBrainStatus = async () => {
    liveBrainState = { loading: true, hermesOk: false, llmOk: false, modelLabel: '' }
    try {
      const [svc, llm] = await Promise.all([
        getServiceStatus?.().catch(() => null),
        checkLlmStatus?.().catch(() => null)
      ])
      liveBrainState = {
        loading: false,
        hermesOk: Boolean(svc?.hermes),
        llmOk: Boolean(llm?.ok && llm?.model),
        modelLabel: llm?.model ? `${llm.model}${llm.provider ? ` (${llm.provider})` : ''}` : ''
      }
    } catch {
      liveBrainState = { loading: false, hermesOk: false, llmOk: false, modelLabel: '' }
    }
    if (!modalEl.hidden && stepIdx === 3) {
      render()
    }
  }

  const renderStepBody = (step, locale) => {
    const curSettings = getSettings?.() || {}
    if (step.id === 'welcome') {
      const curMode = getCurrentUiMode?.() || 'simple'
      return `
        <div class="onboarding-pillar-grid">
          ${step.pillars.map((p) => `
            <div class="onboarding-pillar-card">
              <div style="display:flex; align-items:center; gap:6px; color:var(--accent);">
                ${renderIcon(p.icon, { size: 16 })}
                <strong>${escapeHtml(p.title)}</strong>
              </div>
              <p>${escapeHtml(p.desc)}</p>
            </div>
          `).join('')}
        </div>
        <div class="onboarding-pref-row">
          <div class="onboarding-pref-box">
            <span class="onboarding-pref-label">${escapeHtml(step.langLabel)}</span>
            <div class="onboarding-choice-group">
              <button type="button" class="onboarding-choice-btn ${locale === 'id' ? 'active' : ''}" data-ob-lang="id">Indonesia</button>
              <button type="button" class="onboarding-choice-btn ${locale === 'en' ? 'active' : ''}" data-ob-lang="en">English</button>
            </div>
          </div>
          <div class="onboarding-pref-box">
            <span class="onboarding-pref-label">${escapeHtml(step.modeLabel)}</span>
            <div class="onboarding-choice-group">
              <button type="button" class="onboarding-choice-btn ${curMode === 'simple' ? 'active' : ''}" data-ob-mode="simple">${escapeHtml(step.modeSimple)}</button>
              <button type="button" class="onboarding-choice-btn ${curMode === 'advanced' ? 'active' : ''}" data-ob-mode="advanced">${escapeHtml(step.modeDeveloper)}</button>
            </div>
          </div>
        </div>
      `
    }

    if (step.id === 'features') {
      const activeFeature = step.features.find((f) => f.id === selectedFeatureId) || step.features[0]
      return `
        <div class="onboarding-feature-grid">
          ${step.features.map((f) => `
            <button type="button" class="onboarding-feature-card ${f.id === activeFeature.id ? 'active' : ''}" data-ob-feature="${escapeHtml(f.id)}">
              <span style="color:var(--accent); flex-shrink:0; margin-top:2px;">${renderIcon(f.icon, { size: 17 })}</span>
              <span>
                <span class="onboarding-feature-title">${escapeHtml(f.title)}</span>
                <span class="onboarding-feature-desc">${escapeHtml(f.desc)}</span>
              </span>
            </button>
          `).join('')}
        </div>
        <div class="onboarding-example-box">
          <strong style="display:block; margin-bottom:2px; color:var(--accent);">${escapeHtml(activeFeature.exampleTitle)}</strong>
          <span>${escapeHtml(activeFeature.exampleText)}</span>
        </div>
      `
    }

    if (step.id === 'character-voice') {
      const chars = Array.isArray(curSettings.characters) ? curSettings.characters : []
      const activeChar = chars.find((c) => c.active) || chars[0]
      const speechMode = curSettings.tts?.speechLanguageMode === 'jp_sub_id' ? 'jp_sub_id' : 'id'
      return `
        <div>
          <div class="onboarding-pref-label" style="margin-bottom:6px;">${escapeHtml(step.charTitle)}</div>
          <div class="onboarding-char-strip">
            ${chars.map((c) => {
              const thumb = getCharacterThumb?.(c) || c.image || ''
              const isAct = activeChar && c.id === activeChar.id
              return `
                <button type="button" class="onboarding-char-chip ${isAct ? 'active' : ''}" data-ob-char="${escapeHtml(c.id)}">
                  ${thumb ? `<img src="${escapeHtml(thumb)}" alt="" />` : `<span style="padding:10px;">${renderIcon('user-round', { size: 22 })}</span>`}
                  <span>${escapeHtml(c.name)}</span>
                </button>
              `
            }).join('')}
          </div>
        </div>
        <div class="onboarding-pref-box">
          <span class="onboarding-pref-label">${escapeHtml(step.speechLabel)}</span>
          <div class="onboarding-choice-group">
            <button type="button" class="onboarding-choice-btn ${speechMode === 'id' ? 'active' : ''}" data-ob-speech="id">${escapeHtml(step.speechId)}</button>
            <button type="button" class="onboarding-choice-btn ${speechMode === 'jp_sub_id' ? 'active' : ''}" data-ob-speech="jp_sub_id">${escapeHtml(step.speechJpSubId)}</button>
          </div>
          <p class="hint" style="margin:4px 0 0;">${escapeHtml(step.engineHint)}</p>
        </div>
      `
    }

    if (step.id === 'llm-brain') {
      const hPillClass = liveBrainState.hermesOk ? 'ready' : 'warning'
      const hPillText = liveBrainState.loading
        ? (locale === 'en' ? 'Checking…' : 'Memeriksa…')
        : (liveBrainState.hermesOk ? (locale === 'en' ? 'Active' : 'Aktif') : (locale === 'en' ? 'Starting' : 'Belum Aktif'))
      const lPillClass = liveBrainState.llmOk ? 'ready' : 'warning'
      const lPillText = liveBrainState.loading
        ? (locale === 'en' ? 'Checking…' : 'Memeriksa…')
        : (liveBrainState.llmOk ? (locale === 'en' ? 'Ready' : 'Siap') : (locale === 'en' ? 'Not Set' : 'Belum Dipilih'))
      return `
        <div class="onboarding-status-list">
          <div class="onboarding-status-row">
            <div>
              <strong style="font-size:12.5px; display:block;">${escapeHtml(step.hermesLabel)}</strong>
              <span class="hint" style="margin:0;">${escapeHtml(step.hermesDesc)}</span>
            </div>
            <span class="prereq-pill ${hPillClass}">${escapeHtml(hPillText)}</span>
          </div>
          <div class="onboarding-status-row">
            <div style="min-width:0;">
              <strong style="font-size:12.5px; display:block;">${escapeHtml(step.llmLabel)}</strong>
              <span class="hint" style="margin:0;">${escapeHtml(liveBrainState.modelLabel || step.llmMissingDesc)}</span>
            </div>
            <span class="prereq-pill ${lPillClass}">${escapeHtml(lPillText)}</span>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <button type="button" class="mini-btn primary" data-ob-action="open-llm">${escapeHtml(step.connectBtnLabel)}</button>
          <span class="hint" style="margin:0;">${escapeHtml(step.skipLlmHint)}</span>
        </div>
      `
    }

    return `
      <div class="onboarding-cheat-list">
        ${step.cheats.map((ch) => `
          <div class="onboarding-cheat-item">
            <span style="color:var(--accent); flex-shrink:0; margin-top:1px;">${renderIcon(ch.icon, { size: 16 })}</span>
            <span>${escapeHtml(ch.text)}</span>
          </div>
        `).join('')}
      </div>
    `
  }

  const render = () => {
    const locale = (getLocale?.() === 'en') ? 'en' : 'id'
    const steps = getOnboardingSteps(locale)
    const step = steps[stepIdx] || steps[0]
    const isFirst = stepIdx === 0
    const isLast = stepIdx === steps.length - 1

    const skipText = locale === 'en' ? 'Skip' : 'Lewati'
    const backText = locale === 'en' ? 'Back' : 'Kembali'
    const nextText = locale === 'en' ? 'Next' : 'Lanjut'

    modalEl.innerHTML = `
      <div class="modal onboarding-modal-box" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
        <div class="onboarding-header">
          <div class="onboarding-brand">
            <div class="format-emblem theme-blue" style="width:40px; height:40px; flex-shrink:0;">
              ${renderIcon(step.icon, { size: 20 })}
            </div>
            <div style="min-width:0;">
              <h2 id="onboarding-title" class="onboarding-title">${escapeHtml(step.title)}</h2>
              <div class="onboarding-subtitle">${escapeHtml(step.subtitle)}</div>
            </div>
          </div>
          <button type="button" class="mini-btn browse" data-ob-action="skip" title="${escapeHtml(skipText)}">${escapeHtml(skipText)}</button>
        </div>

        <div class="onboarding-step-bar">
          <div class="onboarding-step-dots">
            ${steps.map((s, idx) => `
              <button type="button" class="onboarding-step-dot ${idx === stepIdx ? 'active' : (idx < stepIdx ? 'done' : '')}" data-ob-goto="${idx}">${escapeHtml(s.shortLabel)}</button>
            `).join('')}
          </div>
          <span class="hint" style="margin:0;">${escapeHtml(step.badge)}</span>
        </div>

        <div class="onboarding-body">
          ${renderStepBody(step, locale)}
        </div>

        <div class="onboarding-footer">
          <button type="button" class="modal-btn secondary" data-ob-action="prev" ${isFirst ? 'disabled' : ''}>${escapeHtml(backText)}</button>
          <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end;">
            ${isLast
              ? `
                <button type="button" class="modal-btn secondary" data-ob-action="finish-home">${escapeHtml(step.finishHomeBtn)}</button>
                <button type="button" class="modal-btn primary" data-ob-action="finish-start" style="background:var(--accent,#3b82f6); color:#fff;">${escapeHtml(step.finishStartBtn)}</button>
              `
              : `<button type="button" class="modal-btn primary" data-ob-action="next" style="background:var(--accent,#3b82f6); color:#fff;">${escapeHtml(nextText)} →</button>`
            }
          </div>
        </div>
      </div>
    `

    modalEl.querySelectorAll('[data-ob-goto]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-ob-goto'))
        if (Number.isInteger(idx) && idx >= 0 && idx < steps.length) {
          stepIdx = idx
          render()
          if (idx === 3) probeBrainStatus()
        }
      })
    })

    modalEl.querySelectorAll('[data-ob-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lang = btn.getAttribute('data-ob-lang') === 'en' ? 'en' : 'id'
        const s = getSettings?.()
        if (s) {
          s.ui = { ...(s.ui || {}), language: lang }
          saveSettings?.(s)
        }
        setLocale?.(lang)
        applyTranslations?.(document)
        const langSel = document.getElementById('ui-language-select')
        if (langSel) langSel.value = lang
        render()
      })
    })

    modalEl.querySelectorAll('[data-ob-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-ob-mode') === 'advanced' ? 'advanced' : 'simple'
        setUiMode?.(mode)
        render()
      })
    })

    modalEl.querySelectorAll('[data-ob-feature]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedFeatureId = btn.getAttribute('data-ob-feature') || 'chat-voice'
        render()
      })
    })

    modalEl.querySelectorAll('[data-ob-char]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const charId = btn.getAttribute('data-ob-char')
        if (charId) selectCharacter?.(charId)
        render()
      })
    })

    modalEl.querySelectorAll('[data-ob-speech]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-ob-speech') === 'jp_sub_id' ? 'jp_sub_id' : 'id'
        saveVoiceSpeechMode?.(mode)
        render()
      })
    })

    modalEl.querySelectorAll('[data-ob-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-ob-action')
        if (action === 'skip' || action === 'finish-home') {
          closeModal({ complete: true })
          if (action === 'finish-home') {
            showToast?.(
              locale === 'en' ? 'Tour Completed' : 'Panduan Selesai',
              locale === 'en' ? 'Click "Guide" anytime in the top bar to reopen.' : 'Klik tombol "Panduan" kapan saja di kanan atas bila ingin melihat ulang.',
              'success',
              '✨'
            )
          }
        } else if (action === 'prev' && stepIdx > 0) {
          stepIdx -= 1
          render()
        } else if (action === 'next' && stepIdx < steps.length - 1) {
          stepIdx += 1
          render()
          if (stepIdx === 3) probeBrainStatus()
        } else if (action === 'open-llm') {
          closeModal({ complete: true })
          navigateToSection?.('llm')
        } else if (action === 'finish-start') {
          closeModal({ complete: true })
          startAvatar?.()
        }
      })
    })
  }

  const open = (startStep = 0) => {
    stepIdx = Math.max(0, Math.min(4, Number(startStep) || 0))
    modalEl.hidden = false
    render()
    if (stepIdx === 3) probeBrainStatus()
  }

  openBtnEl?.addEventListener('click', () => open(0))

  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) closeModal({ complete: true })
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalEl.hidden) {
      closeModal({ complete: true })
    }
  })

  const cur = getSettings?.()
  if (!cur?.onboarding?.completed) {
    setTimeout(() => {
      const latest = getSettings?.()
      if (!latest?.onboarding?.completed && modalEl.hidden) {
        open(0)
      }
    }, 350)
  }

  return { open, close: closeModal }
}
