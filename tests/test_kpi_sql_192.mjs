import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=file=>fs.readFileSync(file,'utf8');
const migrations='supabase/migrations/';
function source(suffix) {
  const files=fs.readdirSync(migrations).filter(x=>x.endsWith('_'+suffix+'.sql'));
  assert.equal(files.length,1);
  return read(migrations+files[0]).replaceAll('now()', 'custom_u_production.fixture_now()');
}
const reporting=['staff_reporting_184','reporting_actions_184','report_calendar_187','report_submission_187'].map(source).join('\n');
const script=read('tests/kpi192/contract.sql')
 .replace('-- INSTALL REPORTING HERE',()=>reporting)
 .replace('-- INSTALL KPI HERE',()=>source('quarterly_kpis_192'));
const db=new PGlite();
try {
 await db.exec(script);
 console.log('PASS scoped module deadlines, legacy rules, role weights, upper bounds and review workflow.');
} finally { await db.close(); }
