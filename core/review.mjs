import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {measurePath} from './scanners.mjs';
const execute=promisify(execFile);
export async function review({view,dir}) {
  if(view==='ai'){
    const rows=[];
    const inaccessible=[];
    for(const app of ['ChatGPT','Claude','Cursor','LM Studio','com.openai.chat','com.google.GeminiMacOS']){
      for(const part of ['Cache','GPUCache','Code Cache']){
        const folder=path.join(os.homedir(),'Library','Application Support',app,part);
        try {
          if(await fs.realpath(folder)!==folder)continue;
          const data=await measurePath(folder);
          rows.push([{name:app+' · '+part+(data.truncated?' (kısmi)':''),bytes:data.bytes}]);
        } catch(e){
          if(e.code==='ENOENT') continue;
          if(e.code==='EPERM'||e.code==='EACCES'){inaccessible.push({name:app+' · '+part,path:folder,code:e.code});continue;}
          throw e;
        }
      }
    }
    const note=rows.length
      ? ('Yalnızca ölçüm · silme kapalı'+(inaccessible.length?` (${inaccessible.length} klasöre erişim izni yok)`:''))
      : (inaccessible.length?`${inaccessible.length} AI önbellek klasörüne erişim izni yok · silme kapalı`:'Desteklenen geçici klasör bulunamadı.');
    return {rows,inaccessible,note};
  }
  if(!dir||!path.isAbsolute(dir)||!(await fs.lstat(dir)).isDirectory())throw Error('Yerel bir klasör seçin.');
  if(view==='preflight'){
    const stat=await fs.statfs(dir);
    return {rows:[[{name:dir,bytes:stat.bavail*stat.bsize}]],note:'Kullanılabilir alan'};
  }
  if(view!=='photos')throw Error('Geçersiz inceleme');
  const helper=fileURLToPath(new URL('../../bin/PhotoReview',import.meta.url));
  const {stdout}=await execute(helper,[dir],{timeout:60000,maxBuffer:16*1024*1024});
  const rows=JSON.parse(stdout);
  return {rows,note:rows.length+' olası eşleşme · en fazla 12 çift · alt klasörler hariç'};
}

export async function requireIdleEditor(){
  if(process.platform!=='darwin')return;
  const {stdout}=await execute('/bin/ps',['-axo','comm='],{timeout:4000});
  if(/Premiere Pro|After Effects|Media Encoder|aerender|DaVinci Resolve|\/Resolve$|Final Cut Pro|\/ffmpeg$|CapCut/i.test(stdout) || /\/(ffmpeg|Resolve)$/im.test(stdout))
    throw Error('Kurgu veya render uygulaması açık. Temizlik için önce uygulamayı kapatın.');
}
