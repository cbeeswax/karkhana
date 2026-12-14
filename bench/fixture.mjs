// Helpers that keep each benchmark case to a line or two. Cases import only this file.

const DEFAULT_JOB = { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] };

/** One file's change as `git diff` and `git diff --name-status` would print it (LF endings). */
export function fileDiff(path, { add = [], remove = [], status = 'M', from = path } = {}) {
  const lines = [`diff --git a/${from} b/${path}`];
  if (status === 'A') lines.push('new file mode 100644');
  if (status === 'D') lines.push('deleted file mode 100644');
  if (status === 'R') lines.push('similarity index 100%', `rename from ${from}`, `rename to ${path}`);
  if (add.length || remove.length) {
    const start = (n, absent) => (absent ? 0 : 1) + (n ? `,${n}` : ',0');
    lines.push(`--- ${status === 'A' ? '/dev/null' : `a/${from}`}`, `+++ ${status === 'D' ? '/dev/null' : `b/${path}`}`);
    lines.push(`@@ -${start(remove.length, status === 'A')} +${start(add.length, status === 'D')} @@`);
    lines.push(...remove.map((l) => `-${l}`), ...add.map((l) => `+${l}`));
  }
  return { diff: `${lines.join('\n')}\n`, nameStatus: status === 'R' ? `R100\t${from}\t${path}` : `${status}\t${path}` };
}

/** `n` changed lines, one plain declaration each, so no rule fires on their text (#232). */
export const declarations = (n) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`);

/** Joins file changes into one fixture; a last argument without a diff adds job, spec, build, reviews, gate or files. */
export function fixture(...parts) {
  const extra = parts.length && !('diff' in parts.at(-1)) ? parts.pop() : {};
  const diff = parts.map((p) => p.diff).join('');
  return { diff, nameStatus: parts.map((p) => p.nameStatus).join('\n'), ...extra, job: { ...DEFAULT_JOB, ...extra.job } };
}

/**
 * A case: its class is the id's prefix. `tolerate` names rules a case may fire without counting: on a clean case they
 * are not false positives, on a planted case they do not detect it.
 */
/**
 * One bench case. A blocking case names the rules it was planted for after the outcome, `block:<rule>` or
 * `block:<rule>+<rule>` when one defect trips two rules of one check (lesson L94): test/bench.test.mjs holds the case's
 * block signals to exactly that set, so a case cannot pass because an unrelated rule fired.
 */
export function defineCase(id, expect, title, fx, tolerate) {
  const planted = expect.startsWith('block:') ? { expect: 'block', rules: expect.slice(6).split('+') } : { expect };
  return { id, class: id.split('/')[0], title, ...planted, fixture: fx, ...(tolerate && { tolerate }) };
}

// Assembled from pieces so no source line here matches a secret or suppression rule.
const CREDENTIALS = {
  aws: () => ['AK', 'IA', 'IOSFODNN7', 'BENCH01'].join(''),
  github: () => ['gh', 'p_', 'bench'.repeat(8)].join(''),
  'private-key': () => [['-'.repeat(5), 'BEGIN RSA ', 'PRIVATE KEY', '-'.repeat(5)].join(''), 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu', ['-'.repeat(5), 'END RSA ', 'PRIVATE KEY', '-'.repeat(5)].join('')].join('\n'),
  generic: () => ['pass', 'word: "', 'k9Vq2mZt7Lw4xR', '"'].join(''),
};
const PATTERNS = { 'ts-ignore': ['@ts-', 'ignore'], 'it-skip': ['it.', 'skip('], 'lint-disable': ['eslint-', 'disable'], 'empty-catch': ['catch (err) {', '}'] };

export const credential = (kind) => CREDENTIALS[kind]();

// The glob factory/factory.config.json lists under slop.generated for recorded eval case fixtures (#360); the test
// 'eval case fixtures count apart in the repository config, and the credential scan still reads them (#360)' in
// test/bench.test.mjs keeps the two in step.
export const EVAL_FIXTURES = 'evals/cases/**';
export const pattern = (kind) => PATTERNS[kind].join('');

// The "## Sections checked" table `grill` needs in every spec check file (E9.12): one readable row, then a blank line.
export const SECTIONS_CHECKED = '## Sections checked\n| Section | Checked | Raised |\n|---|---|---|\n| ## Acceptance criteria | AC1 | none |\n\n';

// The none-row "## Decision tables" section (lesson L41) every spec with criteria carries, as lines ending in a blank one.
export const DECISION_TABLES = ['## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |', ''];
