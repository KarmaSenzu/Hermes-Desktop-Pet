import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  resolveBundledRuntimeDir,
  resolveHermesInvocation,
  resolveAgentBrowserStatus
} from '../src/main/path-resolver.js'
import {
  EXCLUDED_HERMES_ENTRIES,
  shouldIncludeHermesEntry,
  getPythonStandaloneSpec,
  buildRuntimeManifest
} from '../scripts/build-runtime-bundle.mjs'

const tempDirs = []
async function makeTempDir(prefix = 'hermes-rt-test-') {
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

describe('Fase 3: Standalone Python Runtime & On-Demand Agent Browser', () => {
  it('resolveBundledRuntimeDir & resolveHermesInvocation mendeteksi runtime standalone relocatable', async () => {
    const resDir = await makeTempDir()
    const rtDir = join(resDir, 'runtime')
    const pyBin = process.platform === 'win32'
      ? join(rtDir, 'python', 'python.exe')
      : join(rtDir, 'python', 'bin', 'python3')
    await mkdir(join(rtDir, 'python', ...(process.platform === 'win32' ? [] : ['bin'])), { recursive: true })
    await mkdir(join(rtDir, 'hermes-agent', 'hermes_cli'), { recursive: true })
    await mkdir(join(rtDir, 'models', 'kokoro'), { recursive: true })
    await writeFile(pyBin, 'stub-python', 'utf8')
    await writeFile(join(rtDir, 'hermes-agent', 'hermes_cli', 'main.py'), 'print("ok")\n', 'utf8')
    await writeFile(join(rtDir, 'models', 'kokoro', 'kokoro-v1.0.onnx'), 'stub-onnx', 'utf8')
    await writeFile(
      join(rtDir, 'runtime-manifest.json'),
      JSON.stringify(buildRuntimeManifest({ kokoroIncluded: true })),
      'utf8'
    )

    const detected = resolveBundledRuntimeDir({
      resourcesPath: resDir,
      homeDir: resDir,
      env: {}
    })
    expect(detected.found).toBe(true)
    expect(detected.pythonExe).toBe(pyBin)
    expect(detected.hermesAgentDir).toBe(join(rtDir, 'hermes-agent'))
    expect(detected.kokoroModelDir).toBe(join(rtDir, 'models', 'kokoro'))

    const inv = resolveHermesInvocation({
      persisted: {},
      resourcesPath: resDir,
      homeDir: resDir,
      env: {},
      fastWhereFn: () => []
    })
    expect(inv.ok).toBe(true)
    expect(inv.mode).toBe('python-module')
    expect(inv.bundled).toBe(true)
    expect(inv.cmd).toBe(pyBin)
    expect(inv.prefixArgs).toEqual(['-m', 'hermes_cli.main'])
    expect(inv.env.PYTHONPATH).toBe(join(rtDir, 'hermes-agent'))
  })

  it('resolveAgentBrowserStatus mendeteksi ada/tidaknya agent-browser lokal di hermes-agent', async () => {
    const dir = await makeTempDir()
    const agentDir = join(dir, 'hermes-agent')
    await mkdir(join(agentDir, 'hermes_cli'), { recursive: true })
    await writeFile(join(agentDir, 'hermes_cli', 'main.py'), '', 'utf8')
    await writeFile(join(agentDir, 'package.json'), '{}', 'utf8')

    const missing = resolveAgentBrowserStatus({
      hermesAgentDirOverride: agentDir,
      persisted: {},
      resourcesPath: dir,
      homeDir: dir,
      env: {},
      fastWhereFn: () => []
    })
    expect(missing.ok).toBe(false)
    expect(missing.hermesAgentDir).toBe(agentDir)

    await mkdir(join(agentDir, 'node_modules', 'agent-browser'), { recursive: true })
    await writeFile(join(agentDir, 'node_modules', 'agent-browser', 'package.json'), '{"name":"agent-browser"}', 'utf8')

    const present = resolveAgentBrowserStatus({
      hermesAgentDirOverride: agentDir,
      persisted: {},
      resourcesPath: dir,
      homeDir: dir,
      env: {},
      fastWhereFn: () => []
    })
    expect(present.ok).toBe(true)
    expect(present.source).toContain('--workspaces=false')
  })

  it('build-runtime-bundle helpers mengecualikan node_modules raksasa & menyusun manifest lintas-OS', () => {
    expect(EXCLUDED_HERMES_ENTRIES.has('node_modules')).toBe(true)
    expect(shouldIncludeHermesEntry('node_modules')).toBe(false)
    expect(shouldIncludeHermesEntry('apps')).toBe(false)
    expect(shouldIncludeHermesEntry('ui-tui')).toBe(false)
    expect(shouldIncludeHermesEntry('web')).toBe(false)
    expect(shouldIncludeHermesEntry('tests')).toBe(false)
    expect(shouldIncludeHermesEntry('foo.pyc')).toBe(false)

    expect(shouldIncludeHermesEntry('hermes_cli')).toBe(true)
    expect(shouldIncludeHermesEntry('agent')).toBe(true)
    expect(shouldIncludeHermesEntry('tools')).toBe(true)
    expect(shouldIncludeHermesEntry('run_agent.py')).toBe(true)

    const winSpec = getPythonStandaloneSpec('win32', 'x64')
    expect(winSpec.targetTriple).toBe('x86_64-pc-windows-msvc')
    expect(winSpec.pythonRelPath).toBe('python/python.exe')
    expect(winSpec.url).toContain('astral-sh/python-build-standalone')

    const macSpec = getPythonStandaloneSpec('darwin', 'arm64')
    expect(macSpec.targetTriple).toBe('aarch64-apple-darwin')
    expect(macSpec.pythonRelPath).toBe('python/bin/python3')

    const manifest = buildRuntimeManifest({ platform: 'win32', arch: 'x64', kokoroIncluded: false })
    expect(manifest.hermesEntryModule).toBe('hermes_cli.main')
    expect(manifest.excludedNodeWorkspaces).toBe(true)
  })

  it('build-runtime-bundle.mjs tidak memiliki shebang agar aman di Vitest Windows CRLF', async () => {
    const src = await readFile(resolve(__dirname, '../scripts/build-runtime-bundle.mjs'), 'utf8')
    expect(src.startsWith('#!')).toBe(false)
  })
})
