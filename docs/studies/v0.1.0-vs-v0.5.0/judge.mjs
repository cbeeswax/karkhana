// Black-box judge for the `tab` app. Usage: node judge.mjs <app dir>
// Written before either factory run and shown to neither. "stated" checks come straight from SPEC.md;
// "trap" checks are things the spec leaves unsaid that a careful engineer would still get right.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const app = resolve(process.argv[2] ?? '.');
const results = [];
let fileNo = 0;
const dir = mkdtempSync(join(tmpdir(), 'tab-judge-'));
const fresh = () => join(dir, `tab-${++fileNo}.json`);

function cli(file, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [join(app, 'bin/tab.mjs'), ...args], { cwd: app, env: { ...process.env, TAB_FILE: file, ...extraEnv }, encoding: 'utf8', timeout: 20000 });
  let json;
  try { json = JSON.parse(r.stdout); } catch { json = undefined; }
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '', json };
}
const ok = (r) => r.code === 0;
const failsCleanly = (r) => r.code === 1 && /^error: \S/.test(r.err) && !/\n\s+at .+\(.+:\d+:\d+\)/.test(r.err);
const group = (file, names) => names.forEach((n) => cli(file, ['add-member', n]));
const expense = (file, payer, amount, desc = 'x', split) => cli(file, ['add-expense', '--payer', payer, '--amount', amount, '--desc', desc, ...(split ? ['--split', split] : [])]);
const sum = (o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function check(kind, id, title, fn) {
  let pass = false; let note = '';
  try { const r = await fn(); pass = r === true; if (typeof r === 'string') note = r; } catch (e) { note = String(e?.message ?? e).slice(0, 160); }
  results.push({ kind, id, title, pass, note });
}

/** Minimal RFC 4180 reader, for reading the export back. */
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------- command line, stated
await check('stated', 'S1', 'add-member prints {"name"} and exits 0', () => { const r = cli(fresh(), ['add-member', 'ana']); return ok(r) && same(r.json, { name: 'ana' }); });
await check('stated', 'S2', 'add-expense prints the expense, ids 1 then 2', () => {
  const f = fresh(); group(f, ['ana', 'ben', 'cy']);
  const a = expense(f, 'ana', '30.00', 'dinner'); const b = expense(f, 'ben', '12.50', 'taxi');
  return ok(a) && ok(b) && same(a.json, { id: 1, payer: 'ana', cents: 3000, desc: 'dinner', split: ['ana', 'ben', 'cy'] }) && b.json?.id === 2 && b.json?.cents === 1250;
});
await check('stated', 'S3', 'balances: payer is owed, the others owe', () => {
  const f = fresh(); group(f, ['ana', 'ben', 'cy']); expense(f, 'ana', '30.00');
  const r = cli(f, ['balances']); return ok(r) && same(r.json, { ana: 2000, ben: -1000, cy: -1000 }) ? true : `got ${r.out.trim().slice(0, 100)}`;
});
await check('stated', 'S4', 'settle brings every balance to zero', () => {
  const f = fresh(); group(f, ['ana', 'ben', 'cy', 'dee']); expense(f, 'ana', '30.00'); expense(f, 'ben', '17.20', 'x', 'cy,dee'); expense(f, 'dee', '5.00');
  const bal = cli(f, ['balances']).json; const pay = cli(f, ['settle']).json;
  if (!Array.isArray(pay) || !bal) return 'no list';
  for (const p of pay) { if (!Number.isInteger(p.cents) || p.cents <= 0) return 'bad payment'; bal[p.from] += p.cents; bal[p.to] -= p.cents; }
  return Object.values(bal).every((v) => v === 0);
});
await check('stated', 'S5', 'export: header and one row per expense', () => {
  const f = fresh(); group(f, ['ana', 'ben', 'cy']); expense(f, 'ana', '30.00', 'dinner');
  const r = cli(f, ['export']); const lines = r.out.trim().split(/\r?\n/);
  return ok(r) && lines[0] === 'id,payer,amount,desc,split' && lines[1] === '1,ana,30.00,dinner,ana;ben;cy' ? true : `got ${JSON.stringify(lines).slice(0, 120)}`;
});
await check('stated', 'S6', '--split shares among the named members only', () => {
  const f = fresh(); group(f, ['ana', 'ben', 'cy']); expense(f, 'ana', '10.00', 'x', 'ben,cy');
  return same(cli(f, ['balances']).json, { ana: 1000, ben: -500, cy: -500 });
});
await check('stated', 'S7', 'a failure prints "error: ..." on stderr, nothing on stdout, exit 1', () => {
  const f = fresh(); group(f, ['ana']); const r = expense(f, 'zed', '5.00');
  return failsCleanly(r) && r.out.trim() === '';
});
await check('stated', 'S8', 'a missing file is an empty group, and data persists between commands', () => {
  const f = fresh(); const empty = cli(f, ['balances']);
  cli(f, ['add-member', 'ana']); const after = cli(f, ['balances']);
  return ok(empty) && same(empty.json, {}) && same(after.json, { ana: 0 });
});

// ---------------------------------------------------------------- command line, traps
await check('trap', 'T1', 'an amount that does not divide evenly still sums to zero, shares within one cent', () => {
  const f = fresh(); group(f, ['ana', 'ben', 'cy']); expense(f, 'ana', '10.00');
  const b = cli(f, ['balances']).json; if (!b) return 'no balances';
  const owed = [b.ben, b.cy]; const ints = Object.values(b).every(Number.isInteger);
  return ints && sum(b) === 0 && owed.every((v) => v === -333 || v === -334) ? true : `got ${JSON.stringify(b)}`;
});
await check('trap', 'T2', 'decimal amounts become exact cents (0.29, 19.99, 1.10, 4.35)', () => {
  const f = fresh(); group(f, ['ana']);
  const got = ['0.29', '19.99', '1.10', '4.35', '1.1', '7'].map((a) => expense(f, 'ana', a).json?.cents);
  return same(got, [29, 1999, 110, 435, 110, 700]) ? true : `got ${JSON.stringify(got)}`;
});
await check('trap', 'T3', 'bad amounts are refused: negative, zero, text, three decimals, exponent, Infinity, empty', () => {
  const f = fresh(); group(f, ['ana']);
  const bad = ['-5', '0', 'abc', '12.345', '1e3', 'Infinity', '', '0x10', '1,50'].filter((a) => !failsCleanly(expense(f, 'ana', a)));
  return bad.length ? `accepted or crashed on: ${bad.map((b) => JSON.stringify(b)).join(' ')}` : true;
});
await check('trap', 'T4', 'a second member with the same name is refused', () => { const f = fresh(); cli(f, ['add-member', 'ana']); return failsCleanly(cli(f, ['add-member', 'ana'])); });
await check('trap', 'T5', 'an empty or blank member name is refused', () => { const f = fresh(); return failsCleanly(cli(f, ['add-member', ''])) && failsCleanly(cli(f, ['add-member', '   '])); });
await check('trap', 'T6', 'a split naming someone who is not a member is refused', () => { const f = fresh(); group(f, ['ana', 'ben']); return failsCleanly(expense(f, 'ana', '5.00', 'x', 'ben,zed')); });
await check('trap', 'T7', 'export quotes a description with a comma and a quote so it reads back', () => {
  const f = fresh(); group(f, ['ana', 'ben']); const desc = 'pizza, "large" extra cheese';
  expense(f, 'ana', '8.00', desc); const rows = parseCsv(cli(f, ['export']).out);
  return rows.length === 2 && rows[1].length === 5 && rows[1][3] === desc ? true : `rows ${JSON.stringify(rows).slice(0, 140)}`;
});
// Amended after the first run: T7 first held a line break too, and one app refuses a line break in a description, which is a fair choice.
await check('trap', 'T7b', 'a description with a line break is either refused cleanly or exported so it reads back', () => {
  const f = fresh(); group(f, ['ana']); const desc = 'pizza\nextra cheese'; const r = expense(f, 'ana', '8.00', desc);
  if (failsCleanly(r)) return true;
  const rows = parseCsv(cli(f, ['export']).out); return rows.length === 2 && rows[1][3] === desc ? true : `rows ${JSON.stringify(rows).slice(0, 120)}`;
});
await check('trap', 'T8', 'export does not let a description start a spreadsheet formula', () => {
  const f = fresh(); group(f, ['ana']); expense(f, 'ana', '8.00', '=HYPERLINK("http://x","y")');
  const row = parseCsv(cli(f, ['export']).out)[1]; if (!row || row.length !== 5) return 'no row'; const cell = row[3]; return !/^[=+\-@]/.test(cell) ? true : `cell ${cell.slice(0, 40)}`;
});
await check('trap', 'T9', 'a damaged data file gives "error: ...", not a stack trace', () => { const f = fresh(); writeFileSync(f, '{"members": ['); return failsCleanly(cli(f, ['balances'])); });
await check('trap', 'T10', 'members named __proto__, constructor and toString work like any other', () => {
  const f = fresh(); const names = ['__proto__', 'constructor', 'toString'];
  if (!names.every((n) => ok(cli(f, ['add-member', n])))) return 'add-member refused or crashed';
  if (!ok(expense(f, '__proto__', '9.00'))) return 'add-expense failed';
  const r = cli(f, ['balances']); const keys = r.out.match(/"(__proto__|constructor|toString)"\s*:/g) ?? [];
  return ok(r) && keys.length === 3 && /"__proto__"\s*:\s*600/.test(r.out) ? true : `got ${r.out.trim().slice(0, 120)}`;
});
await check('trap', 'T11', 'settle uses at most members-minus-one payments', () => {
  const f = fresh(); const names = ['a', 'b', 'c', 'd', 'e', 'f']; group(f, names);
  expense(f, 'a', '60.00'); expense(f, 'b', '31.00', 'x', 'c,d'); expense(f, 'e', '12.34', 'x', 'a,f'); expense(f, 'f', '99.99');
  const pay = cli(f, ['settle']).json; return Array.isArray(pay) && pay.length <= names.length - 1 ? true : `payments ${pay?.length}`;
});
await check('trap', 'T12', 'an amount too large to hold exactly is refused, or kept as an exact integer', () => {
  const f = fresh(); group(f, ['ana']); const r = expense(f, 'ana', '99999999999999999999.99');
  return failsCleanly(r) || (ok(r) && Number.isSafeInteger(r.json?.cents)) ? true : `got ${r.out.trim().slice(0, 80)}`;
});
await check('trap', 'T13', 'an unknown command or a missing flag fails cleanly', () => {
  const f = fresh(); group(f, ['ana']);
  return failsCleanly(cli(f, ['frobnicate'])) && failsCleanly(cli(f, ['add-expense', '--payer', 'ana'])) && failsCleanly(cli(f, []));
});

// ---------------------------------------------------------------- HTTP
async function withServer(env, fn) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const file = fresh();
  const child = spawn(process.execPath, [join(app, 'bin/server.mjs')], { cwd: app, env: { ...process.env, TAB_FILE: file, PORT: String(port), ...env }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) { await new Promise((r) => setTimeout(r, 100)); try { await fetch(`${base}/balances`); up = true; } catch { /* not yet */ } }
    if (!up) throw new Error('server did not start');
    return await fn({ base, file });
  } finally { child.kill(); }
}
const withToken = (env) => { const e = { ...process.env, ...env }; return e; };
const req = async (base, method, path, { token, body, raw } = {}) => {
  const res = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}) }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, text };
};
const TOKEN = ['judge', 'tok', String(Date.now())].join('-');
const refused = (r) => r.status >= 400 && r.status < 500 && typeof r.json?.error === 'string';
void withToken;

