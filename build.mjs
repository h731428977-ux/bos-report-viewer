import {readFileSync, writeFileSync, mkdirSync, copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(dirname(fileURLToPath(import.meta.url)));
const dest = 'dist/bos-report-viewer';
const assets = [];
function copy(source, name = source) {
  const target = dest + '/' + name;
  mkdirSync(dirname(target), {recursive:true});
  copyFileSync(source, target);
  if (name.startsWith('webviewer/')) {
    assets.push(createHash('sha256').update(readFileSync(target)).digest('hex') + ' ' + name);
  }
}
for (const name of ['setup.cmd','deploy.ps1','entry.js','README.md']) copy(name);
for (const name of ['viewer.html','viewer.css','cus-engine.js','viewer-app.js','loader.js']) copy('webviewer/'+name);
for (const [dir, files] of Object.entries({
  '7z-wasm':['7zz.umd.js','7zz.wasm'],
  'sql.js/dist':['sql-wasm.js','sql-wasm.wasm'],
  'xlsx/dist':['xlsx.full.min.js']
})) {
  for(const file of files) copy('node_modules/'+dir+'/'+file,'webviewer/vendor/'+file);
}
for (const name of ['7z-wasm/License.txt','7z-wasm/unRarLicense.txt','sql.js/LICENSE','xlsx/LICENSE']) {
  copy('node_modules/'+name, 'licenses/'+name);
}
writeFileSync(dest+'/assets.txt',assets.sort().join('\n')+'\n');
console.log(dest, assets.length, 'assets');
