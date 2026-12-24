// Tests of the claims table, factory/lib/core/claims.mts (#530 part 1): it covers what agents can claim, and every
// check it names exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as core from '../factory/lib/core.mts';
import type { Claim } from '../factory/lib/core/claims.mts';

const { CLAIMS, CLAIM_STATUSES, claimCounts } = core;
const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(`${root}/${path}`, 'utf8').replace(/\r\n/g, '\n');

/** The tokens of every `RESULT:` format in `text`: a bare word (`built`) or the key of a `key=<...>` field. */
function resultTokens(text: string): string[] {
  const formats = [...text.matchAll(/RESULT: ([^`\n]+)/g)].map((m) => m[1] ?? '');
  return [...new Set(formats.flatMap((f) => [...f.replace(/"[^"]*"/g, '""').matchAll(/(?:^|\s)([a-z][a-z-]*)(?==|\s|$)/g)].map((m) => m[1] ?? '')))].sort();
}

/** The table's name for the agent in `file`: every reviewer is `reviewer`. */
const agentOf = (file: string): string => {
  const name = file.replace(/^factory-/, '').replace(/\.md$/, '');
  return name.startsWith('reviewer-') ? 'reviewer' : name;
};

const covers = (claims: readonly Claim[], agent: string, token: string): boolean =>
  claims.some((c) => c.result === token && (c.agent === agent || c.agent === 'any'));

test('every token an agent can put on its RESULT line has a row', () => {
  const files = readdirSync(`${root}/.claude/agents`).filter((f) => /^factory-.*\.md$/.test(f)).sort();
  assert.ok(files.length >= 20, `${files.length} agent files`);
  const seen: string[] = [];
  for (const file of files) {
    const agent = agentOf(file);
    // A reviewer's RESULT format is in the contract every reviewer follows.
    const tokens = resultTokens(agent === 'reviewer' ? read('factory/REVIEW_CONTRACT.md') : read(`.claude/agents/${file}`));
    assert.ok(tokens.length > 0, `${file} names a RESULT line`);
    for (const token of tokens) {
      assert.ok(covers(CLAIMS, agent, token), `${file} can write "${token}" on its RESULT line, and the claims table has no row for it`);
      seen.push(`${agent}:${token}`);
    }
  }
  // And the other way: a row's RESULT token is one some agent can write.
  for (const c of CLAIMS.filter((r) => r.result !== null)) {
    assert.ok(seen.some((s) => s.endsWith(`:${c.result}`) && (c.agent === 'any' || s.startsWith(`${c.agent}:`))), `${c.id}: no agent writes "${c.result}"`);
  }
  // The reader itself.
  assert.deepEqual(resultTokens('Finish with `RESULT: built` or `RESULT: blocked reason="<one line>"`.'), ['blocked', 'built', 'reason']);
  assert.deepEqual(resultTokens('RESULT: decision=<accept|reject> type=<bug> surfaces=<csv> reason="a b=c"\n'), ['decision', 'reason', 'surfaces', 'type']);
  assert.deepEqual(resultTokens('`RESULT: lessons=<added> repeated=<marked seen>`, then `RESULT: spec-written`'), ['lessons', 'repeated', 'spec-written']);
  assert.equal(covers(CLAIMS, 'builder', 'shipped'), false);
});

test('every job file an agent writes, and every section check of the spec, has a row', () => {
  for (const file of ['intake.md', 'design.md', 'spec.md', 'grill-N.md', 'build-N.md', 'pr.md', 'review-N-<reviewer>.md', 'decision.md', 'tickets.json', 'ranking.json']) {
    assert.ok(CLAIMS.some((c) => c.carried.includes(file)), `no row is carried in ${file}`);
  }
  const named = new Set(CLAIMS.flatMap((c) => c.by));
  // missingSkills checks the installed skills, not a claim.
  const sectionChecks = Object.keys(core).filter((n) => /^missing[A-Z]/.test(n) && n !== 'missingSkills');
  assert.ok(sectionChecks.length >= 20, `${sectionChecks.length} section checks`);
  assert.deepEqual(sectionChecks.filter((n) => !named.has(n)), [], 'a section check with no row: add the claim it checks');
});

test('every check a row names is a public function, and a row says what it leaves out', () => {
  const ids = CLAIMS.map((c) => c.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'ids are unique');
  for (const c of CLAIMS) {
    assert.match(c.id, /^[a-z][a-z-]*$/);
    assert.ok(CLAIM_STATUSES.includes(c.status), c.id);
    for (const name of c.by) assert.equal(typeof Reflect.get(core, name), 'function', `${c.id}: ${name} is not a function core.mts exports`);
    if (c.status === 'trusted') assert.ok(c.gap, `${c.id}: a trusted claim says what acts on it`);
    else assert.ok(c.by.length > 0, `${c.id}: a ${c.status} claim names what checks it`);
    if (c.status !== 'checked') assert.ok(c.gap, `${c.id}: a ${c.status} claim says what the check leaves out`);
    assert.ok(Object.isFrozen(c) && Object.isFrozen(c.by), c.id);
  }
  assert.ok(Object.isFrozen(CLAIMS));
});

test('claimCounts adds up, and the trusted count is the one the bench holds', () => {
  const counts = claimCounts();
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), CLAIMS.length);
  assert.deepEqual(Object.keys(counts), [...CLAIM_STATUSES]);
  assert.deepEqual(claimCounts([]), { checked: 0, counted: 0, shape: 0, overridden: 0, trusted: 0 });
  const floor: unknown = JSON.parse(read('bench/floor.json'));
  assert.ok(typeof floor === 'object' && floor !== null && 'claimsTrustedMax' in floor);
  assert.equal(floor.claimsTrustedMax, counts.trusted, 'bench/floor.json holds the trusted claims at today\'s count: lower it when a claim gets a check');
  const design = read('factory/DESIGN.md');
  assert.ok(design.includes('**The claims table (#530):**'));
});
