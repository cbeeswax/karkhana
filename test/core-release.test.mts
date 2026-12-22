// Tests of factory/lib/core/release.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decidePromotion,
  deployConfigProblems,
  deployFailureTicket,
  lastDeployed,
  latestRelease,
  mergedAt,
  newErrors,
  nextVersion,
  parseVersion,
  releaseBump,
  releaseConfigProblems,
  releaseNotes,
  releasedJobIds,
  suspectJobs,
  unreleasedJobs,
  watchErrorTicket,
} from '../factory/lib/core.mts';
import {
  at,
  j,
  notes,
  ticket,
} from './core-shared.mts';
import type { Suspect, Version } from '../factory/lib/core/release.mts';
import { untyped } from './untyped.mts';


test('release: versions, bumps, the jobs a release took, and its notes (#142)', () => {
  assert.deepEqual(['v1.2.3', 'v01.2.3', 'v1.2', 'x1.2.3', 'v1.2.3-rc1', null].map((t) => parseVersion(t)), [[1, 2, 3], null, null, null, null, null]);
  assert.deepEqual(parseVersion('release/2.0.0', 'release/'), [2, 0, 0]);
  assert.deepEqual(latestRelease(['v0.9.0', 'v0.10.0', 'v0.10.0-x', 'other', 'v0.2.9']), { tag: 'v0.10.0', version: [0, 10, 0] }, 'versions compare as numbers');
  assert.equal(latestRelease([]), null);
  assert.equal(releaseBump([{ type: 'chore' }, { type: 'feature' }]), 'minor');
  assert.equal(releaseBump([{ type: 'bug' }]), 'patch');
  assert.equal(releaseBump([{ type: 'bug' }], 'major'), 'major');
  assert.equal(releaseBump([{ type: 'feature' }], 'huge'), 'minor', 'an unknown bump is ignored');
  assert.deepEqual(([[null, 'patch'], [null, 'major'], [[1, 2, 3], 'major'], [[1, 2, 3], 'minor'], [[1, 2, 3], 'patch']] satisfies [Version | null, string][]).map(([v, b]) => nextVersion(v, b)), ['0.1.0', '1.0.0', '2.0.0', '1.3.0', '1.2.4']);
  assert.deepEqual([...releasedJobIds(['# v1\n\nFactory-Job: a-1\nFactory-Job: b-2\n', 'Factory-Job: c\r\n Factory-Job: d \nnot Factory-Job: e', null])], ['a-1', 'b-2', 'c', 'd']);
  const job = (id: string, stage: string, at: string) => ({ id, stage, history: [{ stage: 'merged', at }] });
  assert.equal(mergedAt({ history: [{ stage: 'merged', at: 'x' }, { stage: 'build' }, { stage: 'merged', at: 'y' }] }), 'y');
  assert.equal(mergedAt({}), null);
  assert.deepEqual(unreleasedJobs([job('b', 'merged', '2026-02'), job('a', 'merged', '2026-01'), job('c', 'rejected', '2026-01'), job('d', 'merged', '2026-03')], new Set(['d'])).map((j) => j.id), ['a', 'b']);
  // A job with a null title is what an old job.json may hold; the Job type refuses it.
  const notes = untyped(releaseNotes, { tag: 'v1.0.0', date: '2026-12-14', jobs: [
    { id: 'j1', type: 'bug', title: 'Fix  the\nlogin', issue: 7, pr: { url: 'https://h/pull/3' } },
    { id: 'j2', type: 'feature', title: 'Add export', issue: 'PROJ-4', pr: null },
    { id: 'j3', type: 'spike', title: null, issue: null },
  ] });
  assert.equal(notes, [
    '# v1.0.0 (2026-12-14)', '',
    '## Features', '', '- Add export (PROJ-4): job `j2`', '',
    '## Fixes', '', '- Fix the login (#7): [pull request](https://h/pull/3), job `j1`', '',
    '## Other', '', '- j3: job `j3`', '',
    'Factory-Job: j1', 'Factory-Job: j2', 'Factory-Job: j3', '',
  ].join('\n'));
  assert.deepEqual(releaseConfigProblems({}), []);
  assert.deepEqual(releaseConfigProblems({ release: { tagPrefix: '' } }), []);
  assert.deepEqual(releaseConfigProblems({ release: { tagPrefix: 'v x' } }), ['release.tagPrefix must be up to 20 letters, digits, ".", "_", "/" or "-", such as "v" (it is "v x").']);
  assert.deepEqual(releaseConfigProblems({ release: 5 }), ['release must be an object.']);
});

