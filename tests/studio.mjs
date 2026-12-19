import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, utimes, symlink, readFile, rm, realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const base=await realpath(await mkdtemp(path.join(os.tmpdir(),'oer-studio-')));
process.env.OER_CONFIG_DIR=path.join(base,'config');
const {studioScan,studioAction}=await import('../core/studio.mjs');
const {history,recordCleanup}=await import('../core/history.mjs');
const {saveSettings}=await import('../core/settings.mjs');
try {
  const dir=path.join(base,'film'),dest=path.join(base,'backup');
  await mkdir(path.join(dir,'Media Cache'),{recursive:true});
  await mkdir(dest);
  const old=new Date(Date.now()-190*86400000);
  for(const name of ['Media Cache/f.cfa','Media Cache/test.prproj','camera.mov','Media Cache/active.pek']) {
    const file=path.join(dir,name);
    await writeFile(file,'clip');
    if (!name.includes('active')) await utimes(file,old,old);
  }
  await symlink(path.join(dir,'camera.mov'),path.join(dir,'alias.mov')).catch(e=>{if(e.code!=='EPERM') throw e;});
  const a=await studioScan({dir});
  assert.equal(a.files.length,3);
  assert.equal(a.files.filter(f=>f.cache).length,1);
  const i=a.files.findIndex(f=>f.path.endsWith('camera.mov'));
  await assert.rejects(studioAction({id:a.id,indices:[i],action:'trash'}));
  const saved=await studioAction({id:a.id,indices:[i],action:'archive',destination:dest});
  for(const root of [dir,saved.target]) assert.equal(await readFile(path.join(root,'camera.mov'),'utf8'),'clip');
  const b=await studioScan({dir});
  await writeFile(b.files[i].path,'modified');
  await assert.rejects(studioAction({id:b.id,indices:[i],action:'archive',destination:dest}));
  saveSettings({dryRunMode:true});
  const c=await studioScan({dir});
  const temp=c.files.findIndex(f=>f.cache);
  assert.ok((await studioAction({id:c.id,indices:[temp],action:'trash'})).dryRun);
  assert.equal(history().runs,0);
  recordCleanup({cleanedCount:2,freedBytes:7,mode:'trash',skippedCount:0});
  assert.equal(history().bytes,7);
  assert.equal(history().items,2);
  console.log('Studio scan, protection, archive, dry run and history passed');
} finally {await rm(base,{recursive:true,force:true});}
