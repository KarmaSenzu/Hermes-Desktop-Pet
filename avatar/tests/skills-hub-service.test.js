import { describe, it, expect, vi } from 'vitest'
import {
  sanitizeHubQuery,
  isValidSkillIdentifier,
  parseSkillsSearchJson,
  searchSkillsHub,
  inspectSkillHub,
  auditInstalledSkills,
  installSkillFromHub
} from '../src/main/skills-hub-service.js'

describe('skills-hub-service', () => {
  it('sanitizeHubQuery membersihkan karakter kontrol dan shell metacharacter', () => {
    expect(sanitizeHubQuery('powerpoint & rm -rf; echo "hi"')).toBe('powerpoint rm -rf echo hi')
    expect(sanitizeHubQuery('  academic   paper  ')).toBe('academic paper')
  })

  it('isValidSkillIdentifier memvalidasi format hub & HTTPS URL serta menolak traversal/flag', () => {
    expect(isValidSkillIdentifier('openai/skills/skill-creator')).toBe(true)
    expect(isValidSkillIdentifier('vercel-labs/skills@find-skills')).toBe(true)
    expect(isValidSkillIdentifier('https://skills.sh/example/SKILL.md')).toBe(true)

    expect(isValidSkillIdentifier('--force')).toBe(false)
    expect(isValidSkillIdentifier('../secret/SKILL.md')).toBe(false)
    expect(isValidSkillIdentifier('bad;rm -rf /')).toBe(false)
    expect(isValidSkillIdentifier('http://insecure.example/SKILL.md')).toBe(false)
  })

  it('parseSkillsSearchJson mengekstrak JSON array meski diawali teks log', () => {
    const noisy = 'Info: searching hub...\n[{"name":"pptx","identifier":"a/b/pptx","source":"skills.sh","trust_level":"trusted","description":"Slides"}]'
    const parsed = parseSkillsSearchJson(noisy)
    expect(parsed).toHaveLength(1)
    expect(parsed[0].name).toBe('pptx')
  })

  it('searchSkillsHub memprioritaskan official/trusted lalu community', async () => {
    const execCli = vi.fn(async () => JSON.stringify([
      { name: 'comm-deck', identifier: 'u/r/comm-deck', source: 'clawhub', trust_level: 'community', description: 'Community' },
      { name: 'off-deck', identifier: 'openai/skills/off-deck', source: 'github', trust_level: 'official', description: 'Official' }
    ]))

    const res = await searchSkillsHub('presentation slides', { limit: 5, execCli })
    expect(execCli).toHaveBeenCalledWith(['skills', 'search', 'presentation slides', '--json'], expect.any(Object))
    expect(res.ok).toBe(true)
    expect(res.items[0].name).toBe('off-deck')
    expect(res.items[0].trustLevel).toBe('official')
  })

  it('inspectSkillHub dan auditInstalledSkills memvalidasi input dan memanggil CLI', async () => {
    const execCli = vi.fn(async (args) => {
      if (args[1] === 'inspect') return 'Name: pptx\nPermissions: read'
      if (args[1] === 'audit') return 'All checks passed cleanly.'
      return ''
    })

    const bad = await inspectSkillHub('../evil')
    expect(bad.ok).toBe(false)

    const okIns = await inspectSkillHub('openai/skills/pptx', { execCli })
    expect(okIns.ok).toBe(true)
    expect(okIns.details).toContain('Name: pptx')

    const auditRes = await auditInstalledSkills('pptx', { execCli })
    expect(auditRes.ok).toBe(true)
    expect(auditRes.passed).toBe(true)
  })

  it('installSkillFromHub memasang dengan --yes tanpa --force lalu audit & reload', async () => {
    const calls = []
    const execCli = vi.fn(async (args) => {
      calls.push(args)
      if (args[1] === 'install') return 'Installed successfully'
      if (args[1] === 'audit') return '0 issues found'
      return ''
    })
    const reloadSkills = vi.fn(async () => {})

    const res = await installSkillFromHub('vercel-labs/skills/find-skills', {
      category: 'productivity',
      execCli,
      reloadSkills
    })

    expect(res.ok).toBe(true)
    expect(res.name).toBe('find-skills')
    expect(calls[0]).toEqual(['skills', 'install', 'vercel-labs/skills/find-skills', '--category', 'productivity', '--yes'])
    expect(calls[0]).not.toContain('--force')
    expect(calls[1]).toEqual(['skills', 'audit', 'find-skills'])
    expect(reloadSkills).toHaveBeenCalledTimes(1)
  })
})