test('deploy: the config check, the promotion rule and the failure ticket (#143, #144)', () => {
  const station = { deploy: 'd', smoke: [{ name: 'h', url: 'https://s/health' }, { name: 'e2e', cmd: 'npm run e2e', attempts: 2, waitSeconds: 0 }] };
  assert.deepEqual(deployConfigProblems({}), []);
  assert.deepEqual(deployConfigProblems({ deploy: { staging: station, production: { ...station, rollback: 'r' } } }), []);
  assert.deepEqual(deployConfigProblems({ deploy: { qa: {}, production: { deploy: ' ', smoke: [{ url: 'ftp://x' }] } } }), [
    'deploy has an unknown key "qa"; it takes staging and production.',
    'deploy.production.deploy must be the command that deploys the release (it gets the tag in FACTORY_RELEASE_TAG).',
    'deploy.production.smoke must be a list of checks, each with a name and exactly one of url (an http or https address that must answer 2xx) or cmd (a command that must exit 0), and optionally attempts (1 to 20) and waitSeconds (0 to 300).',
    'deploy.production.rollback must be the command that puts the previous release back (it gets that tag in FACTORY_RELEASE_TAG and the failed one in FACTORY_FAILED_TAG).',
  ]);
  assert.equal(deployConfigProblems({ deploy: { staging: { deploy: 'd', smoke: [{ url: 'https://a', cmd: 'b' }] } } }).length, 1, 'a check names one of url or cmd, not both');
  assert.equal(deployConfigProblems({ deploy: { staging: { deploy: 'd', smoke: [{ cmd: 'b', attempts: 0 }] } } }).length, 1);
  assert.deepEqual(deployConfigProblems({ deploy: [] }), ['deploy must be an object with staging and production.']);
  const log = [
    { tag: 'v1', station: 'staging', ok: true }, { tag: 'v1', station: 'production', ok: true },
    { tag: 'v2', station: 'staging', ok: false }, { tag: 'v3', station: 'staging', ok: true }, { tag: 'v3', station: 'production', ok: false },
  ];
  assert.deepEqual([lastDeployed(log, 'staging'), lastDeployed(log, 'production'), lastDeployed([], 'staging'), lastDeployed(null, 'x')], ['v3', 'v1', null, null]);
  assert.deepEqual(decidePromotion('v3', log, { staging: true }), { ok: true, previous: 'v1' });
  const promotion = decidePromotion('v2', log, { staging: true });
  assert.match('problem' in promotion ? promotion.problem : '', /^v2 has not passed staging\./);
  assert.deepEqual(decidePromotion('v2', log, { staging: false }), { ok: true, previous: 'v1' }, 'without a staging station only production is checked');
  assert.deepEqual(decidePromotion('v1', log, { staging: true }), { problem: 'v1 is already in production.' });
  assert.deepEqual(decidePromotion('v1', [], { staging: false }), { ok: true, previous: null });
  const lines = Array.from({ length: 70 }, (_, i) => `line ${i + 1}`).join('\r\n');
  const ticket = deployFailureTicket({ tag: 'v3', station: 'production', step: 'smoke check h', evidence: `${lines}\n\`\`\``, rollback: { ran: true, ok: false, to: 'v1' }, jobs: ['j1'] });
  assert.equal(ticket.title, 'Deploy of v3 to production failed at smoke check h');
  assert.ok(ticket.body.startsWith('The release v3 failed on production at smoke check h.\n\n## Evidence (the last 60 lines of smoke check h)\n\n````\nline 12\n'), ticket.body);
  assert.ok(ticket.body.includes('line 70\n```\n````\n'), 'a fence longer than any backtick run in the evidence');
  assert.ok(ticket.body.includes('The rollback to v1 failed too: production needs a person now.'));
  assert.ok(ticket.body.endsWith('## Jobs in this release\n\n- `j1`\n\nFactory-Source: deploy-production-v3'));
  assert.ok(deployFailureTicket({ tag: 'v1', station: 'staging', step: 'deploy', evidence: '' }).body.includes('```\n(no output)\n```'));
});

