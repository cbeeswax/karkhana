#!/usr/bin/env node
// The agent eval set's runner (#158): checks the cases under evals/cases/, prepares an eval run's attempts for the
// orchestrator to delegate, scores what each agent wrote, writes evals/runs/ and evals/RESULTS.md, and reports the
// model trial behind each stage's model (models, #159). It works on the checkout that holds it, not on env.mts's ROOT,
// so a worktree checks its own cases. Usage: see `usage` below.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  EVAL_ID,
  EVAL_MAX_ATTEMPTS,
  EVAL_OVERLAY,
  LINE_BREAKERS,
  acceptedPlan,
  atlasHash,
  compareEvalRuns,
  evalCaseProblems,
  lessonSet,
  mergeConfig,
  modelEvidenceReport,
  modelEvidenceRuns,
  parseTranscriptUsage,
  renderBriefs,
  renderEvalComparison,
  renderEvalResults,
  renderModelEvidence,
  resolveRunIdentity,
  scoreEvalAttempt,
  summarizeEvalRun,
} from '../factory/lib/core.mts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CASES = join(ROOT, 'evals', 'cases');
const RUNS = join(ROOT, 'evals', 'runs');
const WORK = join(ROOT, '.factory', 'evals');
const USAGE = 'Usage: node evals/eval.mjs check|start|record|finish|render|compare|clean|models ...';
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const say = (line) => console.log(line);
const fail = (...lines) => { for (const l of lines) say(l); return 1; };

const git = (args, cwd = ROOT, env = undefined) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: env && { ...process.env, ...env } });
const gitOk = (args, cwd = ROOT, env = undefined) => { try { git(args, cwd, env); return true; } catch { return false; } };
const rev = (cwd) => git(['rev-parse', 'HEAD'], cwd).trim();
const commit = (cwd, message) => git(['-c', 'user.name=factory-eval', '-c', 'user.email=factory-eval@invalid', '-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-q', '-m', message], cwd);
const lstat = (path) => { try { return lstatSync(path); } catch { return null; } };
const isDir = (path) => Boolean(lstat(path)?.isDirectory());
const bytes = (path) => { try { return lstat(path)?.isFile() ? readFileSync(path) : null; } catch { return null; } };
const decode = (path) => { try { const b = bytes(path); return b && new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch { return null; } };
const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
// An absolute path, quoted whole or unquoted up to a space; a stored reason or a printed line holds <path> instead.
const ABSOLUTE = /'(?:[A-Za-z]:)?[\\/][^']*'|(?<![^\s(=])(?:[A-Za-z]:)?[\\/][^\s'")]*/g;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const firstLine = (err) => (String(err?.stderr || err?.message || err).split(/\r?\n/).find((l) => l.trim()) ?? '').replace(LINE_BREAKERS, ' ').replace(ABSOLUTE, '<path>');

/** Writes through `<file>.<pid>.tmp` and a rename, so no reader sees half a file. */
const writeAtomic = (path, text) => { writeFileSync(`${path}.${process.pid}.tmp`, text); renameSync(`${path}.${process.pid}.tmp`, path); };

/** Every entry under `dir` that is not a directory, as `{ path, abs, file }`, in code-unit path order; an entry that cannot be read is not a file. */
function listTree(dir, rel = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = `${rel}${name}`;
    const abs = join(dir, name);
    if (!isDir(abs)) { out.push({ path, abs, file: Boolean(lstat(abs)?.isFile()) }); continue; }
    try { out.push(...listTree(abs, `${path}/`)); } catch { out.push({ path, abs, file: false }); }
  }
  return out.sort((a, b) => byCodeUnit(a.path, b.path));
}

/** sha256 of `<path>\n<atlasHash of its bytes>\n` over the files under `dir`. */
function treeHash(dir) {
  const h = createHash('sha256');
  try { for (const e of listTree(dir)) h.update(`${e.path}\n${atlasHash(bytes(e.abs))}\n`); } catch { h.update('unreadable\n'); }
  return h.digest('hex');
}

const caseFiles = (id) => { try { return Object.fromEntries(listTree(join(CASES, id)).map((e) => [e.path, e.file ? decode(e.abs) : null])); } catch { return {}; } };
const readCase = (id) => { try { return JSON.parse(caseFiles(id)['case.json']); } catch { return null; } };
const isCase = (id) => EVAL_ID.test(id) && isDir(join(CASES, id));

