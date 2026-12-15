import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import XLSX from 'xlsx';
import engine from '../webviewer/cus-engine.js';

const SQL = await initSqlJs();
function fixture(n) {
  const db = new SQL.Database();
  db.run("CREATE TABLE ad_cxtab_data (B0 TEXT, S0 INTEGER)");
  db.run("WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i < ?) " +
    "INSERT INTO ad_cxtab_data SELECT CASE WHEN i%2=0 THEN '001' ELSE '002' END, i FROM seq WHERE i<=?", [n,n]);
  const dim = {col:'B0', label:'分组', isactive:true};
  return {_db:db, dims:[dim], dimMap:{B0:dim}, facts:[{col:'S0',label:'序号',isactive:true}]};
}
function roundtrip(result) {
  const data = XLSX.write(result.workbook,{bookType:'xlsx',type:'buffer',compression:true});
  const wb = XLSX.read(data,{type:'buffer',dense:true});
  return XLSX.utils.sheet_to_json(wb.Sheets['原始明细'],{header:1});
}
for (const n of [0,1999,2000,2001,50000,50001]) {
  test('Excel round trip: '+n+' rows without gaps or duplicates', async t=>{
    const report=fixture(n);
    t.after(()=>report._db.close());
    const result=await engine.buildRawWorkbook(report,{},XLSX);
    const rows=roundtrip(result);
    assert.deepEqual(rows[0],['分组','序号']);
    assert.equal(rows.length,n+1);
    for(let i=1;i<=n;i++) assert.equal(rows[i][1],i);
  });
}
test('filters, keyword, descending sort and browsing page limit', async t=>{
  const report=fixture(5002);
  t.after(()=>report._db.close());
  const opts={filters:{B0:['001']},search:'01',sortCol:'S0',sortDir:'desc',pageSize:50000};
  assert.equal(engine.queryRawPage(report,opts).rows.length,2000);
  const rows=roundtrip(await engine.buildRawWorkbook(report,opts,XLSX));
  assert.equal(rows.length,2502);
  for(let i=1;i<rows.length;i++) assert.deepEqual(rows[i],['001',5004-2*i]);
  assert.equal((await engine.buildRawWorkbook(report,{...opts,search:'02'},XLSX)).totalRows,0);
});
test('interrupted export frees cursor and can be retried', async t=>{
  const report=fixture(2001);
  t.after(()=>report._db.close());
  await assert.rejects(engine.buildRawWorkbook(report,{},XLSX,()=>{throw Error('cancel');}),/cancel/);
  assert.equal((await engine.buildRawWorkbook(report,{},XLSX)).totalRows,2001);
});
test('split at Excel sheet capacity and repeat header', {skip:!process.env.TEST_LARGE_XLSX}, async t=>{
  const report=fixture(1048576);
  report.dims=[];
  t.after(()=>report._db.close());
  const {workbook}=await engine.buildRawWorkbook(report,{},XLSX);
  assert.deepEqual(workbook.SheetNames,['原始明细','原始明细_2']);
  assert.equal(workbook.Sheets['原始明细'][1048575][0].v,1048575);
  assert.equal(workbook.Sheets['原始明细_2'][0][0].v,'序号');
  assert.equal(workbook.Sheets['原始明细_2'][1][0].v,1048576);
});
