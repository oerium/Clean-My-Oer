const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

function confirmStartup(app, root) {
  // A running Windows helper stays locked. Only retire old, dedicated helper files.
  if (process.platform === 'win32') {
    fs.readdir(root, { withFileTypes: true }, (error, entries) => {
      if (error) return;
      for (const entry of entries) {
        if (!entry.isDirectory() || !/^upd-[a-f0-9]{32}$/.test(entry.name)) continue;
        const folder = path.join(root, entry.name);
        try {
          if (Date.now() - fs.statSync(folder).mtimeMs < 86400000) continue;
          for (const ext of ['', '.ready', '.go', '.cancel', '.healthy'])
            fs.rmSync(path.join(folder, 'Updater.exe' + ext), { force: true });
          fs.rmdirSync(folder);
        } catch { /* Locked or contains unrelated files. */ }
      }
    });
  }
  const id = process.env.OER_HEALTH_ID;
  if (!/^[a-f0-9]{32}$/.test(id) || app.getVersion() !== process.env.OER_VERSION) return;
  delete process.env.OER_HEALTH_ID;
  setTimeout(() => {
    const marker = path.join(root, 'upd-' + id, 'Updater.exe.healthy');
    fs.writeFile(marker, 'ready', { flag: 'wx' }, error => {
      if (error) console.warn('Update acknowledgement failed', error.message);
    });
  }, 5000).unref();
}

async function prepare(root, job, binary, argument) {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  const id = crypto.randomBytes(16).toString('hex');
  const dir = path.join(root, 'upd-' + id);
  const helper = path.join(dir, 'Updater.exe');
  const log = path.join(root, 'updates', 'updater.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  function record(text) {
    try { fs.appendFileSync(log, new Date().toISOString() + ' ' + job.version + ' ' + text + '\n'); }
    catch (err) { console.warn(err.message); }
  }
  fs.mkdirSync(dir);
  try {
    record('Preparing Updater.exe');
    const source = path.join(process.resourcesPath, 'Updater.exe');
    fs.copyFileSync(source, helper, fs.constants.COPYFILE_EXCL);
    if (!fs.readFileSync(source).equals(fs.readFileSync(helper))) throw new Error('Updater copy mismatch');
    const child = spawn(helper, [], {
      detached: true, stdio: 'ignore', windowsHide: true, cwd: dir,
      env: {
        ...process.env, OER_ID: id, OER_APP_EXE: portable || process.execPath,
        OER_INSTALLER: job.file, OER_SHA: job.sha, OER_VERSION: job.version,
        OER_PORTABLE: portable ? '1' : '0', OER_WAIT_PID: String(process.pid),
        OER_RELAUNCH: job.relaunch ? '1' : '0', OER_BINARY: binary,
        OER_ARGUMENT: argument, OER_LOG_FILE: log
      }
    });
    child.unref();
    await new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        if (child.exitCode === null && fs.existsSync(helper + '.ready')) finish();
      }, 100);
      const timeout = setTimeout(() => finish(new Error('Updater timed out')), 30000);
      function failed(code) { finish(new Error('Updater stopped before ready: ' + code)); }
      function finish(error) {
        clearInterval(timer);
        clearTimeout(timeout);
        child.off('exit', failed);
        child.off('error', finish);
        if (error) reject(error);
        else resolve();
      }
      child.once('error', finish);
      child.once('exit', failed);
    });
    if (job.canProceed && !job.canProceed()) throw new Error('Application busy');
    fs.writeFileSync(helper + '.go', 'install', { flag: 'wx' });
  } catch (error) {
    record('Preparation failed: ' + error.message);
    try { fs.writeFileSync(helper + '.cancel', 'cancel'); } catch {}
    throw error;
  }
}
module.exports = { prepare, confirmStartup };