/** The git rules of `check` for one parsed case. */
function gitProblems(c, id) {
  if (!gitOk(['cat-file', '-e', `${c.base}^{commit}`])) return [['base-missing', `base ${c.base} is not a commit in this repository.`]];
  const found = [];
  if (!gitOk(['merge-base', '--is-ancestor', c.base, 'HEAD'])) found.push(['base-not-ancestor', `base ${c.base} is not an ancestor of HEAD.`]);
  if (gitOk(['cat-file', '-e', `${c.base}:evals/cases/${id}`])) found.push(['case-at-base', `evals/cases/${id} is in its own base commit, so an attempt could read it.`]);
  if (c.stage !== 'review') return found;
  const env = { GIT_INDEX_FILE: join(tmpdir(), `factory-eval-${process.pid}-${id}.index`) };
  try {
    git(['read-tree', c.base], ROOT, env);
    if (!gitOk(['apply', '--cached', '--binary', join(CASES, id, 'change.patch')], ROOT, env)) return [...found, ['patch-does-not-apply', 'change.patch does not apply to base.']];
    const tree = git(['write-tree'], ROOT, env).trim();
    if (tree !== c.tree) found.push(['tree-differs', `change.patch on base gives tree ${tree}, not ${c.tree}.`]);
    else if (git(['diff', '--name-only', c.base, tree]).split(/\r?\n/).some((p) => EVAL_OVERLAY.review.includes(p))) found.push(['patch-touches-overlay', `change.patch edits ${EVAL_OVERLAY.review.join(', ')}, which an attempt reads as it is today.`]);
  } finally {
    rmSync(env.GIT_INDEX_FILE, { force: true });
  }
  return found;
}

/** `check`'s lines for the named cases (every entry of evals/cases/ when none are named), and whether all passed. */
function checkLines(names) {
  let entries;
  try { entries = readdirSync(CASES); } catch { return { ok: false, lines: ['evals/cases cannot be read.'], count: 0 }; }
  const shallow = git(['rev-parse', '--is-shallow-repository']).trim() === 'true';
  const lines = shallow ? ['Git checks skipped: the clone is shallow.'] : [];
  let ok = true;
  let count = 0;
  for (const name of [...new Set(names.length ? names : entries)].sort(byCodeUnit)) {
    const dir = join(CASES, name);
    const known = entries.includes(name);
    if (!known || !isDir(dir)) {
      ok = false;
      lines.push(known && !names.length ? `${name}: not-a-case: evals/cases/${name} is not a folder.` : `${name}: missing-case: no folder evals/cases/${name}.`);
      continue;
    }
    count++;
    const files = caseFiles(name);
    const problems = evalCaseProblems({ id: name, files }).map((p) => [p.rule, p.message]);
    if (!shallow && !problems.some(([rule]) => rule === 'case-json' || rule === 'field')) problems.push(...gitProblems(JSON.parse(files['case.json']), name));
    if (problems.length) ok = false;
    for (const [rule, message] of problems) lines.push(`${name}: ${rule}: ${message}`);
  }
  return { ok, lines, count };
}

/** Positional arguments and `--name value` flags (`--keep` takes no value). */
function parseArgs(args) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const m = /^--([a-z-]+)$/.exec(args[i]);
    if (!m) pos.push(args[i]);
    else if (m[1] === 'keep') flags.keep = true;
    else flags[m[1]] = args[++i] ?? '';
  }
  return { pos, flags };
}

const runDir = (run) => join(WORK, String(run));
const readRun = (run) => { const r = EVAL_ID.test(String(run)) ? readJson(join(runDir(run), 'run.json')) : null; return r && typeof r === 'object' && Array.isArray(r.attempts) ? r : null; };
const finished = (run) => join(RUNS, `${run}.json`);
const expectedVerdict = (c) => scoreEvalAttempt({ stage: c?.stage, kind: c?.kind, expected: [] }, null).verdict.expected;
const attemptPaths = (run, a) => { const A = join(runDir(run), `${a.case}.${a.k}`); return { A, worktree: join(A, 'worktree'), job: join(A, 'job') }; };

