import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import platform from './platform/index.mjs';
import {isPathProtectedForDeletion} from './security.mjs';
import {loadSettings} from './settings.mjs';
import {cleanPaths} from './cleaner.mjs';

const day = 86400000;
const scans = new Map();
const cacheDir = /^(Adobe Premiere Pro (Audio|Video) Previews(?: Files)?|Media Cache(?: Files)?|Peak Files|After Effects Disk Cache|UmutcanFX[ _-]Cache)$/i;
const safeCache = /\.(cfa|pek|ims|mcdb|aecache)$/i;
const media = /\.(mp4|mov|avi|mxf|mkv|wav|mp3|aif|aiff|zip|rar|7z|dmg|pkg|msi|prproj|aep|drp|fcpxml|psd)$/i;
function within(root, file) {
  const rel = path.relative(root, file);
  return rel !== '..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
}
async function folder(input) {
  if (!input || !path.isAbsolute(input)) throw Error('Klasör seçin.');
  const root = await fs.realpath(input);
  if (root === path.parse(root).root || root === os.homedir() || !(await fs.stat(root)).isDirectory())
    throw Error('Daha dar bir proje klasörü seçin.');
  return root;
}
const cloud = (p,st) => platform.isCloudPlaceholder(p,process.platform === 'win32' ? {forceAttrCheck:true} : st);
export async function studioScan({dir,days=90}) {
  const root = await folder(dir);
  const now = Date.now();
  const limit = [30,90,180,365].includes(Number(days)) ? Number(days) : 90;
  const files = [];
  const whitelist = loadSettings().whitelist;
  let visited=0, skipped=0;
  async function walk(base,cache=false,depth=0) {
    if (depth>20) { skipped++; return; }
    for (const e of await fs.readdir(base,{withFileTypes:true})) {
      if (++visited > 20000) return;
      if (e.name.startsWith('.') || e.isSymbolicLink() || e.name==='node_modules') continue;
      const p=path.join(base,e.name);
      try {
        if (e.isDirectory()) {
          await walk(p,cache || cacheDir.test(e.name) ||
            (/^cache$/i.test(e.name) && /^umutcanfx$/i.test(path.basename(base))),depth+1);
          continue;
        }
        if (!e.isFile()) continue;
        const candidate=cache && safeCache.test(e.name);
        if (!candidate && !media.test(e.name)) continue;
        const st=await fs.lstat(p);
        const age=Math.floor((now-st.mtimeMs)/day);
        if (age < (candidate ? 7 : limit) || !st.size || !st.isFile()) continue;
        if (candidate && (st.nlink!==1 || isPathProtectedForDeletion(p,whitelist).protected)) continue;
        if (await cloud(p,st)) { skipped++; continue; }
        files.push({path:p,bytes:st.size,mtime:st.mtimeMs,age,cache:candidate});
      } catch { skipped++; }
    }
  }
  await walk(root,cacheDir.test(path.basename(root)) ||
    (/^cache$/i.test(path.basename(root)) && /^umutcanfx$/i.test(path.basename(path.dirname(root)))));
  const id=randomUUID();
  files.sort((a,b)=>b.bytes-a.bytes);
  for (const [key,val] of scans) if (now-val.time>30*60000) scans.delete(key);
  if(scans.size>=8) scans.delete(scans.keys().next().value);
  scans.set(id,{time:now,root,files});
  return {id,root,files,skipped,limited:visited>20000};
}
async function sha(file) {
  const h=createHash('sha256');
  for await (const block of createReadStream(file)) h.update(block);
  return h.digest('hex');
}
export async function studioAction({id,indices,action,destination}) {
  const scan=scans.get(id);
  if (!scan || Date.now()-scan.time>1800000) throw Error('Yeniden tarayın.');
  if (!Array.isArray(indices) || !indices.length || !['trash','archive'].includes(action))
    throw Error('İşlem için dosya seçin.');
  const selected=[...new Set(indices)].map(i=>Number.isInteger(i) && scan.files[i]);
  if(selected.some(f=>!f || f.cache!==(action==='trash'))) throw Error('Seçim uygun değil.');
  scans.delete(id);
  async function validate(f) {
    const st=await fs.lstat(f.path);
    if(!st.isFile() || (await fs.realpath(f.path))!==f.path || !within(scan.root,f.path) ||
       st.size!==f.bytes || st.mtimeMs!==f.mtime || await cloud(f.path,st))
      throw Error('Dosya değişti veya çevrimdışı. Yeniden tarayın.');
  }
  for(const f of selected) await validate(f);
  if(action==='trash') return cleanPaths(selected.map(f=>f.path),{mode:'trash'});
  const dest=await folder(destination);
  if(within(scan.root,dest)) throw Error('Kaynak klasörün dışında bir hedef seçin.');
  const total=selected.reduce((sum,f)=>sum+f.bytes,0);
  const free=await fs.statfs(dest);
  if(free.bavail*free.bsize<total) throw Error('Hedefte yeterli boş alan yok.');
  if(loadSettings().dryRunMode) return {dryRun:true,bytes:total};
  const target=path.join(dest,'OER-'+path.basename(scan.root)+'-'+randomUUID().slice(0,8));
  const temp=target+'.partial';
  await fs.mkdir(temp,{mode:0o700});
  try {
    for(const f of selected) {
      await validate(f);
      const out=path.join(temp,path.relative(scan.root,f.path));
      await fs.mkdir(path.dirname(out),{recursive:true});
      await fs.copyFile(f.path,out,fs.constants.COPYFILE_EXCL);
      if(await sha(out)!==await sha(f.path)) throw Error('Kopya doğrulanamadı.');
      await validate(f);
    }
    await fs.rename(temp,target);
    return {target,bytes:total,count:selected.length};
  } catch(e) { throw Error(e.message+' Kaynaklar korundu. Kısmi arşiv: '+temp); }
}
