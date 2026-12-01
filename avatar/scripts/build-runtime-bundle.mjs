#!/usr/bin/env node
/**
 * build-runtime-bundle.mjs — Pembuat Bundel Runtime Python Standalone Relocatable
 * untuk Hermes Desktop Pet (Poin 1: bebas Node.js & membuang ~1,05 GB workspace sampah).
 *
 * Contoh penggunaan:
 *   node scripts/build-runtime-bundle.mjs --dry-run
 *   node scripts/build-runtime-bundle.mjs --out dist/runtime-bundle --zip
 */

import { existsSync, mkdirSync, rmSync, cpSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const avatarDir = join(__dirname, '..')

const PBS_RELEASE_TAG = '20250212'
const PYTHON_VERSION = '3.11.11'

export const EXCLUDED_HERMES_ENTRIES = new Set([
  'node_modules',
  'apps',
  'ui-tui',
  'web',
  'website',
  'infographic',
  'tests',
  'docs',
  '.git',
  '.github',
  '.plans',
  'venv',
  '.venv',
  '__pycache__',
  'docker',
  'nix',
  'packaging'
])

/**
 * Menentukan apakah entri direktori/file `hermes-agent` perlu disertakan ke bundel runtime inti.
 */
export function shouldIncludeHermesEntry(entryName) {
  const name = String(entryName || '').trim()
  if (!name) return false
  if (EXCLUDED_HERMES_ENTRIES.has(name)) return false
  if (name === '.DS_Store' || name.endsWith('.pyc') || name.endsWith('.pyo')) return false
  return true
}

/**
 * Mengembalikan spesifikasi unduhan Astral `python-build-standalone` relocatable per OS & arsitektur.
 */
export function getPythonStandaloneSpec(platform = process.platform, arch = process.arch) {
  const plat = String(platform || '').toLowerCase()
  const cpu = String(arch || '').toLowerCase()
  let targetTriple = 'x86_64-pc-windows-msvc'
  let pythonRelPath = 'python/python.exe'
  let sitePackagesRelPath = 'python/Lib/site-packages'

  if (plat === 'darwin') {
    targetTriple = cpu === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
    pythonRelPath = 'python/bin/python3'
    sitePackagesRelPath = 'python/lib/python3.11/site-packages'
  } else if (plat === 'linux') {
    targetTriple = cpu === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu'
    pythonRelPath = 'python/bin/python3'
    sitePackagesRelPath = 'python/lib/python3.11/site-packages'
  } else {
    targetTriple = cpu === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
    pythonRelPath = 'python/python.exe'
    sitePackagesRelPath = 'python/Lib/site-packages'
  }

  const assetName = `cpython-${PYTHON_VERSION}+${PBS_RELEASE_TAG}-${targetTriple}-install_only_stripped.tar.gz`
  const url = `https://github.com/astral-sh/python-build-standalone/releases/download/${PBS_RELEASE_TAG}/${assetName}`

  return {
    tag: PBS_RELEASE_TAG,
    pythonVersion: PYTHON_VERSION,
    targetTriple,
    assetName,
    url,
    pythonRelPath,
    sitePackagesRelPath
  }
}

/**
 * Membangun objek metadata `runtime-manifest.json`.
 */
export function buildRuntimeManifest({
  platform = process.platform,
  arch = process.arch,
  pythonRelPath = 'python/python.exe',
  kokoroIncluded = false,
  hermesVersion = 'latest'
} = {}) {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    platform,
    arch,
    pythonVersion: PYTHON_VERSION,
    pythonRelPath,
    hermesAgentRelPath: 'hermes-agent',
    hermesEntryModule: 'hermes_cli.main',
    hermesVersion,
    kokoroIncluded: Boolean(kokoroIncluded),
    excludedNodeWorkspaces: true
  }
}

