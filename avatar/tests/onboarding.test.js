import { describe, it, expect } from 'vitest'
import { ONBOARDING_VERSION, getOnboardingSteps } from '../src/renderer/js/settings-onboarding.js'

describe('settings-onboarding (FTUE 5 langkah)', () => {
  it('menyediakan 5 langkah terstruktur untuk bahasa Indonesia & Inggris', () => {
    expect(ONBOARDING_VERSION).toBe(1)

    const idSteps = getOnboardingSteps('id')
    const enSteps = getOnboardingSteps('en')
    expect(idSteps).toHaveLength(5)
    expect(enSteps).toHaveLength(5)

    expect(idSteps.map((s) => s.id)).toEqual([
      'welcome',
      'features',
      'character-voice',
      'llm-brain',
      'ready'
    ])
    expect(enSteps.map((s) => s.id)).toEqual(idSteps.map((s) => s.id))
    expect(idSteps[0].title).not.toBe(enSteps[0].title)
  })

  it('langkah 2 memuat 6 kartu kegunaan sistem beserta contoh perintah nyata', () => {
    for (const locale of ['id', 'en']) {
      const featStep = getOnboardingSteps(locale)[1]
      expect(featStep.features).toHaveLength(6)
      for (const f of featStep.features) {
        expect(f.title.length).toBeGreaterThan(3)
        expect(f.desc.length).toBeGreaterThan(10)
        expect(f.exampleText.length).toBeGreaterThan(10)
      }
    }
  })

  it('langkah 5 memuat panduan interaksi harian lengkap', () => {
    const readyId = getOnboardingSteps('id')[4]
    const readyEn = getOnboardingSteps('en')[4]
    expect(readyId.cheats.length).toBeGreaterThanOrEqual(4)
    expect(readyEn.cheats.length).toBeGreaterThanOrEqual(4)
    expect(readyId.finishStartBtn).toContain('Mulai')
    expect(readyEn.finishStartBtn).toContain('Start')
  })
})