// The three lines of a review case's gate-1.md that name commits, and what each becomes in an attempt.
const GATE_LINES = [
  [/^Gated commit: [0-9a-f]{40}\.$/, (m, c0, c1) => `Gated commit: ${c1}.`],
  [/^Checked against \S+ at [0-9a-f]{7}\.$/, (m, c0) => `Checked against ${c0} at ${c0.slice(0, 7)}.`],
  [/^Range for ([a-z]+): whole diff, \S+\.\.\.HEAD \(([a-z-]+)\)\.$/, (m, c0) => `Range for ${m[1]}: whole diff, ${c0}...HEAD (${m[2]}).`],
];
const gateText = (text, c0, c1) => text.split('\n').map((line) => {
  const cr = line.endsWith('\r') ? '\r' : '';
  const bare = cr ? line.slice(0, -1) : line;
  for (const [re, to] of GATE_LINES) { const m = re.exec(bare); if (m) return to(m, c0, c1) + cr; }
  return line;
}).join('\n');

/** Prepares one attempt's worktree and job folder (the named steps of #158 AC27); the run.json attempt record. */
function prepare(run, id, c, k, model, cfg, lessons, withLessons = true) {
  const { worktree, job } = attemptPaths(run, { case: id, k });
  const attemptId = `eval-${run}-${id}-${k}`;
  let step = 'worktree';
  try {
    git(['worktree', 'add', '--detach', worktree, c.base]);
    step = 'overlay';
    let c0 = c.base;
    const overlay = EVAL_OVERLAY[c.stage];
    for (const p of overlay) { mkdirSync(dirname(join(worktree, p)), { recursive: true }); copyFileSync(join(ROOT, p), join(worktree, p)); }
    if (overlay.length) {
      git(['add', '--', ...overlay.map((p) => join(worktree, p))], worktree);
      if (!gitOk(['diff', '--cached', '--quiet'], worktree)) { commit(worktree, 'Eval overlay'); c0 = rev(worktree); }
    }
    let c1 = c0;
    if (c.stage === 'review') {
      step = 'change';
      git(['apply', '--index', '--binary', join(CASES, id, 'change.patch')], worktree);
      commit(worktree, 'Eval change');
      c1 = rev(worktree);
    }
    step = 'job-files';
    mkdirSync(job, { recursive: true });
    for (const name of readdirSync(join(CASES, id, 'inputs'))) {
      const text = readFileSync(join(CASES, id, 'inputs', name), 'utf8');
      writeFileSync(join(job, name), name === 'gate-1.md' ? gateText(text, c0, c1) : text);
    }
    const plan = acceptedPlan(c.job, cfg).fields;
    const cut = lessons.filter((l) => typeof l?.createdAt === 'string' && Date.parse(l.createdAt) <= Date.parse(c.from.at));
    // --lessons off (#489): the briefs carry no lessons, to measure what carrying them changes.
    const set = withLessons ? JSON.parse(lessonSet(cut, { type: c.job.type, surfaces: c.job.surfaces }, cfg).text).lessons : [];
    const briefs = renderBriefs({ id: attemptId, title: c.job.title, ...plan, stage: c.stage, round: 1, specRound: 1 }, set, cfg);
    for (const [name, text] of Object.entries(briefs)) writeFileSync(join(job, name), text);
    step = 'job-json';
    writeFileSync(join(job, 'job.json'), `${JSON.stringify({ id: attemptId, baseRef: c0, round: 1, specRound: 1 }, null, 2)}\n`);
    const briefHash = atlasHash(readFileSync(join(job, c.stage === 'grill' ? 'brief-grill.md' : 'brief-reviewers.md')));
    return { case: id, k, prepared: true, reason: null, model, briefHash };
  } catch (err) {
    return { case: id, k, prepared: false, reason: `${step}: ${firstLine(err)}`, model, briefHash: null };
  }
}

