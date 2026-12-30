import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync as exec } from 'node:child_process'
import crypto from 'node:crypto'

const root = fs.realpathSync(process.cwd())
const temp = fs.realpathSync(process.env.RUNNER_TEMP)
const out = path.join(temp, 'results')
const checkDir = path.join(temp, 'check')
const sessionRoot = fs.realpathSync(process.env.ORCA_CHECK_SESSION_ROOT)
const { _electron } = createRequire(path.join(root, 'package.json'))('playwright-core')

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const MUSE_SID = 'f09f1ce1-826e-4aed-8f01-1efd6ca911b5'
const host = path.join(root, 'native', 'orca-terminal-host', '.build', 'win32-x64', 'orca-terminal-host.exe')
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
const hash = crypto.createHash('sha256').update(fs.readFileSync(host)).digest('hex')

let name, run, page, app

function sanitize(text) {
  let s = text
  for (const [val, tag] of [
    [run, '<fixture>'],
    [root, '<repo>'],
    [temp, '<temp>'],
    [process.env.USERPROFILE, '<home>']
  ]) {
    if (!val) continue
    s = s.replaceAll(val, tag)
    s = s.replaceAll(val.replaceAll('\\', '\\\\'), tag)
    s = s.replaceAll(val.replaceAll('\\', '/'), tag)
  }
  return s
}

const log = (...args) => console.log(name, sanitize(JSON.stringify(args)))
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const starts = () => {
  const f = path.join(run, 'starts.jsonl')
  if (!fs.existsSync(f)) return []
  const raw = fs.readFileSync(f, 'utf8').trim()
  return raw ? raw.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []
}
const rpc = (method, params) =>
  page.evaluate(([m, p]) => window.api.runtime.call({ method: m, params: p }), [method, params])
const wt = () =>
  page.evaluate(
    () =>
      window.__store.getState().activeWorktreeId ??
      Object.values(window.__store.getState().worktreesByRepo).flat()[0]?.id
  )
const wait = async (f, ms = 25000) => {
  const t = Date.now()
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() - t > ms) throw Error('timeout ' + name)
    await page.waitForTimeout(200)
  }
}
const seen = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-terminal-account-refusal],[data-terminal-error-toast]')].map((e) => ({
      kind: e.dataset.terminalAccountRefusal ?? 'CARD',
      surface: e.dataset.surface,
      text: e.innerText,
      buttons: [...e.querySelectorAll('button')].map((x) => x.innerText),
      leaf: e.closest('[data-leaf-id]')?.dataset.leafId,
      w: e.clientWidth,
      h: e.clientHeight,
      shown: e.checkVisibility()
    }))
  )
const allPaneStarts = () =>
  page.evaluate(() =>
    Object.entries(window.__store.getState().terminalPaneStartsByPaneKey ?? {}).map(([k, v]) => [
      k,
      v.status,
      v.reason
    ])
  )
const readActiveBuffers = () =>
  page.evaluate(() => {
    const s = window.__store.getState()
    return window.__paneManagers.get(s.activeTabId)?.getPanes().map((p) => {
      const b = p.terminal.buffer.active
      const lines = []
      for (let i = Math.max(0, b.length - 48); i < b.length; i++) {
        const t = b.getLine(i)?.translateToString(true)
        if (t) lines.push(t)
      }
      return lines.slice(-24)
    })
  })

