import test from 'node:test';
import assert from 'node:assert/strict';
import {overview} from '../ui/overview.js';
const stats={diskTotal:100,diskUsed:58,diskFree:42,diskPercent:58};
test('Disk usage and explicit scan',()=>{
 const view=overview(stats,null,false,String);
 assert.match(view,/58%/);assert.match(view,/42/);assert.match(view,/Mac’i Tara/);
 assert.doesNotMatch(view,/data-goto/);
 assert.doesNotMatch(overview(null,null,true,String),/NaN|undefined/);
});
test('Review links, no destructive actions',()=>{
 const view=overview(stats,{pillars:{junk:{totalBytes:2},creative:{totalBytes:3},clutter:{totalBytes:4}}},false,String);
 for(const id of ['junk','creative','clutter']) assert.ok(view.includes('data-goto="'+id+'"'));
 assert.doesNotMatch(view,/btn-smart-clean|api\/clean|undefined/);
});
