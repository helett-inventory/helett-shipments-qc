// Database tests: loads schema.sql + every patch into an in-memory Postgres (PGlite) and checks roles.
// Run: npm run test:db
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const db = new PGlite({ extensions: { pgcrypto } })

await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean);
create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create publication supabase_realtime;
grant usage on schema public,auth,storage to anon,authenticated;
alter default privileges in schema public grant all on tables to anon,authenticated;
alter default privileges in schema public grant all on sequences to anon,authenticated;
alter default privileges in schema public grant execute on functions to anon,authenticated,public;
grant all on storage.objects, storage.buckets to anon,authenticated;
grant execute on function auth.uid() to public;
insert into auth.users values ('d45ac37b-5c48-43b3-acba-fe93d7578549');
`)
const files = ['schema.sql', ...fs.readdirSync(dir).filter((f) => /^patch_\d+/.test(f)).sort()]
for (const f of files) {
  try {
    await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'))
  } catch (e) {
    console.log('APPLY FAIL', f, String(e.message).slice(0, 200))
    process.exit(2)
  }
}

const U = { inv: '1', qc: '2', wm: '3', fin: '4', mkt: '5', hel: '6' }
const roles = { inv: 'inventory', qc: 'qc', wm: 'wm', fin: 'finance', mkt: 'marketplace', hel: 'ceo' }
for (const k in U) {
  const id = U[k].repeat(8) + '-1111-1111-1111-' + U[k].repeat(12)
  U[k] = id
  await db.exec(`insert into auth.users values ('${id}'); insert into profiles(id,name,role) values ('${id}','${k}','${roles[k]}')`)
}
await db.exec(`insert into sku_map(asin,product_name,sku,fnsku) values ('B0TEST','Widget','SKU1','X00FN1')`)

async function as(who, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${U[who] || ''}',false); set role ${who === 'anon' ? 'anon' : 'authenticated'}`)
  try {
    return { ok: true, rows: (await db.query(sql, params)).rows }
  } catch (e) {
    return { ok: false, err: e.message }
  } finally {
    await db.exec('reset role')
  }
}

