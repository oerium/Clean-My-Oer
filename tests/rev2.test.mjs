import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchApi} from '../core/server.mjs';
import {saveSettings,loadSettings} from '../core/settings.mjs';
import {isPathProtectedForDeletion} from '../core/security.mjs';
import {mkdtemp,writeFile,readFile,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const tmp=await mkdtemp(path.join(os.tmpdir(),'clean-rev2-'));
process.env.OER_CONFIG_DIR=tmp;
process.env.OER_LOG_DIR=tmp;
test('legacy preferences',()=>{
  saveSettings({scheduler:{enabled:true},deleteMode:'permanent',dryRunMode:true});
  saveSettings({language:'tr'});
  const s=loadSettings();
  assert.equal(s.scheduler,undefined);assert.equal(s.deleteMode,'trash');assert.equal(s.dryRunMode,true);
});
test('removed commands',async()=>{
  for(const key of ['POST /api/shred','GET /api/scan/mail','POST /api/trash/empty'])await assert.rejects(dispatchApi(key));
});
test('simulation overrides request',async()=>{
  const file=path.join(tmp,'sample.tmp');
  await writeFile(file,'sentinel');
  const r=await dispatchApi('POST /api/clean',{paths:[file],mode:'permanent',dryRun:false});
  assert.equal(r.mode,'trash');assert.ok(r.dryRun);assert.equal(await readFile(file,'utf8'),'sentinel');
});
test('project and model protection',async()=>{
  for(const name of ['Mail Downloads/demo.png','Models/test.bin','x.cube','x.prproj','x.safetensors'])assert.ok(isPathProtectedForDeletion(path.join(tmp,name)).protected,name);
  const dir=path.join(tmp,'cache');await mkdir(dir);await writeFile(path.join(dir,'x.cube'),'lut');
  const result=await dispatchApi('POST /api/clean',{paths:[dir],dryRun:true});
  assert.equal(result.cleanedCount,0);
});
test('render disk summary',async()=>{
  const r=await dispatchApi('POST /api/review',{view:'preflight',dir:tmp});
  assert.ok(r.rows[0][0].bytes>0);
});