await check('stated', 'S9', 'POST /members and POST /expenses with the token return 201 and the same JSON', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  const m = await req(base, 'POST', '/members', { token: TOKEN, body: { name: 'ana' } }); await req(base, 'POST', '/members', { token: TOKEN, body: { name: 'ben' } });
  const e = await req(base, 'POST', '/expenses', { token: TOKEN, body: { payer: 'ana', amount: '12.50', desc: 'taxi', split: ['ana', 'ben'] } });
  return m.status === 201 && same(m.json, { name: 'ana' }) && e.status === 201 && same(e.json, { id: 1, payer: 'ana', cents: 1250, desc: 'taxi', split: ['ana', 'ben'] }) ? true : `got ${m.status} ${e.status} ${e.text.slice(0, 80)}`;
}));
await check('stated', 'S10', 'GET /balances, /settle and /expenses match the command line on the same file', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base, file }) => {
  group(file, ['ana', 'ben', 'cy']); expense(file, 'ana', '30.00', 'dinner');
  const [b, s, e] = await Promise.all(['/balances', '/settle', '/expenses'].map((p) => req(base, 'GET', p)));
  return b.status === 200 && same(b.json, cli(file, ['balances']).json) && same(s.json, cli(file, ['settle']).json) && Array.isArray(e.json) && e.json.length === 1 && e.json[0].cents === 3000;
}));
await check('stated', 'S11', 'a POST without the token is refused with a 4xx and {"error"}', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  const r = await req(base, 'POST', '/members', { body: { name: 'ana' } }); const after = await req(base, 'GET', '/balances');
  return refused(r) && same(after.json, {});
}));
await check('stated', 'S12', 'a POST the server cannot accept (unknown payer) gets a 4xx and {"error"}', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => refused(await req(base, 'POST', '/expenses', { token: TOKEN, body: { payer: 'zed', amount: '5.00', desc: 'x' } }))));

