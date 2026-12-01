import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  resolveNpmCmd,
  computeStageProgress,
  installPython,
  installHermes,
  installRouter,
  installKokoro,
  installAgentBrowser,
  pruneUnusedHermesWorkspaces,
  installPackageOneClick,
  getInstallQueueState,
  isPackageInstallRunning,
  resetInstallQueueState
} from '../src/main/package-installer.js'

function createBaseMockDeps(overrides = {}) {
  return {
    platform: 'win32',
    arch: 'x64',
    stateFile: 'C:/Temp/test-install-state.json',
    existsSync: vi.fn(() => false),
    mkdirSync: vi.fn(),
    readFileSync: vi.fn(() => '{}'),
    writeFileSync: vi.fn(),
    tmpdir: () => 'C:/Temp',
    homedir: () => 'C:/Users/TestUser',
    resolvePythonBinary: vi.fn(async () => ({ cmd: 'py', version: 'Python 3.12.8', ok: true })),
    resolveHermesBinary: vi.fn(() => ({ cmd: 'C:/Users/TestUser/AppData/Local/hermes/bin/hermes.exe' })),
    resolveBundledRuntimeDir: vi.fn(() => ({ found: false })),
    resolveAgentBrowserStatus: vi.fn(() => ({ ok: false, hermesAgentDir: 'C:/Users/TestUser/AppData/Local/hermes/hermes-agent' })),
    resolveRouterBinary: vi.fn(() => ({ cmd: 'C:/Users/TestUser/AppData/Roaming/npm/9router.cmd', ok: true })),
    // Deterministik: anggap model Kokoro sudah tersedia di disk (agar test tidak bergantung
    // pada isi ~/.hermes-avatar mesin CI). Override per-test bila ingin mensimulasikan cache kosong.
    resolveKokoroModelDir: vi.fn(() => ({ path: 'C:/Users/TestUser/.hermes-avatar/packages/kokoro', ready: true })),
    fastWhere: vi.fn(() => []),
    savePersistedPath: vi.fn(),
    fixSystemPath: vi.fn(),
    invalidatePathCache: vi.fn(),
    startHermes: vi.fn(async () => ({ ok: true })),
    startRouter: vi.fn(async () => ({ ok: true })),
    startKokoro: vi.fn(async () => ({ ok: true })),
    downloadFile: vi.fn(async (_urls, dest) => dest),
    runCommand: vi.fn(async () => ({ code: 0, stdout: 'OK', stderr: '' })),
    rmFile: vi.fn(async () => {}),
    ...overrides
  }
}