function parseCliArgs(argv) {
  const opts = {
    outDir: join(avatarDir, 'dist', 'runtime-bundle'),
    fromLocalHermes: '',
    includeKokoroModels: false,
    zip: false,
    dryRun: false
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') opts.dryRun = true
    else if (a === '--zip') opts.zip = true
    else if (a === '--include-kokoro-models') opts.includeKokoroModels = true
    else if (a === '--out' && argv[i + 1]) opts.outDir = resolve(argv[++i])
    else if (a === '--from-local-hermes' && argv[i + 1]) opts.fromLocalHermes = resolve(argv[++i])
  }
  return opts
}

async function downloadBinaryFile(url, destPath) {
  const resp = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(300000),
    headers: { 'User-Agent': 'Hermes-Runtime-Packager/1.0' }
  })
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} saat mengunduh ${url}`)
  }
  const buf = Buffer.from(await resp.arrayBuffer())
  if (buf.length === 0) {
    throw new Error(`Berkas kosong saat mengunduh ${url}`)
  }
  writeFileSync(destPath, buf)
}

function createArchiveZip(sourceDir, zipPath) {
  if (process.platform === 'win32') {
    const safeSrc = sourceDir.replace(/'/g, "''")
    const safeDst = zipPath.replace(/'/g, "''")
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$srcRoot = (Resolve-Path -LiteralPath '${safeSrc}').Path.TrimEnd('\\')`,
      `$dstZip = '${safeDst}'`,
      `$fsOut = [System.IO.File]::Open($dstZip, [System.IO.FileMode]::Create)`,
      `$zip = New-Object System.IO.Compression.ZipArchive($fsOut, [System.IO.Compression.ZipArchiveMode]::Create, $false)`,
      'try {',
      '  foreach ($file in (Get-ChildItem -LiteralPath $srcRoot -Recurse -File)) {',
      '    $rel = $file.FullName.Substring($srcRoot.Length + 1).Replace("\\", "/")',
      '    $entry = $zip.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)',
      '    $es = $entry.Open()',
      '    $fsIn = [System.IO.File]::Open($file.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)',
      '    try { $fsIn.CopyTo($es) } finally { $fsIn.Dispose(); $es.Dispose() }',
      '  }',
      '} finally { $zip.Dispose(); $fsOut.Dispose() }'
    ].join('; ')
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    execFileSync('powershell', ['-NoProfile', '-EncodedCommand', encoded], { stdio: 'inherit' })
  } else {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: sourceDir, stdio: 'inherit' })
  }
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2))
  const spec = getPythonStandaloneSpec(process.platform, process.arch)
  const manifest = buildRuntimeManifest({
    platform: process.platform,
    arch: process.arch,
    pythonRelPath: spec.pythonRelPath,
    kokoroIncluded: opts.includeKokoroModels
  })

  if (opts.dryRun) {
    console.log('=== Hermes Standalone Python Runtime Builder (DRY RUN) ===')
    console.log(`Target OS/Arch    : ${process.platform} (${process.arch})`)
    console.log(`Python Standalone : ${spec.url}`)
    console.log(`Python Rel Path   : ${spec.pythonRelPath}`)
    console.log(`Output Directory  : ${opts.outDir}`)
    console.log(`Hermes Entry      : python -m ${manifest.hermesEntryModule}`)
    console.log(`Excluded Entries  : ${Array.from(EXCLUDED_HERMES_ENTRIES).join(', ')} (~1.05 GB hemat)`)
    console.log(`Kokoro Models     : ${opts.includeKokoroModels ? 'disertakan' : 'unduh on-demand/terpisah'}`)
    console.log('Manifest Preview  :', JSON.stringify(manifest, null, 2))
    return
  }

  rmSync(opts.outDir, { recursive: true, force: true })
  mkdirSync(opts.outDir, { recursive: true })

  // 1. Unduh & ekstrak Python Standalone relocatable
  const archiveTmp = join(opts.outDir, spec.assetName)
  console.log(`[RuntimeBuilder] Mengunduh ${spec.assetName}...`)
  await downloadBinaryFile(spec.url, archiveTmp)
  execFileSync('tar', ['-xzf', archiveTmp, '-C', opts.outDir], { stdio: 'inherit' })
  rmSync(archiveTmp, { force: true })

  const pythonExe = join(opts.outDir, spec.pythonRelPath)
  if (!existsSync(pythonExe)) {
    throw new Error(`Python standalone tidak ditemukan setelah ekstraksi: ${pythonExe}`)
  }

  // 2. Siapkan source inti `hermes-agent` (tanpa node_modules & workspace UI ~1,05 GB)
  const hermesDest = join(opts.outDir, 'hermes-agent')
  let hermesSrc = opts.fromLocalHermes
  let cleanupClone = false
  if (!hermesSrc) {
    hermesSrc = join(opts.outDir, '_hermes-clone-tmp')
    cleanupClone = true
    console.log('[RuntimeBuilder] Meng-clone shallow NousResearch/hermes-agent (tanpa npm install)...')
    execFileSync(
      'git',
      ['clone', '--depth', '1', 'https://github.com/NousResearch/hermes-agent.git', hermesSrc],
      { stdio: 'inherit' }
    )
  }

  console.log('[RuntimeBuilder] Menyalin inti Python hermes-agent (memfilter node_modules & workspace UI)...')
  cpSync(hermesSrc, hermesDest, {
    recursive: true,
    filter: (srcPath) => {
      const base = srcPath === hermesSrc ? '' : srcPath.split(/[/\\]/).pop()
      return !base || shouldIncludeHermesEntry(base)
    }
  })
  if (cleanupClone) {
    rmSync(hermesSrc, { recursive: true, force: true })
  }

  // 3. Pasang paket Python inti + Kokoro + Mnemosyne ke standalone Python
  console.log('[RuntimeBuilder] Memasang dependensi Python ke runtime standalone...')
  execFileSync(
    pythonExe,
    [
      '-m',
      'pip',
      'install',
      '--prefer-binary',
      '--no-compile',
      '--disable-pip-version-check',
      '-e',
      hermesDest,
      'kokoro-onnx',
      'soundfile',
      'mnemosyne-hermes'
    ],
    { stdio: 'inherit' }
  )

  // 4. Opsional bundel model ONNX Kokoro
  if (opts.includeKokoroModels) {
    const modelsDir = join(opts.outDir, 'models', 'kokoro')
    mkdirSync(modelsDir, { recursive: true })
    await downloadBinaryFile(
      'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx',
      join(modelsDir, 'kokoro-v1.0.onnx')
    )
    await downloadBinaryFile(
      'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin',
      join(modelsDir, 'voices-v1.0.bin')
    )
  }

  // 5. Tulis runtime-manifest.json
  const pkg = JSON.parse(readFileSync(join(avatarDir, 'package.json'), 'utf8'))
  const finalManifest = buildRuntimeManifest({
    platform: process.platform,
    arch: process.arch,
    pythonRelPath: spec.pythonRelPath,
    kokoroIncluded: opts.includeKokoroModels,
    hermesVersion: `avatar-${pkg.version}`
  })
  writeFileSync(join(opts.outDir, 'runtime-manifest.json'), JSON.stringify(finalManifest, null, 2), 'utf8')
  console.log(`[RuntimeBuilder] Bundle runtime siap di: ${opts.outDir}`)

  if (opts.zip) {
    const zipName = `RUNTIME-Hermes-Standalone-${process.platform}-${process.arch}.zip`
    const zipPath = join(dirname(opts.outDir), zipName)
    rmSync(zipPath, { force: true })
    createArchiveZip(opts.outDir, zipPath)
    const sizeMb = (statSync(zipPath).size / (1024 * 1024)).toFixed(2)
    console.log(`[RuntimeBuilder] Arsip siap: ${zipPath} (${sizeMb} MB)`)
  }
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === __filename
if (isDirectRun) {
  runCli().catch((err) => {
    console.error('[RuntimeBuilder] Gagal:', err?.message || err)
    process.exit(1)
  })
}