const steps = {
  async open() {
    await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
    const proj = path.join(run, 'project')
    await page.evaluate(async (p) => {
      const r = await window.api.repos.add({ path: p })
      const s = window.__store.getState()
      await s.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
      await s.updateRepo(r.repo.id, { externalWorktreeVisibility: 'show' })
      await s.fetchWorktrees(r.repo.id)
      s.setActiveWorktree(window.__store.getState().worktreesByRepo[r.repo.id][0].id)
    }, proj)
    return wt()
  },
  async agent(agentName) {
    const n = starts().length
    const r = await rpc('agent.launch', {
      agent: agentName,
      surface: 'terminal',
      target: { kind: 'existing', worktree: 'path:' + path.join(run, 'project') },
      presentation: 'focused'
    })
    log('launch rpc', r.ok, r.error, r.result?.outcome?.paneKey)
    if (!r.ok) throw Error('launch failed')
    await wait(() => starts().length > n, 22000)
    await delay(2800)
    const id = await page.evaluate(() => window.__store.getState().activeTabId)
    return {
      tab: id,
      start: starts().at(-1),
      session: await page.evaluate(
        (t) =>
          [...window.__store.getState().agentStatusByPaneKey]
            .filter(([k]) => k.startsWith(t))
            .map(([, v]) => [v.state, v.providerSession]),
        id
      )
    }
  },
  tab: (id) =>
    page.evaluate((id) => {
      window.__store.getState().setActiveTab(id)
    }, id),
  select: (p, id) => rpc('accounts.selectData', { provider: p, accountId: id }),
  remove: (p, id) => rpc('accounts.removeData', { provider: p, accountId: id }),
  sleep: async () => {
    const w = await wt()
    const r = await rpc('worktree.sleep', { worktree: 'id:' + w })
    await page.waitForTimeout(1800)
    return r
  },
  wake: async () => {
    const w = await wt()
    await page.evaluate((w) => {
      const s = window.__store.getState()
      s.setActiveWorktree(null)
      s.setActiveWorktree(w)
    }, w)
    await page.waitForTimeout(3200)
    return seen()
  },
  reload: async () => {
    await page.reload()
    await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady, null, {
      timeout: 35000
    })
    await page.waitForTimeout(4500)
    return seen()
  },
  tabs: () =>
    page.evaluate(() => {
      const s = window.__store.getState()
      return (s.tabsByWorktree[s.activeWorktreeId] ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        agent: t.launchAgent,
        ptys: s.ptyIdsByTabId[t.id],
        leaves: Object.keys(s.terminalLayoutsByTabId[t.id]?.ptyIdsByLeafId ?? {}),
        starts: Object.entries(s.terminalPaneStartsByPaneKey ?? {})
          .filter(([k]) => k.startsWith(t.id))
          .map(([, v]) => [v.status, v.reason])
      }))
    }),
  records: () =>
    page.evaluate(() =>
      Object.entries(window.__store.getState().sleepingAgentSessionsByPaneKey ?? {}).map(([k, r]) => ({
        k,
        agent: r.agent,
        origin: r.origin,
        account: r.launchConfig?.agentEnv?.ORCA_DATA_ACCOUNT_ID,
        session: r.providerSession?.id
      }))
    ),
  type: async (text) => {
    await page.evaluate(() => {
      if (document.activeElement?.classList?.contains('xterm-helper-textarea')) return
      const s = window.__store.getState()
      window.__paneManagers.get(s.activeTabId)?.getActivePane()?.terminal?.focus()
    })
    await page.waitForTimeout(150)
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1800)
    return readActiveBuffers()
  }
}

const services = new Map()

function pwshJson(script) {
  const raw = exec('pwsh.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 25000 }).trim()
  if (!raw) return []
  const parsed = JSON.parse(raw)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function snapshot() {
  return pwshJson(`
$names = @('orca-terminal-host.exe','electron.exe','opencode.exe','opencode2.exe','devin.exe','muse.exe','pwsh.exe','powershell.exe','cmd.exe','conhost.exe','OpenConsole.exe','conpty-agent.exe','winpty-agent.exe')
$rows = Get-CimInstance Win32_Process | Where-Object { $names -contains $_.Name } | ForEach-Object {
  [pscustomobject]@{
    pid = [int]$_.ProcessId
    parent = [int]$_.ParentProcessId
    name = $_.Name
    exe = $_.ExecutablePath
    cmd = $_.CommandLine
    born = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { '' }
  }
}
if ($rows) { $rows | ConvertTo-Json -Compress -Depth 3 } else { '[]' }
`)
}

function findHostPidFiles(dir) {
  const found = []
  const walk = (cur, depth) => {
    if (depth > 4 || !fs.existsSync(cur)) return
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) walk(full, depth + 1)
      else if (ent.name === 'pty-host-v2.pid') {
        try {
          found.push(fs.readFileSync(full, 'utf8').trim())
        } catch {}
      }
    }
  }
  walk(dir, 0)
  return found
}

