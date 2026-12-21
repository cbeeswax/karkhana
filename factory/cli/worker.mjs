#!/usr/bin/env node
// A factory worker (E6.5): `node factory/bin/worker.mjs [--once]` asks the coordinator (coordinator.url, or
// FACTORY_COORDINATOR_URL) for a ticket, runs its job with the headless orchestrator, and reports how it ended. While
// the job runs it sends heartbeats; if the coordinator says the lease is gone, it stops the run, since another worker
// now owns the ticket. A lease that names a job resumes it: from this checkout, or adopted from the shared refs
// (team.share), so a job whose worker died goes on here. With nothing queued it asks again every minute; --once asks
// once and exits. Needs FACTORY_INSTANCE (this worker's name) and FACTORY_COORDINATOR_TOKEN (its own token when the
// coordinator lists its workers). Its name goes on every job history entry and git commit its runs make (E6.6), and the
// stages and models the lease permits go to the run, which stops a job at a step this worker may not take.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isInstanceName,
} from '../lib/core.mjs';
import {
  JOBS_DIR,
  ROOT,
  loadConfig,
} from '../lib/env.mjs';

const once = process.argv.slice(2).includes('--once');
if (process.argv.slice(2).some((a) => a !== '--once')) {
  console.error('Usage: node factory/bin/worker.mjs [--once]');
  process.exit(2);
}
const cfg = loadConfig();
const url = (process.env.FACTORY_COORDINATOR_URL || cfg.coordinator?.url || '').replace(/\/$/, '');
const worker = process.env.FACTORY_INSTANCE;
const token = process.env.FACTORY_COORDINATOR_TOKEN;
const problems = [];
if (!/^https?:\/\/\S+$/.test(url)) problems.push('Set coordinator.url in factory/factory.config.json, or FACTORY_COORDINATOR_URL.');
if (!isInstanceName(worker)) problems.push('Set FACTORY_INSTANCE to this worker\'s name: 1 to 64 letters, digits, ".", "_" or "-".');
if (!token) problems.push('Set FACTORY_COORDINATOR_TOKEN to the coordinator\'s token.');
if (problems.length) {
  for (const p of problems) console.error(`ERROR: ${p}`);
  process.exit(1);
}
const JOB = fileURLToPath(new URL('../bin/job.mjs', import.meta.url));
// Tests name a stand-in for the headless orchestrator, which would otherwise start real agents.
const RUN = process.env.FACTORY_WORKER_RUN || fileURLToPath(new URL('../bin/run.mjs', import.meta.url));
const POLL_MS = 60_000;
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
// Job commands run under the lease: tracker claims are the coordinator's job now (FACTORY_LEASE).
const env = { ...process.env, FACTORY_ROOT: ROOT, FACTORY_LEASE: '1', FACTORY_WORKER: worker, GIT_AUTHOR_NAME: `factory (${worker})`, GIT_COMMITTER_NAME: `factory (${worker})` };

/** One call to the coordinator; returns `{ status, body }`, or `{ status: 0, body: { error } }` when it cannot be reached. */
async function call(path, body) {
  try {
    const res = await fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Factory-Worker': worker }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch (e) {
    return { status: 0, body: { error: e.message } };
  }
}

const job = (...argv) => spawnSync(process.execPath, [JOB, ...argv], { cwd: ROOT, env, encoding: 'utf8' });
const stageOf = (id) => { try { return JSON.parse(readFileSync(join(JOBS_DIR, id, 'job.json'), 'utf8')).stage; } catch { return null; } };

/** The job for a lease, here: the one it names (adopted when this checkout lacks it), or a new one for its ticket. */
function jobFor(lease) {
  if (lease.jobId && existsSync(join(JOBS_DIR, lease.jobId, 'job.json'))) return { id: lease.jobId };
  const r = lease.jobId ? job('adopt', lease.jobId, '--force') : job('create', String(lease.ticket));
  const id = lease.jobId ?? /^Created job (\S+) on branch /m.exec(r.stdout)?.[1];
  if (r.status !== 0 || !id) return { error: `${(r.stdout + r.stderr).trim().split('\n').pop()}` };
  return { id };
}

/** Works one lease to its end. Returns false when the lease was lost, so the run was stopped. */
async function work(lease) {
  log(`Leased ticket ${lease.ticket} (${lease.lease})${lease.jobId ? `, resuming ${lease.jobId}` : ''}.`);
  const got = jobFor(lease);
  if (got.error) {
    log(`Could not set up the job: ${got.error}`);
    await call('/release', { lease: lease.lease, stage: 'setup-failed', jobId: lease.jobId });
    return true;
  }
  let lost = false;
  const allowed = lease.permissions ?? {};
  const runEnv = { ...env, ...(allowed.stages ? { FACTORY_ALLOWED_STAGES: allowed.stages.join(',') } : {}), ...(allowed.models ? { FACTORY_ALLOWED_MODELS: allowed.models.join(',') } : {}) };
  const child = spawn(process.execPath, [RUN, got.id], { cwd: ROOT, env: runEnv, stdio: ['ignore', 'inherit', 'inherit'] });
  const beat = async () => {
    const r = await call('/heartbeat', { lease: lease.lease, jobId: got.id });
    if (r.status === 409 && !lost) {
      lost = true;
      log(`The coordinator took the lease back (${r.body.error}). Stopping the run.`);
      child.kill('SIGINT');
    }
  };
  await beat();
  const every = Math.max(5_000, Math.floor((lease.until - Date.now()) / 3));
  const timer = setInterval(beat, every);
  const code = await new Promise((done) => child.on('exit', done));
  clearInterval(timer);
  if (lost) return false;
  const stage = stageOf(got.id);
  const r = await call('/release', { lease: lease.lease, stage, jobId: got.id });
  log(`Run ended (exit ${code}) with ${got.id} at ${stage}: the coordinator marks the ticket ${r.body.to ?? `unchanged (${r.body.error})`}.`);
  return true;
}

let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
for (;;) {
  const r = await call('/lease', {});
  if (r.status !== 200) log(`The coordinator did not answer the lease: ${r.body.error ?? r.status}.`);
  else if (r.body.lease) await work(r.body);
  else if (once) log('Nothing is queued.');
  if (once || stopping) break;
  if (!(r.status === 200 && r.body.lease)) await new Promise((done) => setTimeout(done, POLL_MS));
}
