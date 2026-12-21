#!/usr/bin/env node
// Launcher for factory/cli/install.mjs: checks the Node version before any factory code is loaded (#519).
import { requireNode } from './factory/bin/node-version.mjs';

requireNode();
await import('./factory/cli/install.mjs');
