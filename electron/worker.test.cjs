const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function exercise(mode) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'OTA İ test '));
  const script = path.join(root, 'Updater.exe');
  const setup = mode === 'setup';
  const exe = setup ? process.argv[4] : path.join(root, 'test.exe');
  const pkg = setup ? path.resolve(process.argv[2]) : path.join(root, 'new.exe');
  const source = path.join(__dirname, 'Updater.exe');
  fs.copyFileSync(source, script);
  if (!setup) {
    fs.writeFileSync(exe, 'old');
    fs.writeFileSync(pkg, 'new');
  }
  const parent = spawn(setup ? exe : process.execPath, ['-e', 'setTimeout(()=>{},60000)'],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio:'inherit' });
  await once(parent, 'spawn');
  const log = path.join(root,'updater.log');
  const readLog = () => fs.existsSync(log) ? fs.readFileSync(log,'utf8') : '(no log)';
  try {
    const worker = spawn(script, [], {
      stdio:'inherit', env: { ...process.env, OER_APP_EXE: exe, OER_INSTALLER: pkg,
        OER_PORTABLE:setup ? '0' : '1', OER_BINARY:path.basename(exe),
        OER_WAIT_PID:String(parent.pid), OER_RELAUNCH:'0', OER_VERSION:setup ? process.argv[3] : '1.2.3',
        OER_LOG_FILE:log, OER_SHA:mode === 'bad' ? '0'.repeat(64) : hash(pkg) }
    });
    const done = once(worker, 'exit');
    for (let i = 0; i < 500 && !fs.existsSync(script + '.ready') && worker.exitCode == null; i++) await delay(50);
    assert.equal(fs.existsSync(script + '.ready'), mode !== 'bad', readLog());
    if (mode === 'changed') fs.writeFileSync(pkg, 'bad');
    if (mode !== 'cancel') fs.writeFileSync(script + '.go', 'install');
    if (mode === 'cancel') fs.writeFileSync(script + '.cancel', 'cancel');
    assert.equal(parent.exitCode, null);
    parent.kill();
    const [code] = await done;
    console.log(readLog());
    assert.equal(code, setup || mode === 'valid' ? 0 : 1, readLog());
    if (setup) {
      assert.match(readLog(), /NSIS exitCode=0/);
      assert.equal(hash(path.join(path.dirname(exe),'resources','Updater.exe')), hash(source));
    } else {
      assert.equal(fs.readFileSync(exe,'utf8'), mode === 'valid' ? 'new' : 'old');
      if (mode === 'valid') assert.equal(fs.readFileSync(exe + '.previous','utf8'),'old');
      if (mode === 'bad' || mode === 'changed') assert.match(readLog(), /SHA-256 mismatch/);
    }
    console.log('PASS', mode);
  } finally {
    if (!parent.killed) parent.kill();
    fs.rmSync(root, {recursive:true, force:true, maxRetries:5});
  }
}
(async () => {
  if (process.argv[2]) return exercise('setup');
  require('./build-updater.cjs');
  for (const mode of ['bad','cancel','changed','valid']) await exercise(mode);
  // Exercise the actual Electron bridge with a portable fixture and a busy application.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'OER bridge '));
  process.resourcesPath = __dirname;
  const file = path.join(root, 'new.exe');
  fs.writeFileSync(file, 'new');
  process.env.PORTABLE_EXECUTABLE_FILE = path.join(root,'old.exe');
  fs.writeFileSync(process.env.PORTABLE_EXECUTABLE_FILE, 'old');
  await assert.rejects(require('./update-worker.cjs').prepare(root,
    { file, sha:hash(file), version:'1.2.3', canProceed:()=>false }, 'test.exe',''), /busy/);
  assert.equal(fs.readFileSync(process.env.PORTABLE_EXECUTABLE_FILE,'utf8'),'old');
  await delay(600);
  fs.rmSync(root, {recursive:true, force:true, maxRetries:15});
})().catch(e => { console.error(e); process.exitCode = 1; });
