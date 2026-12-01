/**
 * skills-hub-service.js — Pencarian, inspeksi, audit, & instalasi skill dari Hermes Skills Hub
 * Menggunakan CLI Python native `hermes skills` (skills.sh, ClawHub, GitHub) tanpa perlu Node.js/`npx`.
 */

import { execFile } from 'node:child_process'
import { resolveHermesInvocation } from './path-resolver.js'
import { resolveHermesCmd } from './service-manager.js'

const VALID_SKILL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/@:-]{1,160}$/
const VALID_HTTPS_URL_RE = /^https:\/\/[^\s"'`<>]{5,300}$/i
const VALID_SHORT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/

function defaultExecHermesCli(args, { timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const inv = resolveHermesInvocation()
    const bin = inv?.cmd || resolveHermesCmd()
    if (!bin) {
      return reject(new Error('Hermes CLI belum terpasang atau tidak ditemukan'))
    }
    const cleanArgs = [...(inv?.prefixArgs || []), ...(Array.isArray(args) ? args : [])].map((a) => String(a))
    const needShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)
    const cmd = needShell ? `"${bin}"` : bin
    const finalArgs = needShell
      ? cleanArgs.map((a) => (/\s/.test(a) && !/^".*"$/.test(a) ? `"${a}"` : a))
      : cleanArgs
    execFile(
      cmd,
      finalArgs,
      { timeout, windowsHide: true, shell: needShell, env: { ...process.env, ...(inv?.env || {}) } },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || stdout || err.message || 'Perintah Hermes skills gagal').trim()
          reject(new Error(msg))
        } else {
          resolve(String(stdout || '').trim())
        }
      }
    )
  })
}

/**
 * Sanitasi query pencarian agar aman dari shell injection / karakter kontrol.
 */
