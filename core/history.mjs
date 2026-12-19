import fs from 'node:fs';
import path from 'node:path';
import {getConfigDir} from './settings.mjs';
const file = () => path.join(getConfigDir(),'cleanup-history.json');
export function history() {
  if (!fs.existsSync(file())) return {bytes:0,items:0,runs:0,recent:[]};
  return JSON.parse(fs.readFileSync(file(),'utf8'));
}
export function recordCleanup(result) {
  if (result.dryRun || !result.cleanedCount) return;
  const data=history();
  const entry={time:Date.now(),bytes:result.freedBytes,items:result.cleanedCount,
    skipped:result.skippedCount,mode:result.mode};
  data.bytes+=entry.bytes;
  data.items+=entry.items;
  data.runs++;
  data.recent=[entry,...data.recent].slice(0,100);
  fs.mkdirSync(getConfigDir(),{recursive:true});
  const temp=file()+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp, JSON.stringify(data),{mode:0o600});
  fs.renameSync(temp,file());
}
