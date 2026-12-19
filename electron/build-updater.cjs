const path = require('node:path');
const { execFileSync } = require('node:child_process');
const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const exe = path.join(__dirname, 'Updater.exe');
execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/out:' + exe,
  path.join(__dirname, 'Updater.cs')], { stdio: 'inherit' });
execFileSync(exe, ['--self-test'], { timeout: 15000 });