function start(args) {
  const { pos: [run], flags } = parseArgs(args);
  if (typeof run !== 'string' || !EVAL_ID.test(run)) return fail(`Run name ${run} must match EVAL_ID: lower-case letters, digits and "-", 3 to 48 characters.`);
  if (existsSync(finished(run))) return fail(`Run ${run} is already finished: evals/runs/${run}.json exists.`);
  const attempts = flags.attempts === undefined ? 1 : /^\d{1,2}$/.test(flags.attempts) ? Number(flags.attempts) : 0;
  if (attempts < 1 || attempts > EVAL_MAX_ATTEMPTS) return fail('--attempts must be a whole number from 1 to 10.');
  if (flags.model !== undefined && !MODEL.test(flags.model)) return fail('--model must be a model name of letters, digits, ".", "_", ":" and "-".');
  if (flags.lessons !== undefined && flags.lessons !== 'on' && flags.lessons !== 'off') return fail('--lessons must be on or off.');
  const withLessons = flags.lessons !== 'off';
  let ids;
  if (flags.cases !== undefined) {
    ids = [...new Set(String(flags.cases).split(','))].sort(byCodeUnit);
    const missing = ids.filter((id) => !isCase(id));
    if (missing.length) return fail(...missing.map((id) => `${id}: missing-case: no folder evals/cases/${id}.`));
  } else {
    try { ids = readdirSync(CASES).filter((id) => isDir(join(CASES, id))).sort(byCodeUnit); } catch { ids = []; }
  }
  if (flags.agent !== undefined) ids = ids.filter((id) => readCase(id)?.agent === flags.agent);
  if (!ids.length) return fail(`No case targets agent ${flags.agent}.`);
  const checked = checkLines(ids);
  if (!checked.ok) return fail(...checked.lines.filter((l) => !l.startsWith('Git checks skipped')));
  const lessons = readJson(join(ROOT, 'factory', 'memory', 'lessons.json'));
  if (!Array.isArray(lessons)) return fail('factory/memory/lessons.json cannot be read.');
  mkdirSync(WORK, { recursive: true });
  try { mkdirSync(runDir(run)); } catch (err) {
    if (err.code === 'EEXIST') return fail(`Run ${run} already exists; to discard it, run node evals/eval.mjs clean ${run}.`);
    throw err;
  }
  const cfg = mergeConfig(DEFAULT_CONFIG, readJson(join(ROOT, 'factory', 'factory.config.json')) ?? {});
  const cases = Object.fromEntries(ids.map((id) => [id, readCase(id)]));
  const modelFor = (c) => flags.model ?? (c.stage === 'grill' ? cfg.models.grill : typeof cfg.models.reviewer[c.job.risk] === 'string' ? cfg.models.reviewer[c.job.risk] : cfg.models.reviewer.medium);
  const records = ids.flatMap((id) => Array.from({ length: attempts }, (_, i) => prepare(run, id, cases[id], i + 1, modelFor(cases[id]), cfg, lessons, withLessons)));
  const agents = [...new Set(ids.map((id) => cases[id].agent))].sort(byCodeUnit);
  const overlay = createHash('sha256');
  for (const p of [...new Set(Object.values(EVAL_OVERLAY).flat())].sort(byCodeUnit)) overlay.update(`${p}\n${atlasHash(bytes(join(ROOT, p)))}\n`);
  const dirty = git(['status', '--porcelain']).split(/\r?\n/).some((l) => l && !l.slice(3).startsWith('evals/runs/') && l.slice(3) !== 'evals/RESULTS.md');
  const file = {
    format: 1, run, startedAt: new Date().toISOString(), head: rev(ROOT), dirty, model: flags.model ?? null, attemptsPerCase: attempts,
    ...(withLessons ? {} : { lessons: 'off' }),
    cases: Object.fromEntries(ids.map((id) => { const c = cases[id]; return [id, { hash: treeHash(join(CASES, id)), stage: c.stage, kind: c.kind, agent: c.agent, at: c.from.at, expected: c.expected.map((e) => e.key) }]; })),
    agentHashes: Object.fromEntries(agents.map((a) => [a, atlasHash(bytes(join(ROOT, '.claude', 'agents', `${a}.md`)))])),
    overlayHash: overlay.digest('hex'), memoryHash: treeHash(join(ROOT, 'factory', 'memory')), attempts: records,
  };
  writeAtomic(join(runDir(run), 'run.json'), `${JSON.stringify(file, null, 2)}\n`);
  for (const a of records) {
    const c = cases[a.case];
    const at = `.factory/evals/${run}/${a.case}.${a.k}`;
    const range = c.stage === 'review' ? ' Review range: whole diff.' : '';
    say(a.prepared
      ? `NEXT: delegate to agent ${c.agent} (model ${a.model}) with the prompt "Job eval-${run}-${a.case}-${a.k}. Job dir: ${at}/job. Worktree: ${at}/worktree (both relative to the repository root). Round: 1. Spec round: 1.${range} Follow your agent instructions." then: node evals/eval.mjs record ${run} ${a.case}.${a.k} --transcript <that agent run's transcript file> --cli <cli> --cli-version <version>`
      : `UNPREPARED: ${a.case}.${a.k}: ${a.reason}`);
  }
  return 0;
}

