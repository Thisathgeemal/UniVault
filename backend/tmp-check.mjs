import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const db = new PGlite();
const sqlText = readFileSync(process.argv[2], 'utf8');
// only the two functions
const fns = sqlText.split('CREATE TABLE verification_results')[0].split('\n').filter(l=>!l.startsWith('--')).join('\n');
await db.exec(fns);
const ok = (s, st='passed', extra={}) => ({ id: s, status: st, reasonCode: st==='failed'?'invalid_signature':null, subChecks:[{id:'algorithm',status:st,reasonCode:null}], ...extra });
const ids=['issuer_signature','credential_integrity','holder_binding','revocation_status','policy'];
const cases = {
  allPassed: ids.map(i=>ok(i)),
  oneFailed: ids.map((i,n)=>ok(i,n===2?'failed':'passed')),
  four: ids.slice(0,4).map(i=>ok(i)),
  dup: [...ids.slice(0,4), 'policy'].map((i,n)=>ok(n===4?'issuer_signature':i)),
  extraKey: ids.map((i,n)=>ok(i,'passed', n===0?{value:'Nimal'}:{})),
  subExtra: ids.map((i,n)=>n===0?{...ok(i), subChecks:[{id:'a1',status:'passed',reasonCode:null,claim:'x'}]}:ok(i)),
  badReason: ids.map((i,n)=>n===0?{...ok(i,'failed'), reasonCode:'Nimal Perera'}:ok(i)),
  badStatus: ids.map((i,n)=>n===0?{...ok(i), status:'ok'}:ok(i)),
  badId: ids.map((i,n)=>n===0?ok('other'):ok(i)),
  notChecked: ids.map((i,n)=>ok(i,n===4?'not_checked':'passed')),
};
for (const [name, c] of Object.entries(cases)) {
  const r = await db.query('select verification_checks_valid($1::jsonb) v, verification_checks_all_passed($1::jsonb) p', [JSON.stringify(c)]);
  console.log(name, JSON.stringify(r.rows[0]));
}
