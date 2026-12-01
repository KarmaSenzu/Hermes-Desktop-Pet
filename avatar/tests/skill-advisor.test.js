import { describe, it, expect, vi } from 'vitest'
import {
  isAcademicJournalQuery,
  detectSkillRecommendation,
  getInstalledSkillEnrichment,
  renderSkillInstallRecommendationCard,
  extractSkillOfferTag,
  stripSkillOfferTag,
  detectDirectSkillSearchRequest,
  renderSkillsHubDiscoveryCard
} from '../src/renderer/js/skill-advisor.js'

function createFakeDomEnv() {
  const createEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      attributes: {},
      style: {},
      children: [],
      disabled: false,
      textContent: '',
      scrollTop: 0,
      scrollHeight: 120,
      _handlers: {},
      setAttribute(k, v) { el.attributes[k] = String(v) },
      getAttribute(k) { return el.attributes[k] ?? null },
      appendChild(ch) { el.children.push(ch); return ch },
      replaceChildren(...nodes) { el.children = [...nodes] },
      addEventListener(evt, fn) {
        el._handlers[evt] = el._handlers[evt] || []
        el._handlers[evt].push(fn)
      },
      async click() {
        for (const fn of el._handlers.click || []) {
          await fn({ target: el })
        }
      }
    }
    return el
  }
  return {
    createEl,
    async withDocument(fn) {
      const prev = globalThis.document
      globalThis.document = { createElement: createEl }
      try {
        return await fn()
      } finally {
        globalThis.document = prev
      }
    }
  }
}