function record(args) {
  const { pos: [run, name], flags } = parseArgs(args);
  const file = readRun(run);
  if (!file) return fail(`No run ${run} under .factory/evals.`);
  const a = file.attempts.find((x) => `${x?.case}.${x?.k}` === name);
  if (!a) return fail(`Run ${run} has no attempt ${name}.`);
  if (!a.prepared) return fail(`Attempt ${name} was not prepared: ${a.reason}`);
  if (treeHash(join(CASES, a.case)) !== file.cases[a.case]?.hash) return fail(`Case ${a.case} changed since run ${run} started; start a new run.`);
  const c = readCase(a.case);
  const { A, job } = attemptPaths(run, a);
  const output = decode(join(job, c.stage === 'grill' ? 'grill-1.md' : `review-1-${c.reviewer}.md`));
  const score = scoreEvalAttempt(c, output);
  const transcript = flags.transcript === undefined ? null : decode(flags.transcript);
  const messages = transcript === null ? null : parseTranscriptUsage(transcript.split(/\r?\n/)).messages;
  const sum = (key) => messages.reduce((n, m) => n + m[key], 0);
  const tokens = messages ? { input: sum('input'), output: sum('output'), cacheRead: sum('cacheRead'), cacheWrite: sum('cacheWrite') }
    : /^\d+$/.test(String(flags.tokens)) ? { input: null, output: null, cacheRead: null, cacheWrite: null, total: Number(flags.tokens) } : null;
  if (messages) tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  const { identity } = resolveRunIdentity({ flags: { agent: c.agent, cli: flags.cli, cliVersion: flags['cli-version'] }, transcript: null, briefHash: a.briefHash });
  const model = messages?.at(-1)?.model ?? (MODEL.test(flags.model ?? '') ? flags.model : 'unknown');
  const out = { case: a.case, k: a.k, ...score, identity: { ...identity, model, agentHash: file.agentHashes?.[c.agent] ?? null, overlayHash: file.overlayHash ?? null }, tokens };
  writeAtomic(join(A, 'score.json'), `${JSON.stringify(out, null, 2)}\n`);
  say(`${name}: ${score.status}; caught ${score.caught.length} of ${score.caught.length + score.missed.length}; ${score.findings} finding(s); verdict ${score.verdict.got ?? 'none'} (${score.verdict.right ? 'right' : 'wrong'}).`);
  return 0;
}

/** Rewrites evals/RESULTS.md from every evals/runs/*.json. */
function render() {
  let names;
  try { names = readdirSync(RUNS).filter((n) => n.endsWith('.json')).sort(byCodeUnit); } catch { names = []; }
  writeAtomic(join(ROOT, 'evals', 'RESULTS.md'), renderEvalResults(names.map((n) => readJson(join(RUNS, n)))));
  return 0;
}