describe('package-installer', () => {
  beforeEach(() => {
    resetInstallQueueState()
  })

  describe('resolveNpmCmd', () => {
    it('menggunakan fastWhere jika npm ditemukan di PATH', () => {
      const deps = createBaseMockDeps({
        fastWhere: vi.fn(() => ['C:\\Program Files\\nodejs\\npm.cmd'])
      })
      expect(resolveNpmCmd(deps)).toBe('C:\\Program Files\\nodejs\\npm.cmd')
    })

    it('fallback ke lokasi standar jika fastWhere kosong', () => {
      const deps = createBaseMockDeps({
        existsSync: vi.fn((p) => p === 'C:\\Program Files\\nodejs\\npm.cmd')
      })
      expect(resolveNpmCmd(deps)).toBe('C:\\Program Files\\nodejs\\npm.cmd')
    })

    it('mengembalikan null jika npm belum terpasang sama sekali', () => {
      const deps = createBaseMockDeps()
      expect(resolveNpmCmd(deps)).toBeNull()
    })
  })

  describe('computeStageProgress (anti-stuck 60%)', () => {
    it('menaikkan persentase secara bertahap dan monoton mengikuti tahapan nyata Hermes', () => {
      const p1 = computeStageProgress('hermes', '-> Installing managed uv...', 15)
      const p2 = computeStageProgress('hermes', 'Cloning https://github.com/NousResearch/hermes-agent.git...', p1.percent)
      const p3 = computeStageProgress('hermes', 'bootstrap Python ready; PM prepares environment', p2.percent)
      const p4 = computeStageProgress('hermes', 'Installing dependencies (hash-verified via uv.lock)', p3.percent)
      const p5 = computeStageProgress('hermes', 'Publishing the hermes command', p4.percent)
      const p6 = computeStageProgress('hermes', '[OK] Hermes Agent install complete (pinned ae2a81ccc)', p5.percent)

      expect(p1.percent).toBeGreaterThanOrEqual(18)
      expect(p2.percent).toBeGreaterThan(p1.percent)
      expect(p3.percent).toBeGreaterThan(p2.percent)
      expect(p4.percent).toBeGreaterThan(p3.percent)
      expect(p5.percent).toBeGreaterThan(p4.percent)
      expect(p6.percent).toBeGreaterThanOrEqual(90)
      expect(p6.percent).toBeLessThanOrEqual(95)
    })
  })

  describe('installPython', () => {
    it('mengembalikan already: true tanpa mengunduh ulang jika Python sudah terpasang', async () => {
      const deps = createBaseMockDeps()
      const events = []
      const res = await installPython({ deps, onProgress: (e) => events.push(e) })

      expect(res.ok).toBe(true)
      expect(res.already).toBe(true)
      expect(deps.runCommand).not.toHaveBeenCalled()
      expect(events[events.length - 1].percent).toBe(100)
    })

    it('menggunakan fallback installer python.org secara senyap jika winget gagal menemukan python', async () => {
      let installed = false
      const deps = createBaseMockDeps({
        resolvePythonBinary: vi.fn(async () => (
          installed
            ? { cmd: 'C:\\Python312\\python.exe', version: 'Python 3.12.8', ok: true }
            : { cmd: 'py', version: 'Belum terpasang', ok: false }
        )),
        runCommand: vi.fn(async (cmd) => {
          if (cmd === 'winget') return { code: 1, stdout: '', stderr: 'winget unavailable' }
          if (String(cmd).includes('hermes-python-3.12.8-x64.exe')) {
            installed = true
            return { code: 0, stdout: '', stderr: '' }
          }
          return { code: 0, stdout: '', stderr: '' }
        })
      })

      const res = await installPython({ deps })
      expect(res.ok).toBe(true)
      expect(res.already).toBe(false)
      expect(deps.downloadFile).toHaveBeenCalledWith(
        'https://www.python.org/ftp/python/3.12.8/python-3.12.8-amd64.exe',
        expect.stringContaining('hermes-python-3.12.8-x64.exe'),
        expect.any(Number)
      )
      expect(deps.runCommand).toHaveBeenCalledWith(
        expect.stringContaining('hermes-python-3.12.8-x64.exe'),
        ['/quiet', 'InstallAllUsers=0', 'PrependPath=1', 'Include_test=0', 'Include_launcher=1'],
        expect.any(Object)
      )
      expect(deps.rmFile).toHaveBeenCalled()
    })
  })

  describe('installHermes', () => {
    it('menjalankan perintah standar resmi irm https://hermes-agent.nousresearch.com/install.ps1 | iex di Windows dan mendeteksi hermes.exe', async () => {
      let binWritten = false
      const expectedExe = 'C:\\Users\\TestUser\\AppData\\Local\\hermes\\bin\\hermes.exe'
      const events = []

      const deps = createBaseMockDeps({
        // Simulasikan resolveHermesBinary belum melihat PATH baru, namun existsSync menemukan di %LOCALAPPDATA%\hermes\bin
        resolveHermesBinary: vi.fn(() => ({ cmd: null })),
        existsSync: vi.fn((p) => {
          const norm = String(p).replace(/\//g, '\\')
          return binWritten && norm === expectedExe
        }),
        runCommand: vi.fn(async (cmd, args, opts) => {
          if (cmd === 'powershell.exe') {
            expect(args).toContain('-Command')
            expect(args.join(' ')).toContain('irm https://hermes-agent.nousresearch.com/install.ps1 | iex')
            opts?.onOutput?.('Cloning repo...')
            opts?.onOutput?.('Installing dependencies (uv.lock)...')
            opts?.onOutput?.('Publishing the hermes command')
            opts?.onOutput?.('[OK] Hermes Agent install complete (pinned ae2a81ccc00e9b7c). Run: hermes')
            binWritten = true
          }
          return {
            code: 0,
            stdout: '[OK] Hermes Agent install complete (pinned ae2a81ccc00e9b7c). Run: hermes',
            stderr: ''
          }
        })
      })

      const res = await installHermes({ deps, onProgress: (e) => events.push(e) })
      expect(res.ok).toBe(true)
      expect(res.already).toBe(false)
      expect(res.started).toBe(true)
      expect(res.cmd.replace(/\//g, '\\')).toBe(expectedExe)
      expect(deps.fixSystemPath).toHaveBeenCalledWith({ refreshRegistry: true })
      expect(deps.savePersistedPath).toHaveBeenCalledWith('hermes_bin', expect.stringContaining('hermes.exe'))
      expect(deps.startHermes).toHaveBeenCalledTimes(1)
      const pcts = events.map((e) => e.percent)
      expect(Math.max(...pcts)).toBe(100)
      expect(new Set(pcts).size).toBeGreaterThan(3)
    })

    it('menjalankan perintah standar resmi curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash di macOS/Linux', async () => {
      let binWritten = false
      const expectedBin = 'C:/Users/TestUser/.local/bin/hermes'
      const deps = createBaseMockDeps({
        platform: 'darwin',
        resolveHermesBinary: vi.fn(() => ({ cmd: null })),
        existsSync: vi.fn((p) => binWritten && String(p).replace(/\\/g, '/') === expectedBin),
        runCommand: vi.fn(async (cmd, args) => {
          if (cmd === 'bash') {
            expect(args[0]).toBe('-c')
            expect(args[1]).toBe('curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash')
            binWritten = true
          }
          return { code: 0, stdout: 'OK', stderr: '' }
        })
      })

      const res = await installHermes({ deps })
      expect(res.ok).toBe(true)
      expect(res.started).toBe(true)
      expect(deps.startHermes).toHaveBeenCalledTimes(1)
    })
  })

  describe('installRouter', () => {
    it('memasang Node.js LTS via winget jika npm hilang lalu memasang 9router dengan npm install -g 9router cepat (tanpa --prefer-online) dan menyalakannya', async () => {
      let hasNpm = false
      let hasRouter = false
      const deps = createBaseMockDeps({
        fastWhere: vi.fn((bin) => (bin === 'npm' && hasNpm ? ['C:\\Program Files\\nodejs\\npm.cmd'] : [])),
        resolveRouterBinary: vi.fn(() => (
          hasRouter
            ? { cmd: 'C:\\Users\\TestUser\\AppData\\Roaming\\npm\\9router.cmd', ok: true }
            : { cmd: null, ok: false }
        )),
        runCommand: vi.fn(async (cmd, args) => {
          if (cmd === 'winget' && args.includes('OpenJS.NodeJS.LTS')) {
            hasNpm = true
          }
          if (String(cmd).includes('npm.cmd') && args.includes('9router')) {
            expect(args).toEqual(['install', '-g', '9router', '--no-audit', '--no-fund'])
            expect(args).not.toContain('--prefer-online')
            hasRouter = true
          }
          return { code: 0, stdout: 'OK', stderr: '' }
        })
      })

      const res = await installRouter({ deps })
      expect(res.ok).toBe(true)
      expect(res.started).toBe(true)
      expect(deps.startRouter).toHaveBeenCalledTimes(1)
    })

    it('mendeteksi binary 9router dari npm prefix -g bila tidak ada di daftar PATH statis', async () => {
      const customPrefix = 'D:\\CustomNode\\npm-global'
      const customBin = 'D:\\CustomNode\\npm-global\\9router.cmd'
      const deps = createBaseMockDeps({
        fastWhere: vi.fn((bin) => (bin === 'npm' ? ['D:\\CustomNode\\npm.cmd'] : [])),
        resolveRouterBinary: vi.fn(() => ({ cmd: null, ok: false })),
        existsSync: vi.fn((p) => String(p).replace(/\//g, '\\') === customBin),
        runCommand: vi.fn(async (_cmd, args) => {
          if (args[0] === 'prefix' && args[1] === '-g') {
            return { code: 0, stdout: `${customPrefix}\n`, stderr: '' }
          }
          return { code: 0, stdout: 'added 10 packages', stderr: '' }
        })
      })

      const res = await installRouter({ deps })
      expect(res.ok).toBe(true)
      expect(res.cmd.replace(/\//g, '\\')).toBe(customBin)
      expect(deps.savePersistedPath).toHaveBeenCalledWith('router_bin', expect.stringContaining('9router.cmd'))
    })
  })

  describe('installKokoro', () => {
    it('otomatis memasang Python dulu bila belum ada lalu pip install --prefer-binary kokoro-onnx dan startKokoro', async () => {
      let pyReady = false
      const deps = createBaseMockDeps({
        resolvePythonBinary: vi.fn(async () => (
          pyReady
            ? { cmd: 'C:\\Python312\\python.exe', version: 'Python 3.12.8', ok: true }
            : { cmd: 'py', version: 'Belum ada', ok: false }
        )),
        runCommand: vi.fn(async (cmd) => {
          if (cmd === 'winget') pyReady = true
          return { code: 0, stdout: 'OK', stderr: '' }
        })
      })

      const res = await installKokoro({ deps })
      expect(res.ok).toBe(true)
      expect(res.started).toBe(true)
      expect(deps.runCommand).toHaveBeenCalledWith(
        'C:\\Python312\\python.exe',
        ['-m', 'pip', 'install', '--prefer-binary', '--disable-pip-version-check', '--no-warn-script-location', 'kokoro-onnx', 'soundfile'],
        expect.any(Object)
      )
      expect(deps.startKokoro).toHaveBeenCalledTimes(1)
    })
  })

  describe('installPackageOneClick (Batch & Continue/Resume)', () => {
    it('menjalankan paket inti berurutan untuk pkgId "all" (melewati 9router opsional) dan menyertakan checklist state 100%', async () => {
      const deps = createBaseMockDeps()
      const events = []
      const res = await installPackageOneClick('all', {
        deps,
        onProgress: (info) => events.push(info)
      })

      expect(res.ok).toBe(true)
      expect(isPackageInstallRunning()).toBe(false)
      expect(Object.keys(res.results)).toEqual(['hermes', 'python', 'kokoro'])
      expect(res.queue.overallPercent).toBe(100)
      expect(res.queue.items.hermes.status).toBe('done')
      expect(res.queue.items['9router'].status).toBe('done')
      expect(deps.startRouter).not.toHaveBeenCalled()
      expect(events.some((e) => e.pkgId === 'all' && e.percent === 100)).toBe(true)
    })

    it('menandai 9router sebagai skipped bila belum terpasang dan tetap mencapai 100% tanpa menyertakan 9router', async () => {
      const deps = createBaseMockDeps({
        resolveRouterBinary: vi.fn(() => ({ cmd: null, ok: false }))
      })
      const res = await installPackageOneClick('all', { deps })

      expect(res.ok).toBe(true)
      expect(Object.keys(res.results)).toEqual(['hermes', 'python', 'kokoro'])
      expect(res.queue.items['9router'].status).toBe('skipped')
      expect(res.queue.overallPercent).toBe(100)
      expect(deps.startRouter).not.toHaveBeenCalled()
    })

    it('menyertakan 9router saat includeOptional menyertakan "9router"', async () => {
      const deps = createBaseMockDeps()
      const res = await installPackageOneClick('all', { deps, includeOptional: ['9router'] })

      expect(res.ok).toBe(true)
      expect(Object.keys(res.results)).toEqual(['hermes', '9router', 'python', 'kokoro'])
      expect(res.queue.items['9router'].status).toBe('done')
      expect(res.queue.overallPercent).toBe(100)
      expect(deps.startRouter).toHaveBeenCalledTimes(1)
    })

    it('mendukung Continue/Resume saat gagal di tengah jalan (includeOptional 9router): melewati paket done dan mengulang hanya paket gagal', async () => {
      let allowRouterInstall = false
      let routerInstalled = false
      const runLog = []

      const deps = createBaseMockDeps({
        resolveRouterBinary: vi.fn(() => (
          routerInstalled
            ? { cmd: 'C:\\Users\\TestUser\\AppData\\Roaming\\npm\\9router.cmd', ok: true }
            : { cmd: null, ok: false }
        )),
        fastWhere: vi.fn((bin) => (bin === 'npm' ? ['C:\\Program Files\\nodejs\\npm.cmd'] : [])),
        runCommand: vi.fn(async (cmd, args) => {
          runLog.push(`${cmd} ${args.join(' ')}`)
          if (String(cmd).includes('npm.cmd') && args.includes('9router')) {
            if (!allowRouterInstall) {
              return { code: 1, stdout: '', stderr: 'ETIMEDOUT network error' }
            }
            routerInstalled = true
          }
          return { code: 0, stdout: 'OK', stderr: '' }
        })
      })

      // 1. Percobaan awal dengan opt-in 9router: python, hermes, kokoro sukses, tapi 9router gagal
      const firstRun = await installPackageOneClick('all', { deps, includeOptional: ['9router'] })
      expect(firstRun.ok).toBe(false)
      expect(firstRun.queue.items.python.status).toBe('done')
      expect(firstRun.queue.items.hermes.status).toBe('done')
      expect(firstRun.queue.items['9router'].status).toBe('failed')
      expect(firstRun.queue.items.kokoro.status).toBe('done')

      // Reset call tracker lalu perbaiki masalah jaringan 9router
      runLog.length = 0
      deps.resolvePythonBinary.mockClear()
      deps.startHermes.mockClear()
      deps.startKokoro.mockClear()
      allowRouterInstall = true

      // 2. Jalankan Continue / Resume: python, hermes, kokoro harus dilewati! Hanya 9router yang dijalankan
      const resumeRun = await installPackageOneClick('resume', { deps, includeOptional: ['9router'] })
      expect(resumeRun.ok).toBe(true)
      expect(resumeRun.results.python.skipped).toBe(true)
      expect(resumeRun.results.hermes.skipped).toBe(true)
      expect(resumeRun.results.kokoro.skipped).toBe(true)
      expect(deps.startHermes).not.toHaveBeenCalled()
      expect(deps.startKokoro).not.toHaveBeenCalled()
      expect(deps.startRouter).toHaveBeenCalledTimes(1)
      expect(runLog.some((l) => l.includes('9router'))).toBe(true)
      expect(runLog.some((l) => l.includes('kokoro-onnx'))).toBe(false)
      expect(resumeRun.queue.items['9router'].status).toBe('done')
      expect(getInstallQueueState(deps).overallPercent).toBe(100)
    })

    it('Continue/Resume TIDAK melewati Kokoro bila modelnya sudah tidak ada di disk (S-6)', async () => {
      // Simulasikan: semua paket done, TAPI cache Kokoro sudah dihapus dari disk.
      let routerInstalled = true
      const deps = createBaseMockDeps({
        resolveRouterBinary: vi.fn(() => (
          routerInstalled
            ? { cmd: 'C:\\Users\\TestUser\\AppData\\Roaming\\npm\\9router.cmd', ok: true }
            : { cmd: null, ok: false }
        )),
        fastWhere: vi.fn((bin) => (bin === 'npm' ? ['C:\\Program Files\\nodejs\\npm.cmd'] : [])),
        // Kokoro tidak ready di disk → resume harus memasang ulang, bukan skip.
        resolveKokoroModelDir: vi.fn(() => ({ path: 'C:/Users/TestUser/.hermes-avatar/packages/kokoro', ready: false }))
      })

      const firstRun = await installPackageOneClick('all', { deps })
      expect(firstRun.ok).toBe(true)
      expect(firstRun.queue.items.kokoro.status).toBe('done')

      deps.startKokoro.mockClear()
      const resumeRun = await installPackageOneClick('resume', { deps })

      // python & hermes tetap dilewati (terverifikasi di disk), kokoro TIDAK dilewati.
      expect(resumeRun.results.python.skipped).toBe(true)
      expect(resumeRun.results.hermes.skipped).toBe(true)
      expect(resumeRun.results.kokoro?.skipped).not.toBe(true)
      expect(deps.startKokoro).toHaveBeenCalled()
    })

    it('menolak pkgId yang tidak dikenal secara aman', async () => {
      const res = await installPackageOneClick('paket-palsu', { deps: createBaseMockDeps() })
      expect(res.ok).toBe(false)
      expect(res.error).toContain('tidak dikenal')
    })
  })

  describe('Fase 3: zero-bloat pruning & agent-browser on-demand', () => {
    it('pruneUnusedHermesWorkspaces memangkas workspace bloat sambil menjaga folder inti & agent-browser', () => {
      const agentDir = 'C:\\Temp\\mock-hermes-agent'
      const removedPaths = []
      const existing = new Set([
        `${agentDir}\\hermes_cli\\main.py`,
        `${agentDir}\\apps`,
        `${agentDir}\\ui-tui`,
        `${agentDir}\\web`,
        `${agentDir}\\node_modules\\electron`,
        `${agentDir}\\node_modules\\mermaid`,
        `${agentDir}\\node_modules\\agent-browser`
      ])
      const deps = {
        existsSync: (p) => existing.has(String(p).replace(/\//g, '\\')),
        rmSync: (p) => removedPaths.push(String(p).replace(/\//g, '\\'))
      }

      const res = pruneUnusedHermesWorkspaces(agentDir, deps)
      expect(res.ok).toBe(true)
      expect(res.pruned).toContain('apps')
      expect(res.pruned).toContain('ui-tui')
      expect(removedPaths.some((p) => p.endsWith('node_modules\\electron'))).toBe(true)
      expect(removedPaths.some((p) => p.includes('agent-browser'))).toBe(false)

      const unsafe = pruneUnusedHermesWorkspaces('C:\\Windows\\System32', { existsSync: () => false })
      expect(unsafe.ok).toBe(false)
    })

    it('installAgentBrowser memakai npm install --workspaces=false di folder hermes-agent', async () => {
      const agentDir = 'C:\\Users\\TestUser\\AppData\\Local\\hermes\\hermes-agent'
      let abInstalled = false
      const deps = createBaseMockDeps({
        fastWhere: vi.fn((bin) => (bin === 'npm' ? ['C:\\Program Files\\nodejs\\npm.cmd'] : [])),
        existsSync: vi.fn((p) => String(p).replace(/\//g, '\\') === `${agentDir}\\package.json`),
        resolveAgentBrowserStatus: vi.fn(() => ({ ok: abInstalled, hermesAgentDir: agentDir, path: abInstalled ? `${agentDir}\\node_modules\\agent-browser\\package.json` : null })),
        runCommand: vi.fn(async (_cmd, args, opts) => {
          expect(args).toEqual(['install', '--workspaces=false', '--no-audit', '--no-fund'])
          expect(opts.cwd).toBe(agentDir)
          abInstalled = true
          return { code: 0, stdout: 'added 12 packages', stderr: '' }
        })
      })

      const res = await installAgentBrowser({ deps })
      expect(res.ok).toBe(true)
      expect(res.mode).toBe('workspaces-false')
    })

    it('installAgentBrowser mengembalikan pesan ramah bila Node.js/npm belum terpasang', async () => {
      const res = await installAgentBrowser({ deps: createBaseMockDeps() })
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/DuckDuckGo.*Scrapling/i)
    })
  })
})