export function sanitizeHubQuery(raw) {
  return String(raw || '')
    .replace(/[\x00-\x1f"'`&|;<>^%!$()[\]{}\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
}

/**
 * Validasi identifier skill hub (mis. `openai/skills/skill-creator`) atau URL HTTPS ke SKILL.md.
 */
export function isValidSkillIdentifier(identifier) {
  const id = String(identifier || '').trim()
  if (!id || id.startsWith('-') || id.includes('..')) return false
  if (/[\x00-\x1f\s"'`&|;<>^%!$]/.test(id)) return false
  if (id.includes('://')) return VALID_HTTPS_URL_RE.test(id)
  if (VALID_HTTPS_URL_RE.test(id)) return true
  if (!VALID_SKILL_ID_RE.test(id)) return false
  return id.includes('/') || id.includes('@') || VALID_SHORT_NAME_RE.test(id)
}

/**
 * Ekstrak array JSON dari keluaran `hermes skills search --json` meski diawali teks log.
 */
export function parseSkillsSearchJson(stdout) {
  const raw = String(stdout || '').trim()
  if (!raw) return []
  try {
    const direct = JSON.parse(raw)
    return Array.isArray(direct) ? direct : []
  } catch {
    const start = raw.indexOf('[')
    const end = raw.lastIndexOf(']')
    if (start !== -1 && end > start) {
      try {
        const sliced = JSON.parse(raw.slice(start, end + 1))
        return Array.isArray(sliced) ? sliced : []
      } catch {
        return []
      }
    }
    return []
  }
}

function trustRank(trustLevel) {
  const t = String(trustLevel || '').toLowerCase()
  if (t.includes('official') || t.includes('builtin')) return 0
  if (t.includes('trusted') || t.includes('verified')) return 1
  if (t.includes('community')) return 2
  return 3
}

/**
 * Cari skill di Hermes Skills Hub (`hermes skills search <query> --json`).
 */
export async function searchSkillsHub(query, { limit = 6, execCli = null } = {}) {
  const cleanQuery = sanitizeHubQuery(query)
  if (cleanQuery.length < 2) {
    return { ok: false, query: cleanQuery, items: [], error: 'Kata kunci pencarian terlalu singkat (minimal 2 karakter).' }
  }

  const runner = execCli || defaultExecHermesCli
  try {
    const stdout = await runner(['skills', 'search', cleanQuery, '--json'], { timeout: 30000 })
    const rawList = parseSkillsSearchJson(stdout)
    const maxItems = Math.min(Math.max(Number(limit) || 6, 1), 15)

    const items = rawList
      .filter((it) => it && typeof it === 'object' && (it.identifier || it.name))
      .map((it) => ({
        name: String(it.name || String(it.identifier || '').split('/').pop() || 'skill').trim(),
        identifier: String(it.identifier || it.name || '').trim(),
        source: String(it.source || 'hub').trim(),
        trustLevel: String(it.trust_level || it.trustLevel || 'community').trim(),
        description: String(it.description || '').trim()
      }))
      .sort((a, b) => trustRank(a.trustLevel) - trustRank(b.trustLevel))
      .slice(0, maxItems)

    return { ok: true, query: cleanQuery, items }
  } catch (err) {
    return { ok: false, query: cleanQuery, items: [], error: err?.message || String(err) }
  }
}

/**
 * Tinjau isi & metadata skill sebelum dipasang (`hermes skills inspect <identifier>`).
 */
export async function inspectSkillHub(identifier, { execCli = null } = {}) {
  const cleanId = String(identifier || '').trim()
  if (!isValidSkillIdentifier(cleanId)) {
    return { ok: false, identifier: cleanId, error: 'Identifier skill tidak valid.' }
  }
  const runner = execCli || defaultExecHermesCli
  try {
    const stdout = await runner(['skills', 'inspect', cleanId], { timeout: 25000 })
    return { ok: true, identifier: cleanId, details: stdout }
  } catch (err) {
    return { ok: false, identifier: cleanId, error: err?.message || String(err) }
  }
}

/**
 * Jalankan audit keamanan pada skill terpasang (`hermes skills audit [name]`).
 */
export async function auditInstalledSkills(name = '', { execCli = null } = {}) {
  const cleanName = String(name || '').trim()
  if (cleanName && !VALID_SHORT_NAME_RE.test(cleanName)) {
    return { ok: false, passed: false, output: '', error: 'Nama skill untuk audit tidak valid.' }
  }
  const runner = execCli || defaultExecHermesCli
  try {
    const args = cleanName ? ['skills', 'audit', cleanName] : ['skills', 'audit']
    const stdout = await runner(args, { timeout: 25000 })
    const blocked = /(blocked|danger|critical|malicious|failed)/i.test(stdout)
    return { ok: true, passed: !blocked, output: stdout }
  } catch (err) {
    return { ok: false, passed: false, output: '', error: err?.message || String(err) }
  }
}

/**
 * Pasang skill terpilih dari hub tanpa `--force`, audit hasil instalasi, dan muat ulang Hermes skills.
 */
export async function installSkillFromHub(identifier, { category = '', execCli = null, reloadSkills = null } = {}) {
  const cleanId = String(identifier || '').trim()
  if (!isValidSkillIdentifier(cleanId)) {
    return { ok: false, identifier: cleanId, error: 'Identifier skill tidak valid atau mengandung karakter terlarang.' }
  }

  const safeCategory = String(category || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
  const runner = execCli || defaultExecHermesCli
  const args = ['skills', 'install', cleanId]
  if (safeCategory) {
    args.push('--category', safeCategory)
  }
  args.push('--yes')

  try {
    const output = await runner(args, { timeout: 45000 })
    const tail = cleanId.split('/').filter(Boolean).pop() || cleanId
    const derivedName = tail.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80)

    const audit = derivedName
      ? await auditInstalledSkills(derivedName, { execCli: runner }).catch((e) => ({ ok: false, passed: false, error: e?.message }))
      : { ok: true, passed: true, output: '' }

    if (typeof reloadSkills === 'function') {
      await Promise.resolve(reloadSkills()).catch(() => {})
    }

    return {
      ok: true,
      identifier: cleanId,
      name: derivedName,
      output,
      audit
    }
  } catch (err) {
    return { ok: false, identifier: cleanId, error: err?.message || String(err) }
  }
}
