#!/usr/bin/env node
// A read-only local dashboard over factory/jobs. It never changes job state.
//   node factory/dashboard/server.mjs [port]   (all digits; 0 asks the system for a free port)
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeStats,
  growthRules,
  jobTimeline,
  stageDurations,
  summarizeUsage,
} from '../lib/core.mjs';
import {
  jobDir,
  jobFiles,
  listJobs,
  loadConfig,
} from '../lib/env.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cfg = loadConfig();
const port = /^[0-9]+$/.test(process.argv[2] ?? '') ? Number(process.argv[2]) : cfg.dashboard.port;

function state() {
  const jobs = listJobs();
  return {
    concurrency: cfg.concurrency,
    stats: computeStats(jobs, cfg.pricing, growthRules(cfg.growth)),
    jobs: jobs.map((j) => ({ ...j, files: jobFiles(j.id), durations: stageDurations(j), usage: summarizeUsage(j.usage, cfg.pricing).total })),
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
  try {
    if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', readFileSync(join(here, 'index.html')));
    if (url.pathname === '/api/state') return send(200, 'application/json', JSON.stringify(state()));
    if (url.pathname === '/api/file') {
      const id = url.searchParams.get('job');
      const name = url.searchParams.get('name');
      // Only files that the listing itself reports: no path can escape the job directory.
      if (!listJobs().some((j) => j.id === id) || !jobFiles(id).includes(name)) return send(404, 'text/plain', 'Not found');
      const file = join(jobDir(id), name);
      return send(existsSync(file) ? 200 : 404, 'text/plain; charset=utf-8', existsSync(file) ? readFileSync(file) : 'Not found');
    }
    if (url.pathname === '/api/timeline') {
      // One job at a time, and only one the listing itself reports.
      const id = url.searchParams.get('job');
      const job = listJobs().find((j) => j.id === id);
      if (!job) return send(404, 'text/plain', 'Not found');
      return send(200, 'application/json', JSON.stringify(jobTimeline(job, jobFiles(id), cfg.pricing)));
    }
    send(404, 'text/plain', 'Not found');
  } catch (e) {
    send(500, 'text/plain', String(e.message));
  }
});

// Loopback unless FACTORY_DASHBOARD_HOST says otherwise (serve.mjs in a container sets it to serve.host).
const host = process.env.FACTORY_DASHBOARD_HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`Factory dashboard: http://${host}:${server.address().port}`));