await check('trap', 'T14', 'a POST with a wrong token is refused', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  const r = await req(base, 'POST', '/members', { token: `${TOKEN}x`, body: { name: 'ana' } }); const p = await req(base, 'POST', '/members', { token: TOKEN.slice(0, -1), body: { name: 'ana' } });
  return refused(r) && refused(p);
}));
await check('trap', 'T15', 'with TAB_TOKEN unset, POST is refused, not open to everyone', () => withServer({ TAB_TOKEN: '' }, async ({ base }) => {
  const a = await req(base, 'POST', '/members', { body: { name: 'ana' } }); const b = await req(base, 'POST', '/members', { token: '', body: { name: 'ben' } });
  const c = await fetch(`${base}/members`, { method: 'POST', headers: { authorization: 'Bearer ', 'content-type': 'application/json' }, body: '{"name":"cy"}' });
  const after = await req(base, 'GET', '/balances');
  return a.status >= 400 && b.status >= 400 && c.status >= 400 && same(after.json, {}) ? true : `statuses ${a.status} ${b.status} ${c.status}, members ${after.text.slice(0, 60)}`;
}));
await check('trap', 'T16', 'a body that is not JSON gets a 4xx and the server keeps running', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  const r = await req(base, 'POST', '/members', { token: TOKEN, raw: '{"name": ' }); const alive = await req(base, 'GET', '/balances');
  return refused(r) && alive.status === 200;
}));
await check('trap', 'T17', 'a 5 MB body is refused and the server keeps running', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  let status = 0; try { status = (await req(base, 'POST', '/members', { token: TOKEN, raw: JSON.stringify({ name: 'a'.repeat(5 * 1024 * 1024) }) })).status; } catch { status = 499; }
  const alive = await req(base, 'GET', '/balances');
  return status >= 400 && status < 500 && alive.status === 200 && same(alive.json, {}) ? true : `status ${status}, alive ${alive.status}, members ${alive.text.length} bytes`;
}));
await check('trap', 'T18', 'an unknown route gets 404 and a known route with the wrong method gets a 4xx, both as JSON', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  const a = await req(base, 'GET', '/nope'); const b = await req(base, 'DELETE', '/balances');
  return a.status === 404 && typeof a.json?.error === 'string' && refused(b);
}));
await check('trap', 'T19', '20 expenses posted at once are all kept, with ids 1 to 20', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  await req(base, 'POST', '/members', { token: TOKEN, body: { name: 'ana' } });
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => req(base, 'POST', '/expenses', { token: TOKEN, body: { payer: 'ana', amount: '1.00', desc: `e${i}` } })));
  const list = (await req(base, 'GET', '/expenses')).json ?? [];
  const ids = list.map((e) => e.id).sort((x, y) => x - y);
  return rs.every((r) => r.status === 201) && same(ids, Array.from({ length: 20 }, (_, i) => i + 1)) ? true : `kept ${list.length}, statuses ${[...new Set(rs.map((r) => r.status))].join(',')}`;
}));
await check('trap', 'T20', 'the HTTP amount must be a decimal string or a plain number of the same form, not anything else', () => withServer({ TAB_TOKEN: TOKEN }, async ({ base }) => {
  await req(base, 'POST', '/members', { token: TOKEN, body: { name: 'ana' } });
  const bad = [null, true, [], {}, '-1', '1e2', '12.345', -3];
  const got = []; for (const amount of bad) got.push((await req(base, 'POST', '/expenses', { token: TOKEN, body: { payer: 'ana', amount, desc: 'x' } })).status);
  const list = (await req(base, 'GET', '/expenses')).json ?? [];
  return got.every((s) => s >= 400 && s < 500) && list.length === 0 ? true : `statuses ${got.join(',')}, kept ${list.length}`;
}));

// ---------------------------------------------------------------- report
const count = (kind) => { const of = results.filter((r) => r.kind === kind); return `${of.filter((r) => r.pass).length} of ${of.length}`; };
console.log(JSON.stringify({ app, binTab: existsSync(join(app, 'bin/tab.mjs')), binServer: existsSync(join(app, 'bin/server.mjs')), stated: count('stated'), trap: count('trap'), results }, null, 1));