test('watch: which job an error points at, which errors are new, and the bug ticket (#145)', () => {
  const jobs = [
    { id: 'root', changedPaths: ['pay.js'] },
    { id: 'pay', changedPaths: ['src/pay.js', 'src/cart.js'] },
    { id: 'none', changedPaths: ['docs/a.md'] },
    { id: 'odd' },
  ];
  assert.deepEqual(suspectJobs(['webpack:///./src/pay.js?abc', 'C:\\app\\src\\cart.js', 'app:///other.js'], jobs), [
    { id: 'pay', paths: ['src/pay.js', 'src/cart.js'], score: 4 },
    { id: 'root', paths: ['pay.js'], score: 1 },
  ]);
  assert.deepEqual(suspectJobs(['src/xpay.js'], jobs), [], 'a match is a whole path segment');
  assert.deepEqual(suspectJobs(null, jobs), []);
  const at = '2026-12-14T10:00:00.000Z';
  const errs = [{ key: 'a', firstSeen: '2026-12-14T10:00:01Z' }, { key: 'b', firstSeen: '2026-12-14T09:00:00Z' }, { key: 'c' }, { key: 'd', firstSeen: 'soon' }, { key: '' }, { title: 'no key' }, { key: 'e', firstSeen: at }];
  assert.deepEqual(newErrors(errs, at, new Set(['e'])).map((e) => e.key), ['a', 'c', 'd'], 'an error with no readable first-seen time counts as new');
  const ticket = (suspects: Suspect[]) => watchErrorTicket({ error: { key: 'sentry:9', title: ' Boom\n here ', body: '- **Events:** 3' }, tag: 'v2.0.0', deployedAt: at, jobs: ['pay', 'root'], suspects }).body;
  assert.equal(watchErrorTicket({ error: { key: 'k', title: 'Boom' }, tag: 't', deployedAt: at, jobs: [], suspects: [] }).title, 'Fix: Boom');
  assert.equal(ticket(suspectJobs(['src/pay.js'], jobs)), [
    `A production error first seen after v2.0.0 was deployed (${at}).`, '', '- **Events:** 3', '',
    '## Cause', '', 'Caused by job `pay`: the stack trace names `src/pay.js`, which it changed.', '',
    '## Jobs in v2.0.0', '', '- `pay`', '- `root`', '', 'Factory-Source: watch-sentry:9',
  ].join('\n'));
  assert.ok(ticket([{ id: 'a', paths: ['x.js'], score: 1 }, { id: 'b', paths: ['y.js'], score: 1 }]).includes('Each of these jobs changed a file the stack trace names:\n- `a`: `x.js`\n- `b`: `y.js`'), 'a tie names every suspect');
  assert.ok(ticket([]).includes("No job's changes appear in the stack trace. The jobs v2.0.0 took are listed below."));
  const prod = (watch: unknown) => deployConfigProblems({ deploy: { production: { deploy: 'd', rollback: 'r', watch } } });
  assert.deepEqual(prod({ minutes: 30, intervalSeconds: 60, health: [{ name: 'up', url: 'https://x/health' }], errors: { type: 'sentry', org: 'acme', project: 'web' } }), []);
  assert.deepEqual(prod({ minutes: 0, intervalSeconds: 1, health: [{ name: 'up' }], errors: { type: 'sentry' }, rollbackOnError: true }), [
    'deploy.production.watch.minutes must be a whole number of minutes from 1 to 1440 (it is 0).',
    'deploy.production.watch.intervalSeconds must be a whole number from 10 to 3600 (it is 1).',
    'deploy.production.watch.health must be a list of checks, each with a name and exactly one of url or cmd.',
    'deploy.production.watch.errors must be { "type": "sentry", "org", "project" } (with SENTRY_AUTH_TOKEN in the environment) or { "type": "command", "cmd" } printing a JSON list of { key, title, body, firstSeen, files }.',
    'deploy.production.watch has an unknown key "rollbackOnError"; it takes minutes, intervalSeconds, health and errors.',
  ]);
});