let failed = 0
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`)
  if (!cond) failed++
}
const shipment = (fba, warehouse = 'W') => JSON.stringify({ fba_id: fba, warehouse, box_qty_total: 2, lines: [{ asin: 'B0TEST', unit_qty: 10 }] })

// helpers cannot be called by the API
for (const who of ['anon', 'mkt', 'fin']) {
  const r = await as(who, `select _audit('shipment', null, 'forged', null, null)`)
  check(`_audit refused for ${who}`, !r.ok, JSON.stringify(r))
}
check('refresh_shipment refused for anon', !(await as('anon', `select refresh_shipment(gen_random_uuid())`)).ok)
check('no forged audit rows', (await db.query(`select count(*)::int c from audit_log where action='forged'`)).rows[0].c === 0)

// role matrix on create
for (const who of ['anon', 'fin', 'mkt', 'hel', 'wm', 'qc']) check(`create_shipment refused for ${who}`, !(await as(who, `select create_shipment($1::jsonb)`, [shipment('R' + who)])).ok)

// validation
check('blank FBA refused', !(await as('inv', `select create_shipment($1::jsonb)`, [shipment('  ')])).ok)
check('blank warehouse refused', !(await as('inv', `select create_shipment($1::jsonb)`, [shipment('BW', ' ')])).ok)
const made = await as('inv', `select create_shipment($1::jsonb) id`, [shipment('FBA1')])
check('inventory can create', made.ok, JSON.stringify(made))
const sid = made.rows[0].id
const q = async (sql) => (await db.query(sql)).rows
const iid = (await q(`select id from inspections limit 1`))[0].id
const lid = (await q(`select id from shipment_lines limit 1`))[0].id

check('update_shipment blank FBA refused', !(await as('inv', `select update_shipment('${sid}', '{"fba_id":"  "}')`)).ok)
check('submit_inspection unknown id refused', !(await as('qc', `select submit_inspection('99999999-9999-9999-9999-999999999999','{"accepted_qty":1,"rejected_qty":0,"inspected_qty":1}')`)).ok)

// view-only roles cannot read audit / scans through the API, but can still read shipments
for (const who of ['fin', 'mkt']) {
  for (const t of ['audit_log', 'scan_log', 'fnsku_checks']) {
    const r = await as(who, `select count(*)::int c from ${t}`)
    check(`${who} reads 0 rows of ${t}`, r.ok && r.rows[0].c === 0, JSON.stringify(r))
  }
  const s = await as(who, `select count(*)::int c from shipments`)
  check(`${who} still reads shipments`, s.ok && s.rows[0].c >= 1)
}
check('inventory still reads audit_log', (await as('inv', `select count(*)::int c from audit_log`)).rows[0].c > 0)

check('ceo reads the audit log', (await as('hel', `select count(*)::int c from audit_log`)).rows[0].c > 0)
check('ceo cannot edit a shipment', !(await as('hel', `select update_shipment('${sid}', '{"warehouse":"BLR4"}')`)).ok)
check('ceo cannot upload signatures', !(await as('hel', `insert into storage.objects(bucket_id,name) values ('signatures','h.png')`)).ok)

// storage upload
check('marketplace cannot upload signatures', !(await as('mkt', `insert into storage.objects(bucket_id,name) values ('signatures','x.png')`)).ok)
check('qc can upload signatures', (await as('qc', `insert into storage.objects(bucket_id,name) values ('signatures','x.png')`)).ok)

// full flow, then edit after dispatch
const checks = await q(`select id from fnsku_checks where inspection_id='${iid}'`)
for (const c of checks) await as('qc', `select scan_fnsku('${c.id}','x00fn1')`)
check('qc submits', (await as('qc', `select submit_inspection('${iid}','{"accepted_qty":8,"rejected_qty":2,"inspected_qty":10}')`)).ok)
const boxes = await q(`select id from box_label_checks where shipment_id='${sid}'`)
for (const [i, c] of boxes.entries()) await as('inv', `select scan_box_label('${c.id}','FBA1U00000${i + 1}')`)
const disp = await as('inv', `select confirm_dispatch('${sid}',$1::jsonb)`, [JSON.stringify({ boxes_sent: 2, lines: [{ line_id: lid, units: 8 }] })])
check('dispatch succeeds', disp.ok, JSON.stringify(disp))
check('change FBA ID after dispatch refused', !(await as('inv', `select update_shipment('${sid}','{"fba_id":"CHANGED"}')`)).ok)
check('boxes below sent refused', !(await as('inv', `select update_shipment('${sid}','{"box_qty_total":1}')`)).ok)
check('units below dispatched refused', !(await as('inv', `select update_line('${lid}',3,1)`)).ok)
check('box scans kept', (await q(`select count(*)::int c from box_label_checks where shipment_id='${sid}' and scanned is not null`))[0].c === 2)
check('fnsku scans kept', (await q(`select count(*)::int c from fnsku_checks where inspection_id='${iid}' and scanned is not null`))[0].c === checks.length)
check('harmless edit after dispatch allowed', (await as('inv', `select update_shipment('${sid}','{"remarks":"note"}')`)).ok)

// ---- second pass: logic fixes (patch 032)
async function mk(fba, units = 10) {
  const r = await as('inv', `select create_shipment($1::jsonb) id`, [JSON.stringify({ fba_id: fba, warehouse: 'W', box_qty_total: 2, dispatch_mode: 'ATS', lines: [{ asin: 'B0TEST', unit_qty: units }] })])
  const s = r.rows[0].id
  const l = (await q(`select id from shipment_lines where shipment_id='${s}'`))[0].id
  const i = (await q(`select id from inspections where line_id='${l}'`))[0].id
  for (const c of await q(`select id from fnsku_checks where inspection_id='${i}'`)) await as('qc', `select scan_fnsku('${c.id}','X00FN1')`)
  return { sid: s, lid: l, iid: i }
}
const ok10 = '{"accepted_qty":10,"rejected_qty":0,"inspected_qty":10}'
let m = await mk('L1')
check('negative accepted qty refused', !(await as('qc', `select submit_inspection('${m.iid}','{"accepted_qty":-5,"rejected_qty":0,"inspected_qty":10}')`)).ok)
await as('qc', `select submit_inspection('${m.iid}','${ok10}')`)
await as('inv', `select update_line('${m.lid}',12,1)`)
const rc = await as('inv', `select confirm_dispatch('${m.sid}',$1::jsonb)`, [JSON.stringify({ boxes_sent: 1, lines: [{ line_id: m.lid, units: 10 }] })])
check('dispatch refused while recheck flag is set', !rc.ok, JSON.stringify(rc))
await as('inv', `select dismiss_recheck('${m.iid}')`)
check('dispatch allowed once flag is dismissed', (await as('inv', `select confirm_dispatch('${m.sid}',$1::jsonb)`, [JSON.stringify({ boxes_sent: 1, lines: [{ line_id: m.lid, units: 10 }] })])).ok)
m = await mk('L2')
await as('qc', `select submit_inspection('${m.iid}','${ok10}')`)
await as('inv', `select confirm_dispatch('${m.sid}',$1::jsonb)`, [JSON.stringify({ boxes_sent: 1, lines: [{ line_id: m.lid, units: 4 }] })])
check('cancel a line with dispatched units refused', !(await as('inv', `select set_line_state('${m.lid}','Cancelled')`)).ok)
check('shipment not cancelled by that attempt', (await q(`select status from shipments where id='${m.sid}'`))[0].status !== 'Cancelled')
check('unknown dispatch refused', !(await as('wm', `select approve_dispatch('99999999-9999-9999-9999-999999999999')`)).ok)
check('unknown case reopen refused', !(await as('inv', `select reopen_inspection('99999999-9999-9999-9999-999999999999')`)).ok)
m = await mk('L3')
await as('inv', `select cancel_shipment('${m.sid}')`)
check('add_line to cancelled shipment refused', !(await as('inv', `select add_line('${m.sid}','B0TEST',5,1)`)).ok)
check('submit on cancelled line refused', !(await as('qc', `select submit_inspection('${m.iid}','${ok10}')`)).ok)
check('cancelled shipment stays cancelled', (await q(`select status from shipments where id='${m.sid}'`))[0].status === 'Cancelled')

// ---- receiving remark (patch 033): one overall remark per shipment
m = await mk('L4')
check('inventory saves remark', (await as('inv', `select set_receiving_remark('${m.sid}','  2 short, damaged  ')`)).ok)
check('remark stored trimmed with author', (await q(`select receiving_remark r, receiving_remark_by b from shipments where id='${m.sid}'`))[0].r === '2 short, damaged')
for (const who of ['qc', 'wm', 'fin', 'mkt', 'anon']) check(`set_receiving_remark refused for ${who}`, !(await as(who, `select set_receiving_remark('${m.sid}','x')`)).ok)
check('unknown shipment refused', !(await as('inv', `select set_receiving_remark('99999999-9999-9999-9999-999999999999','x')`)).ok)
check('remark can be cleared', (await as('inv', `select set_receiving_remark('${m.sid}','')`)).ok && (await q(`select receiving_remark r from shipments where id='${m.sid}'`))[0].r === null)
check('set_received still works (2 args)', (await as('inv', `select set_received('${m.lid}',8)`)).ok)

// ---- close receiving short (patch 034)
m = await mk('L5')
check('close before any dispatch refused', !(await as('inv', `select close_receiving('${m.lid}','Returned','x')`)).ok)
await as('qc', `select submit_inspection('${m.iid}','${ok10}')`)
await as('inv', `select confirm_dispatch('${m.sid}',$1::jsonb)`, [JSON.stringify({ boxes_sent: 2, lines: [{ line_id: m.lid, units: 10 }] })])
await as('inv', `select set_received('${m.lid}',8)`)
for (const who of ['qc', 'wm', 'fin', 'mkt', 'anon']) check(`close_receiving refused for ${who}`, !(await as(who, `select close_receiving('${m.lid}','Returned','x')`)).ok)
check('close without remark refused', !(await as('inv', `select close_receiving('${m.lid}','Returned','  ')`)).ok)
check('close with unknown type refused', !(await as('inv', `select close_receiving('${m.lid}','Lost','x')`)).ok)
check('inventory closes short', (await as('inv', `select close_receiving('${m.lid}','Returned',' labeling ')`)).ok)
const cl = async () => (await q(`select received_qty r, receive_short_qty s, receive_short_type t, receive_short_reason w from shipment_lines where id='${m.lid}'`))[0]
const c1 = await cl()
check('short qty computed, received untouched', c1.r === 8 && c1.s === 2 && c1.t === 'Returned' && c1.w === 'labeling', JSON.stringify(c1))
await as('inv', `select set_received('${m.lid}',8)`)
check('same quantity keeps closure', (await cl()).s === 2)
await as('inv', `select set_received('${m.lid}',9)`)
check('changed quantity clears closure', (await cl()).t === null)
await as('inv', `select close_receiving('${m.lid}','Cut short','y')`)
check('line can be reopened', (await as('inv', `select close_receiving('${m.lid}',null)`)).ok && (await cl()).s === null)
await as('inv', `select set_received('${m.lid}',10)`)
check('close refused when all received', !(await as('inv', `select close_receiving('${m.lid}','Returned','x')`)).ok)

// ---- audit fixes (patch 036)
const stranger = '99999999-1111-1111-1111-999999999999'
U.stranger = stranger
await db.exec(`insert into auth.users values ('${stranger}')`)
for (const t of ['shipments', 'shipment_lines', 'inspections', 'dispatches', 'profiles', 'audit_log', 'sku_map']) {
  const r = await as('stranger', `select count(*)::int c from ${t}`)
  check(`login without a profile reads 0 rows of ${t}`, r.ok && r.rows[0].c === 0, JSON.stringify(r))
}
const status = async (x) => (await q(`select s.status ship, l.status line from shipments s join shipment_lines l on l.shipment_id=s.id where l.id='${x.lid}'`))[0]
const send = (x, units) => as('inv', `select confirm_dispatch('${x.sid}',$1::jsonb)`, [JSON.stringify({ boxes_sent: 1, lines: [{ line_id: x.lid, units }] })])
const approve = (x) => as('wm', `select approve_dispatch((select id from dispatches where shipment_id='${x.sid}'))`)
m = await mk('L6')
await as('qc', `select submit_inspection('${m.iid}','${ok10}')`)
await send(m, 6)
await approve(m)
await as('inv', `select update_line('${m.lid}',6,1)`)
check('quantity cut to dispatched closes the line', (await status(m)).line === 'Closed' && (await status(m)).ship === 'Closed', JSON.stringify(await status(m)))
await as('inv', `select update_line('${m.lid}',9,1)`)
check('quantity raised reopens the line', (await status(m)).line === 'Partially Dispatched' && (await status(m)).ship === 'Partially Dispatched', JSON.stringify(await status(m)))
check('the extra units can be dispatched', (await send(m, 3)).ok)

console.log(failed ? `\n${failed} FAILED` : '\nAll passed')
process.exit(failed ? 1 : 0)