function finish(args) {
  const { pos: [run], flags } = parseArgs(args);
  const file = readRun(run);
  if (!file) return fail(`No run ${run} under .factory/evals.`);
  const already = `Run ${run} is already finished: evals/runs/${run}.json exists.`;
  if (existsSync(finished(run))) return fail(already);
  const attempts = file.attempts.map((a) => {
    const blank = (status) => ({
      case: a.case, k: a.k, status, verdict: { expected: expectedVerdict(file.cases[a.case]), got: null, right: false },
      caught: [], missed: [], findings: 0, unmatched: 0, falseAlarms: 0, formatProblems: 0, identity: null, tokens: null,
    });
    if (!a.prepared) return blank('unprepared');
    const path = join(attemptPaths(run, a).A, 'score.json');
    if (!existsSync(path)) return blank('not-run');
    const score = readJson(path);
    if (score && typeof score === 'object' && !Array.isArray(score)) return score;
    say(`Warning: ${a.case}.${a.k}/score.json cannot be read; the attempt counts as not run.`);
    return blank('not-run');
  });
  const { startedAt, head, dirty, model, attemptsPerCase, cases } = file;
  const out = { format: 1, run, startedAt, finishedAt: new Date().toISOString(), head, dirty, model, attemptsPerCase, cases, attempts, totals: summarizeEvalRun({ cases, attempts }) };
  mkdirSync(RUNS, { recursive: true });
  const tmp = `${finished(run)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(out, null, 2)}\n`);
  try { linkSync(tmp, finished(run)); } catch (err) {
    if (err.code === 'EEXIST') return fail(already);
    throw err;
  } finally {
    unlinkSync(tmp);
  }
  render();
  if (treeHash(join(ROOT, 'factory', 'memory')) !== file.memoryHash) say('Warning: factory/memory changed during the run; an agent may have recorded a lesson or a note. Check git status before you commit.');
  if (!flags.keep) {
    for (const a of file.attempts) {
      const { worktree } = attemptPaths(run, a);
      if (isDir(worktree) && !gitOk(['worktree', 'remove', '--force', worktree])) say(`Warning: could not remove ${a.case}.${a.k}'s worktree; run node evals/eval.mjs clean ${run}.`);
    }
    gitOk(['worktree', 'prune']);
  }
  say(renderEvalResults([out]).split('\n').find((l) => l.startsWith('Caught ')));
  return 0;
}

function compare(args) {
  const { pos: names } = parseArgs(args);
  const missing = names.slice(0, 2).find((n) => !EVAL_ID.test(String(n)) || !existsSync(finished(n)));
  if (missing !== undefined || names.length < 2) return fail(missing === undefined ? USAGE : `No run ${missing}: evals/runs/${missing}.json does not exist.`);
  say(renderEvalComparison(compareEvalRuns(readJson(finished(names[0])), readJson(finished(names[1])))));
  return 0;
}

function clean(args) {
  const { pos: [run] } = parseArgs(args);
  if (!EVAL_ID.test(String(run)) || !isDir(runDir(run))) return fail(`No run ${run} under .factory/evals.`);
  for (const name of readdirSync(runDir(run))) {
    const worktree = join(runDir(run), name, 'worktree');
    if (isDir(worktree)) gitOk(['worktree', 'remove', '--force', worktree]);
  }
  gitOk(['worktree', 'prune']);
  rmSync(runDir(run), { recursive: true, force: true });
  return 0;
}

/** Prints every model slot with its model and the model trial behind it; exits 1 when a recorded trial does not support
 * the configured model. Reads only; further arguments are ignored. */
function models() {
  const parsed = readJson(join(ROOT, 'factory', 'factory.config.json'));
  const cfg = mergeConfig(DEFAULT_CONFIG, isPlain(parsed) ? parsed : {});
  const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };
  const report = modelEvidenceReport({
    models: cfg.models,
    evidence: cfg.modelEvidence,
    runs: Object.fromEntries(modelEvidenceRuns(cfg.modelEvidence).map((name) => [name, readJson(finished(name))])),
    agents: list(join(ROOT, '.claude', 'agents')).filter((n) => n.startsWith('factory-') && n.endsWith('.md')).map((n) => n.slice(0, -'.md'.length)),
    caseAgents: list(CASES).map((id) => { const c = readCase(id); return isPlain(c) ? c.agent : undefined; }),
  });
  say(renderModelEvidence(report).replace(/\n$/, ''));
  return report.ok ? 0 : fail('Model evidence does not support the configured models.');
}

function check(args) {
  const { ok, lines, count } = checkLines(parseArgs(args).pos);
  for (const l of lines) say(l);
  if (lines[0] === 'evals/cases cannot be read.') return 1;
  if (ok) say(`${count} case(s) checked, no problems.`);
  return ok ? 0 : 1;
}

const COMMANDS = { check, start, record, finish, render, compare, clean, models };
const [command, ...rest] = process.argv.slice(2);
process.exitCode = Object.hasOwn(COMMANDS, command ?? '') ? COMMANDS[command](rest) : fail(USAGE);
