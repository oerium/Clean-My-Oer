import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';

const exec=promisify(execFile);
let inflight;
export function processLoad() {
  if (!inflight) inflight=sample().finally(()=>{inflight=null;});
  return inflight;
}
async function sample() {
  const win=process.platform==='win32';
  const command=win?'powershell.exe':'/bin/ps';
  const args=win?['-NoProfile','-NonInteractive','-Command',`
    $before=@{}
    foreach($p in Get-Process){ $before[$p.Id]=$p.CPU }
    $timer=[Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Milliseconds 900
    $elapsed=$timer.Elapsed.TotalSeconds
    foreach($p in Get-Process){
      if($p.Id -gt 0 -and $before.ContainsKey($p.Id) -and $null -ne $before[$p.Id]){
        $cpu=100*($p.CPU-$before[$p.Id])/$elapsed
        if($cpu -gt 0){$cpu.ToString('F2',[cultureinfo]::InvariantCulture)+' '+$p.ProcessName}
      }
    }`]:['-A','-o','%cpu=,comm='];
  const {stdout}=await exec(command,args,{windowsHide:true,timeout:6500,maxBuffer:4096*1024});
  const cores=Math.max(os.cpus().length,1);
  const sums=new Map();
  for(const line of stdout.split(/\r?\n/)){
    const match=line.trim().match(/^([0-9.,]+)\s+(.+)$/);
    if(!match)continue;
    const cpu=Number(match[1].replace(',','.'))/cores;
    const name=path.basename(match[2]).trim();
    if(cpu>0 && name) sums.set(name,(sums.get(name)||0)+cpu);
  }
  return {time:Date.now(),items:[...sums].sort((a,b)=>b[1]-a[1]).slice(0,8)};
}
