const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

async function exercise(mode) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'OTA test '));
  const folder = path.join(root, 'worker');
  fs.mkdirSync(folder);
  const script = path.join(folder, 'apply.ps1');
  const exe = path.join(root, 'test.exe');
  const setup = mode === 'setup';
  const pkg = setup ? path.resolve(process.argv[2]) : path.join(root, 'new.exe');
  fs.copyFileSync(path.join(__dirname, 'apply-update.ps1'), script);
  fs.writeFileSync(exe, 'old');
  if (!setup) fs.writeFileSync(pkg, 'new');
  const parent = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)']);
  await once(parent, 'spawn');
  try {
    const worker = spawn(process.env.OER_TEST_SHELL || 'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
        stdio: 'inherit',
        env: { ...process.env, OER_APP_EXE: exe, OER_INSTALLER: pkg, OER_PORTABLE:setup ? '0' : '1',
          OER_FOLDERS:'clean-my-oer|Clean My OER', OER_BINARY:'OER Temizlik Robotu.exe',
          OER_WAIT_PID:String(parent.pid), OER_RELAUNCH:'0', OER_VERSION:setup ? process.argv[3] : '1.2.3',
          OER_LOG_FILE:path.join(root,'updater.log'),
          OER_SHA:crypto.createHash('sha256').update(fs.readFileSync(pkg)).digest('hex') }
      });
    const done = once(worker, 'exit');
    for (let i = 0; i < 300 && !fs.existsSync(script + '.ready') && worker.exitCode == null; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const logPath = path.join(root, 'updater.log');
    const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '(no updater.log)';
    assert.ok(fs.existsSync(script + '.ready'), `worker did not start (mode=${mode}, exitCode=${worker.exitCode}, log=${logText})`);
    if (mode === 'changed') fs.writeFileSync(pkg, 'bad');
    if (mode !== 'cancel') fs.writeFileSync(script + '.go', 'install');
    parent.kill();
    const [code] = await done;
    assert.equal(code, setup || mode === 'valid' ? 0 : 1, fs.readFileSync(path.join(root,'updater.log'),'utf8'));
    assert.equal(fs.readFileSync(exe,'utf8'), mode === 'valid' ? 'new' : 'old');
    if (mode === 'valid') assert.equal(fs.readFileSync(exe + '.previous','utf8'),'old');
    console.log('PASS', mode);
  } finally {
    if (!parent.killed) parent.kill();
    fs.rmSync(root, {recursive:true, force:true});
  }
}

async function exercisePolicy() {
  const psSrc = fs.readFileSync(path.join(__dirname, 'apply-update.ps1'), 'utf8');
  const helperSrc = psSrc.slice(psSrc.indexOf('function Test-TrustedRoot'), psSrc.indexOf('function Find-InstalledApp'));
  const probe = [
    helperSrc,
    '$roots = @("C:\\Users\\test\\AppData\\Local\\Programs", "C:\\Program Files")',
    'if (-not (Test-TrustedRoot "C:\\Users\\test\\AppData\\Local\\Programs\\clean-my-oer\\app.exe" $roots)) { exit 10 }',
    'if (Test-TrustedRoot "C:\\Temp\\evil.exe" $roots) { exit 11 }',
    'if (Test-TrustedRoot "C:\\Program FilesEvil\\app.exe" $roots) { exit 12 }',
    'if (-not (Test-VersionMatch "3.1.4" "3.1.4.0" "3.1.4")) { exit 13 }',
    'if (Test-VersionMatch "1.0.0" "3.1.4.0" "3.1.4") { exit 14 }',
    'if (-not (Test-VersionMatch "" "3.1.4.0" "3.1.4")) { exit 15 }',
    'if (Test-VersionMatch "" "1.0.0.0" "3.1.4") { exit 16 }',
    'exit 0'
  ].join('\n');
  const p = spawn(process.env.OER_TEST_SHELL || 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', probe], { stdio: 'inherit' });
  const [code] = await once(p, 'exit');
  assert.equal(code, 0, `policy check failed with code ${code}`);
  console.log('PASS policy');
}

(async () => {
  if (process.argv[2]) return exercise('setup');
  await exercisePolicy();
  for (const mode of ['valid','changed','cancel']) await exercise(mode);
})().catch(error => { console.error(error); process.exitCode = 1; });
