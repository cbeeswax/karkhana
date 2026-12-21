#!/usr/bin/env node
// Launcher for factory/cli/job.mjs: checks the Node version before any factory code is loaded (#519).
import { requireNode } from './node-version.mjs';

requireNode();
await import('../cli/job.mjs');
