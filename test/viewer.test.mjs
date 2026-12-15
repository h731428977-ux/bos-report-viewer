import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import engine from '../webviewer/cus-engine.js';
const source = readFileSync(new URL('../entry.js',import.meta.url),'utf8');
test('entry runs only in SSV and adds one same-site script',()=>{
  const scripts = [];
  const context = {
    window:{ResizeObserver:class{}}, location:{pathname:'/other'},
    document:{documentElement:{},location:{pathname:'/other'},readyState:'complete',
      addEventListener(){},querySelectorAll(){return []},createElement(){return {}},
      head:{appendChild(el){scripts.push(el.src)}}}
  };
  runInNewContext(source,context);
  assert.deepEqual(scripts,[]);
  context.location.pathname=context.document.location.pathname='/html/nds/portal/ssv/index.jsp';
  runInNewContext(source,context);
  runInNewContext(source,context);
  assert.deepEqual(scripts,['/html/nds/cxtab/webviewer/loader.js?v=1.1.1']);
});
test('numeric sizes sort before missing sizes',()=>{
  assert.deepEqual(['10','','2'].sort(engine.compareDimensionValues),['2','10','']);
});
test('arithmetic expressions respect precedence',()=>{
  assert.equal(engine.evaluateFormula('=2+3*4',{}),14);
});
test('no absolute network URLs in viewer source',()=>{
  for(const f of ['loader.js','viewer-app.js','cus-engine.js','viewer.html','viewer.css']){
    assert.doesNotMatch(readFileSync(new URL('../webviewer/'+f,import.meta.url),'utf8'),/https?:\/\//i);
  }
});