describe('skill-advisor', () => {
  it('mendeteksi permintaan jurnal kuliah / Publish or Perish / Google Scholar bila belum terpasang', () => {
    expect(isAcademicJournalQuery('berikan link jurnal kuliah dari publish and perish atau google scholar tentang AI')).toBe(true)
    const rec = detectSkillRecommendation(
      'tolong carikan jurnal dari google scholar untuk skripsi tentang deep learning',
      [{ name: 'mnemosyne' }, { name: 'pdf' }]
    )
    expect(rec).not.toBeNull()
    expect(rec.id).toBe('academic-journal-finder')
    expect(rec.category).toBe('academic')
    expect(rec.content).toContain('name: academic-journal-finder')
  })

  it('tidak menawari install ulang bila skill sudah ada di sistem', () => {
    const rec = detectSkillRecommendation(
      'tolong carikan jurnal kuliah dari google scholar',
      [{ name: 'mnemosyne' }, { name: 'academic-journal-finder' }]
    )
    expect(rec).toBeNull()

    const hint = getInstalledSkillEnrichment(
      'tolong carikan jurnal kuliah dari google scholar',
      [{ name: 'academic-journal-finder' }]
    )
    expect(hint).toContain('academic-journal-finder')
  })

  it('mendeteksi skill visual presentasi, analisa data, serta membuat skill kustom untuk topik random', () => {
    const pres = detectSkillRecommendation('buatkan slide presentasi sidang skripsi tentang IoT', [])
    expect(pres?.id).toBe('visual-presentation-designer')

    const data = detectSkillRecommendation('tolong analisa statistik regresi data kuesioner ini', [])
    expect(data?.id).toBe('deep-data-analyst')

    const custom = detectSkillRecommendation('tolong installkan skill untuk membuat resep masakan nusantara', [])
    expect(custom).not.toBeNull()
    expect(custom.id).toContain('custom-')
    expect(custom.category).toBe('custom')
    expect(custom.content).toContain('resep masakan nusantara')
  })

  it('renderSkillInstallRecommendationCard menginstall skill 1-klik lalu langsung menjalankan permintaan awal', async () => {
    const env = createFakeDomEnv()
    const installSkill = vi.fn().mockResolvedValue({ ok: true, path: '/tmp/skills/academic/academic-journal-finder' })
    const onInstallAndRun = vi.fn().mockResolvedValue(undefined)
    const onSkipAndRun = vi.fn()
    const onOpenSettings = vi.fn()

    const skill = detectSkillRecommendation('carikan jurnal google scholar tentang blockchain', [])
    const chatLog = env.createEl('div')

    const card = await env.withDocument(async () => {
      const rendered = renderSkillInstallRecommendationCard({
        chatLog,
        skill,
        originalPrompt: 'carikan jurnal google scholar tentang blockchain',
        installSkill,
        onInstallAndRun,
        onOpenSettings,
        onSkipAndRun
      })
      expect(rendered).not.toBeNull()
      expect(chatLog.children).toHaveLength(1)

      const footer = rendered.children.find((c) => c.className === 'assessment-footer')
      const actionRow = footer.children[0]
      const installBtn = actionRow.children[0]
      await installBtn.click()
      return rendered
    })

    expect(installSkill).toHaveBeenCalledTimes(1)
    expect(installSkill).toHaveBeenCalledWith(expect.objectContaining({
      name: 'academic-journal-finder',
      category: 'academic'
    }))
    expect(onInstallAndRun).toHaveBeenCalledTimes(1)
    expect(onSkipAndRun).not.toHaveBeenCalled()
    expect(card.children[0].children[0].textContent).toBe('SKILL TERPASANG')
  })

  it('extractSkillOfferTag, stripSkillOfferTag, & detectDirectSkillSearchRequest bekerja akurat termasuk streaming parsial', () => {
    const raw = 'Saat ini saya belum punya tool konversi video.\nMaukah Anda saya carikan skill?\n[skill_offer: ffmpeg video converter]'
    expect(extractSkillOfferTag(raw)).toBe('ffmpeg video converter')
    expect(stripSkillOfferTag(raw)).toBe('Saat ini saya belum punya tool konversi video.\nMaukah Anda saya carikan skill?')
    expect(stripSkillOfferTag('Teks streaming [skill_offer: ffmpeg')).toBe('Teks streaming')

    expect(detectDirectSkillSearchRequest('tolong carikan skill untuk membuat diagram arsitektur')).toBe('membuat diagram arsitektur')
    expect(detectDirectSkillSearchRequest('cari skill powerpoint presentation')).toBe('powerpoint presentation')
    expect(detectDirectSkillSearchRequest('halo apa kabar hari ini')).toBe('')
  })

  it('renderSkillsHubDiscoveryCard mencari hub, memasang setelah konfirmasi, lalu memicu uji ulang', async () => {
    const env = createFakeDomEnv()
    const searchHub = vi.fn().mockResolvedValue({
      ok: true,
      items: [{ name: 'video-trim', identifier: 'org/repo/video-trim', source: 'skills.sh', trustLevel: 'trusted', description: 'Trim video' }]
    })
    const inspectHub = vi.fn().mockResolvedValue({ ok: true, details: 'Inspect OK' })
    const installHub = vi.fn().mockResolvedValue({ ok: true, name: 'video-trim', audit: { passed: true } })
    const onInstalledAndRetry = vi.fn().mockResolvedValue(undefined)

    const chatLog = env.createEl('div')
    await env.withDocument(async () => {
      const card = renderSkillsHubDiscoveryCard({
        chatLog,
        query: 'video converter',
        originalPrompt: 'potong video ini jadi 10 detik',
        autoSearch: false,
        searchHub,
        inspectHub,
        installHub,
        onInstalledAndRetry
      })
      const footer = card.children.find((c) => c.className === 'assessment-footer')
      const searchBtn = footer.children[0].children[0]
      await searchBtn.click()
      expect(searchHub).toHaveBeenCalledWith('video converter')

      const listWrap = card.children[2]
      expect(listWrap.children).toHaveLength(1)
      const rowBtns = listWrap.children[0].children[2]
      const installBtn = rowBtns.children[1]
      await installBtn.click()
    })

    expect(installHub).toHaveBeenCalledWith('org/repo/video-trim')
    expect(onInstalledAndRetry).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'video-trim' }),
      'potong video ini jadi 10 detik'
    )
  })
})
