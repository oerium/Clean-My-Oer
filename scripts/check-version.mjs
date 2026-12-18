// F-18: version.json, package.json ve (varsa) git etiketi aynı sürümü göstermeli
import fs from 'node:fs';

const v = JSON.parse(fs.readFileSync('version.json', 'utf8')).version;
const p = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const tag = (process.env.GITHUB_REF_NAME || process.argv[2] || '').replace(/^v/i, '');
const errors = [];
if (v !== p) errors.push(`version.json (${v}) ile package.json (${p}) farklı`);
if (tag && process.env.GITHUB_REF_TYPE !== 'branch' && tag !== v) errors.push(`Etiket (v${tag}) ile version.json (${v}) farklı`);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`Sürüm tutarlı: ${v}${tag ? ` (etiket v${tag})` : ''}`);