function killProcessChecked(pid, born) {
  exec(
    'pwsh.exe',
    [
      '-NoProfile',
      '-Command',
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if ($p -and $p.CreationDate.ToUniversalTime().ToString('o') -eq '${born}') { Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue }`
    ],
    { encoding: 'utf8', timeout: 15000 }
  )
}

function proof() {
  const procs = snapshot()
  const hostLower = host.toLowerCase()
  const hostRows = procs.filter((p) => (p.exe || '').toLowerCase() === hostLower)
  const hostPids = []
  for (const p of hostRows) {
    services.set(p.pid, { born: p.born, name: p.name })
    hostPids.push([p.pid, p.parent, p.born])
  }
  const electronPids = new Set()
  for (const p of procs) {
    if ((p.name || '').toLowerCase() === 'electron.exe') {
      electronPids.add(p.pid)
      if (p.pid !== app?.process().pid && (p.cmd || '').includes('daemon-entry')) {
        services.set(p.pid, { born: p.born, name: 'daemon' })
      }
    }
  }
  const hostPidSet = new Set(hostRows.map((p) => p.pid))
  const hostChildren = procs
    .filter((p) => hostPidSet.has(p.parent))
    .map((p) => [p.pid, p.parent, p.name])
  const ptyChildNames = new Set([
    'pwsh.exe',
    'powershell.exe',
    'openconsole.exe',
    'conpty-agent.exe',
    'winpty-agent.exe'
  ])
  const electronPtyChildren = procs
    .filter((p) => electronPids.has(p.parent) && ptyChildNames.has((p.name || '').toLowerCase()))
    .map((p) => [p.pid, p.parent, p.name])
  const pidFiles = findHostPidFiles(path.join(run, 'profile'))
  log('live mapping', hash, hostPids, { hostChildren, electronPtyChildren, pidFiles })
  if (!hostPids.length) throw Error('missing terminal host')
  if (electronPtyChildren.length) {
    throw Error('node-pty child under electron: ' + JSON.stringify(electronPtyChildren))
  }
}

async function dismiss() {
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('button')) {
        if (
          b.checkVisibility() &&
          /^(Keep Minimal|Stay in terminal|Got it|Dismiss|Skip|Not now|Later|No thanks)$/i.test(
            b.textContent.trim()
          )
        ) {
          b.click()
        }
      }
    })
    await delay(320)
  }
}

function buildWindowsEnv(runDir, extra = {}) {
  const home = path.join(runDir, 'home')
  const appData = path.join(home, 'AppData', 'Roaming')
  const localAppData = path.join(home, 'AppData', 'Local')
  const tmpDir = path.join(runDir, 'tmp')
  const keepKeys = [
    'SystemRoot',
    'SystemDrive',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'OS',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'CommonProgramFiles',
    'CommonProgramFiles(x86)',
    'ProgramData',
    'PUBLIC',
    'ALLUSERSPROFILE',
    'PSModulePath',
    'USERNAME',
    'USERDOMAIN',
    'COMPUTERNAME'
  ]
  const env = {}
  for (const k of keepKeys) {
    const match = Object.keys(process.env).find((ek) => ek.toLowerCase() === k.toLowerCase())
    if (match && process.env[match] !== undefined) env[match] = process.env[match]
  }
  const origPathKey = Object.keys(process.env).find((ek) => ek.toLowerCase() === 'path')
  const origPath = origPathKey ? process.env[origPathKey] : ''
  env.Path = path.join(runDir, 'bin') + ';' + origPath
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    TEMP: tmpDir,
    TMP: tmpDir,
    TMPDIR: tmpDir,
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    RIG_RUN: runDir,
    ORCA_E2E_USER_DATA_DIR: path.join(runDir, 'profile'),
    ORCA_E2E_HOME_DIR: home,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1',
    ORCA_TELEMETRY_DISABLED: '1',
    NODE_ENV: 'development',
    DO_NOT_TRACK: '1',
    GIT_CONFIG_GLOBAL: path.join(runDir, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...extra
  }
}

function seed(runDir) {
  for (const sub of [
    'bin',
    'home',
    path.join('home', 'AppData', 'Roaming'),
    path.join('home', 'AppData', 'Local'),
    path.join('home', '.local', 'share'),
    path.join('home', '.local', 'state'),
    path.join('home', '.config'),
    path.join('home', '.cache'),
    path.join('home', '.claude'),
    path.join('home', '.codex'),
    'profile',
    'tmp',
    'project'
  ]) {
    fs.mkdirSync(path.join(runDir, sub), { recursive: true })
  }
  const gitconfig = path.join(runDir, 'gitconfig')
  fs.writeFileSync(gitconfig, '')

  for (const a of ['opencode', 'opencode2', 'devin', 'muse']) {
    fs.copyFileSync(path.join(checkDir, 'standin.exe'), path.join(runDir, 'bin', `${a}.exe`))
  }
  for (const a of ['agy', 'claude', 'codex']) {
    fs.copyFileSync(path.join(checkDir, 'blocked.exe'), path.join(runDir, 'bin', `${a}.exe`))
  }

  const proj = path.join(runDir, 'project')
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' }
  exec('git', ['init', '-qb', 'main'], { cwd: proj, env: gitEnv })
  exec('git', ['config', 'user.name', 'Test'], { cwd: proj, env: gitEnv })
  exec('git', ['config', 'user.email', 't@example.invalid'], { cwd: proj, env: gitEnv })
  fs.writeFileSync(path.join(proj, 'README.md'), '# field-notes\n')
  exec('git', ['add', '.'], { cwd: proj, env: gitEnv })
  exec('git', ['commit', '-qm', 'init'], { cwd: proj, env: gitEnv })

  for (const p of ['opencode', 'devin', 'muse']) {
    for (const id of [A, B]) {
      fs.mkdirSync(path.join(runDir, 'profile', 'managed-data-accounts', p, id, 'data'), {
        recursive: true
      })
    }
    fs.writeFileSync(
      path.join(runDir, 'profile', 'managed-data-accounts', p, 'accounts.json'),
      JSON.stringify({
        accounts: [
          { id: A, label: 'A', integrations: [], createdAt: 1 },
          { id: B, label: 'B', integrations: [], createdAt: 1 }
        ],
        activeAccountId: A
      })
    )
  }

  fs.writeFileSync(
    path.join(runDir, 'profile', 'orca-data.json'),
    JSON.stringify({
      settings: {
        theme: 'dark',
        disabledTuiAgents: [],
        agentStatusHooksEnabled: true,
        telemetry: {
          optedIn: false,
          installId: '00000000-0000-4000-8000-000000000000',
          existedBeforeTelemetryRelease: false
        }
      },
      onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
      ui: { contextualToursAutoEligible: false }
    })
  )
}

function seedMuseHistory(runDir) {
  const dataDir = path.join(runDir, 'profile', 'managed-data-accounts', 'muse', A, 'data')
  const dir = path.join(dataDir, 'muse', 'sessions', '2026', '04', '14', MUSE_SID)
  fs.mkdirSync(dir, { recursive: true })
  const row = (payload_type, payload) =>
    JSON.stringify({ record_type: 'event', payload_type, recorded_at: Date.now() * 1000, payload }) + '\n'
  fs.writeFileSync(
    path.join(dir, 'session.jsonl'),
    row('runtime.session.metadata', { kind: 'metadata', record: { workspace_root: path.join(runDir, 'project') } }) +
      row('runtime.user_intent.accepted', {
        intent_id: 'one',
        refill_blocks: [{ kind: 'text', text: 'Blue note' }]
      })
  )
  fs.writeFileSync(path.join(dataDir, `muse-${MUSE_SID}`), 'blue\n')
}

async function start() {
  const env = buildWindowsEnv(run)
  app = await _electron.launch({
    executablePath: electronExe,
    args: [root, '--password-store=basic', '--disable-background-networking'],
    env,
    timeout: 45000
  })
  log('launch', 'head', app.process().pid)
  page = await app.firstWindow({ timeout: 30000 })
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1366, height: 807 })
  await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady, null, {
    timeout: 35000
  })
  await delay(2200)
  await page.keyboard.press('Escape')
  await dismiss()
}

async function stop(cold = true) {
  if (app) {
    try {
      proof()
    } catch (e) {
      log('proof error', e.message)
    }
    const child = app.process()
    await Promise.race([app.close().catch(() => {}), delay(15000)])
    if (child.exitCode == null && child.signalCode == null) {
      try {
        process.kill(child.pid)
      } catch {}
    }
    log('quit', child.exitCode, child.signalCode)
    app = null
    page = null
    await delay(1000)
  }
  const snap = snapshot()
  for (const [pid, info] of services) {
    if (!snap.some((p) => p.pid === pid && p.born === info.born)) continue
    log('survived', pid, info.name)
    if (cold) killProcessChecked(pid, info.born)
  }
  if (cold) {
    const binPrefix = path.join(run, 'bin').toLowerCase() + '\\'
    for (const p of snap) {
      if ((p.exe || '').toLowerCase().startsWith(binPrefix)) {
        killProcessChecked(p.pid, p.born)
      }
    }
    await delay(1500)
    const after = snapshot()
    log(
      'still alive',
      after.filter((p) => services.get(p.pid)?.born === p.born).map((p) => p.pid)
    )
    services.clear()
  }
}

async function inspect(label) {
  log(
    label,
    await steps.tabs(),
    await seen(),
    await steps.records(),
    starts(),
    await allPaneStarts()
  )
}

async function clickTab(tab) {
  const t = page.locator('[data-tab-id="' + tab + '"]:visible').first()
  log('click', tab, await t.count())
  if (await t.count()) await t.click()
  else await steps.tab(tab)
  await delay(1800)
}

async function activate(id) {
  await steps.tab(id)
  await delay(1400)
  const target = page.locator('[data-terminal-sleeping-pane]:visible').first()
  if (await target.count()) {
    await target.click()
    log('clicked sleep overlay')
    await delay(3200)
  }
}

const handle = (a) => fs.readFileSync(path.join(run, `${a}.handle`), 'utf8').trim()

async function trial(label, fn) {
  name = label
  run = path.join(sessionRoot, label)
  fs.mkdirSync(run, { recursive: true })
  run = fs.realpathSync(run)
  seed(run)
  try {
    await start()
    await steps.open()
    await delay(2200)
    await dismiss()
    await fn()
  } catch (e) {
    log('error', e.stack?.slice(0, 1200))
    const callsPath = path.join(run, 'calls')
    if (fs.existsSync(callsPath)) log('calls', fs.readFileSync(callsPath, 'utf8').slice(-400))
    if (page) {
      log('buffers', await readActiveBuffers().catch(() => []))
      await inspect('error').catch(() => {})
    }
  } finally {
    await stop(true)
    const hooksPath = path.join(run, 'hooks.log')
    if (fs.existsSync(hooksPath)) log('hooks', fs.readFileSync(hooksPath, 'utf8'))
    const blockedPath = path.join(run, 'blocked.log')
    if (fs.existsSync(blockedPath)) log('blocked', fs.readFileSync(blockedPath, 'utf8'))
  }
}

const launch = async (a) => {
  const t = await steps.agent(a)
  log('start', t)
  return t.tab
}

// Case 1: unreadable account from saved history -> Try again after readable restores same conversation on A
await trial('case1-history-unreadable', async () => {
  seedMuseHistory(run)
  log('select B', await steps.select('muse', B))
  await page.evaluate(() => window.__store.getState().setRightSidebarTab('vault'))
  const btn = page.getByTestId('ai-vault-session-resume').first()
  await btn.waitFor({ state: 'attached', timeout: 20000 })
  log('history before', await btn.getAttribute('aria-label'))
  const file = path.join(run, 'profile', 'managed-data-accounts', 'muse', 'accounts.json')
  const saved = fs.readFileSync(file)
  fs.writeFileSync(file, '{')
  await btn.evaluate((b) => b.click())
  await delay(4500)
  await page.evaluate(() => window.__store.getState().setRightSidebarOpen(false)).catch(() => {})
  await dismiss()
  await inspect('unreadable')

  const retryBtn = page.locator('[data-terminal-account-refusal] button:visible').first()
  await retryBtn.click()
  await delay(5000)
  await inspect('retry-still-unreadable')

  fs.writeFileSync(file, saved)
  await retryBtn.click()
  await delay(5500)
  await inspect('repaired')
  log('ping', await steps.type('ping'))
})

// Case 2a: removed account from history shows view without button and nothing starts
await trial('case2-removed-history', async () => {
  seedMuseHistory(run)
  log('select B', await steps.select('muse', B))
  await page.evaluate(() => window.__store.getState().setRightSidebarTab('vault'))
  const btn = page.getByTestId('ai-vault-session-resume').first()
  await btn.waitFor({ state: 'attached', timeout: 20000 })
  log('removed', await steps.remove('muse', A))
  await btn.evaluate((b) => b.click())
  await delay(4500)
  await page.evaluate(() => window.__store.getState().setRightSidebarOpen(false)).catch(() => {})
  await dismiss()
  await inspect('removed')
})

// Case 2b: removed account on sleeping terminal shows view without button and nothing starts
await trial('case2-removed-sleep', async () => {
  const tab = await launch('opencode')
  log('select B', await steps.select('opencode', B))
  const other = (await steps.tabs()).find((t) => t.id !== tab).id
  await activate(other)
  log('sleep', await steps.sleep())
  log('remove', await steps.remove('opencode', A))
  await steps.wake()
  await clickTab(tab)
  await activate(tab)
  await delay(2500)
  await dismiss()
  await inspect('removed')
})

// Case 3: close refused tab and close split with refused pane -> nothing left behind, other terminals keep running
await trial('case3-close-tab-and-split', async () => {
  const devinTab = await launch('devin')
  const w = await wt()

  // 3a: close refused tab
  seedMuseHistory(run)
  log('select muse B', await steps.select('muse', B))
  await page.evaluate(() => window.__store.getState().setRightSidebarTab('vault'))
  const btn = page.getByTestId('ai-vault-session-resume').first()
  await btn.waitFor({ state: 'attached', timeout: 20000 })
  log('remove muse A', await steps.remove('muse', A))
  await btn.evaluate((b) => b.click())
  await delay(4500)
  await page.evaluate(() => window.__store.getState().setRightSidebarOpen(false)).catch(() => {})
  await dismiss()
  await inspect('before-close-tab')
  const museStartEntry = (await allPaneStarts()).find(([, st]) => st === 'failed')
  const musePaneKey = museStartEntry?.[0]
  const museTab = musePaneKey?.split(':')[0]
  log('muse refused pane', museTab, musePaneKey)
  await page.evaluate((t) => window.__store.getState().closeTab(t), museTab)
  await delay(2500)
  await inspect('after-close-tab')
  log(
    'startPane after closeTab',
    await rpc('layout.apply', { command: { type: 'startPane', workspace: w, tabId: museTab, paneKey: musePaneKey } })
  )
  await clickTab(devinTab)
  log('devin after closeTab', await steps.type('alive-tab'))

  // 3b: close refused split pane
  const splitTab = await launch('opencode')
  log('split', await rpc('terminal.split', { terminal: handle('opencode'), direction: 'vertical' }))
  await delay(3000)
  const ocPaneKey = starts().find((x) => x.agent === 'opencode').pane
  const ocLeafId = ocPaneKey.split(':')[1]
  log('select oc B', await steps.select('opencode', B))
  await clickTab(devinTab)
  await page.evaluate(
    async ({ tab, paneKey, leafId }) => {
      const s = window.__store.getState()
      const ptyId = s.terminalLayoutsByTabId[tab].ptyIdsByLeafId[leafId]
      await s.shutdownCompletedAgentPaneForHibernation(s.activeWorktreeId, {
        tabId: tab,
        paneKey,
        leafId,
        ptyId
      })
    },
    { tab: splitTab, paneKey: ocPaneKey, leafId: ocLeafId }
  )
  await delay(1800)
  log('remove oc A', await steps.remove('opencode', A))
  await clickTab(splitTab)
  await activate(splitTab)
  await delay(2500)
  await dismiss()
  await inspect('before-close-split')

  log(
    'closePane rpc',
    await rpc('layout.apply', {
      command: { type: 'closePane', workspace: w, tabId: splitTab, leafId: ocLeafId, equalize: true }
    })
  )
  await delay(2500)
  await inspect('after-close-split')
  log(
    'startPane after closePane',
    await rpc('layout.apply', { command: { type: 'startPane', workspace: w, tabId: splitTab, paneKey: ocPaneKey } })
  )
  const shellLeaf = page.locator('[data-leaf-id]:visible').first()
  if (await shellLeaf.count()) await shellLeaf.click()
  await delay(1200)
  log('split shell after closePane', await steps.type('echo split-alive'))
  await clickTab(devinTab)
  log('devin after closePane', await steps.type('alive-split'))

  await steps.reload()
  await dismiss()
  await inspect('after-reload')
  await clickTab(devinTab)
  log('devin after reload', await steps.type('alive-reload'))
})

// Case 4: same conversation opened in another tab -> refusal view goes away on retry
await trial('case4-same-convo-other-tab', async () => {
  const tab1 = await launch('opencode')
  log('select B', await steps.select('opencode', B))
  const other = (await steps.tabs()).find((t) => t.id !== tab1).id
  await activate(other)
  log('sleep', await steps.sleep())
  const file = path.join(run, 'profile', 'managed-data-accounts', 'opencode', 'accounts.json')
  const saved = fs.readFileSync(file)
  fs.writeFileSync(file, '{')
  await steps.wake()
  await clickTab(tab1)
  await activate(tab1)
  await delay(2500)
  await dismiss()
  await inspect('tab1-refused')

  fs.writeFileSync(file, saved)
  log('select A for tab2', await steps.select('opencode', A))
  const tab2 = await launch('opencode')
  await inspect('tab2-running')

  await clickTab(tab1)
  await delay(1000)
  await inspect('tab1-before-retry')
  const retryBtn = page.locator('[data-terminal-account-refusal] button:visible').first()
  await retryBtn.click()
  await delay(3000)
  await inspect('tab1-after-retry')
  log('tab1 buffers', await readActiveBuffers())

  await clickTab(tab2)
  log('tab2 ping', await steps.type('tab2-alive'))
})

// Case 5: normal terminal sleeps, wakes, and survives warm + cold restart on its own account
await trial('case5-normal-sleep-wake-restart', async () => {
  const tab = await launch('opencode')
  log('select B', await steps.select('opencode', B))
  const other = (await steps.tabs()).find((t) => t.id !== tab).id
  await activate(other)
  log('sleep', await steps.sleep())
  await inspect('asleep')

  await steps.wake()
  await clickTab(tab)
  await activate(tab)
  await delay(2500)
  await inspect('woken')
  log('wake ping', await steps.type('after-wake'))

  await stop(false)
  await start()
  await activate(tab)
  log('warm ping', await steps.type('after-warm'))
  await inspect('warm')
  proof()

  await stop(true)
  await start()
  await activate(tab)
  log('cold ping', await steps.type('after-cold'))
  await inspect('cold')
  proof()
})

process.exit()
