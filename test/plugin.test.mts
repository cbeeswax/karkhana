// Pins the Claude Code plugin packaging: the two manifests in .claude-plugin/, what they expose, the skill's
// bootstrap and the README's install lines. Reads the real repository files; needs no `claude` CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dig, isPlain } from '../factory/lib/core/values.mts';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(join(repo, path), 'utf8');
/** A JSON file of the repository that holds an object. */
function readJson(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(read(path));
  assert.ok(isPlain(value), `${path} holds an object`);
  return value;
}
/** The list at `value`, which must be one. */
function list(value: unknown): unknown[] {
  assert.ok(Array.isArray(value));
  return value;
}
const plugin = readJson('.claude-plugin/plugin.json');
const marketplace = readJson('.claude-plugin/marketplace.json');
const skill = read('.claude/skills/factory/SKILL.md');
// Written as a plain string: a template literal would read it as an interpolation.
const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}';
const BOOTSTRAP = 'node "' + PLUGIN_ROOT + '/install.mjs" "<root>"';

test('plugin.json has exactly the agreed keys and values, and no component keys', () => {
  assert.deepEqual(Object.keys(plugin), ['name', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'skills']);
  assert.deepEqual(plugin, {
    name: 'karkhana',
    description: readJson('package.json').description,
    author: { name: 'cbeeswax' },
    homepage: 'https://github.com/cbeeswax/karkhana',
    repository: 'https://github.com/cbeeswax/karkhana',
    license: 'Unlicense',
    keywords: ['karkhana', 'software-factory', 'agents', 'code-review', 'github-issues'],
    skills: ['./.claude/skills/factory'],
  });
  for (const key of ['agents', 'hooks', 'commands', 'mcpServers', 'lspServers', 'outputStyles', 'version']) {
    assert.equal(Object.hasOwn(plugin, key), false, `plugin.json must not have "${key}"`);
  }
});

test('marketplace.json lists the one plugin at the repository root', () => {
  assert.deepEqual(Object.keys(marketplace), ['name', 'description', 'owner', 'plugins']);
  assert.equal(marketplace.name, 'karkhana');
  assert.equal(dig(marketplace, 'owner', 'name'), 'cbeeswax');
  const plugins = list(marketplace.plugins);
  assert.equal(plugins.length, 1);
  const entry = plugins[0];
  assert.ok(isPlain(entry));
  assert.deepEqual(Object.keys(entry), ['name', 'source']);
  assert.equal(entry.source, './');
  assert.equal(entry.name, plugin.name);
});

test('the skills path holds SKILL.md, and the root holds no default plugin component location', () => {
  const skillsPath = list(plugin.skills)[0];
  assert.equal(typeof skillsPath, 'string');
  const dir = resolve(repo, String(skillsPath));
  const rel = relative(repo, dir);
  assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), `${String(skillsPath)} must resolve inside the repository`);
  assert.ok(statSync(dir).isDirectory());
  assert.ok(existsSync(join(dir, 'SKILL.md')));
  for (const name of ['skills', 'agents', 'commands', 'hooks', 'bin', 'output-styles', 'workflows', 'themes', 'monitors', '.mcp.json', '.lsp.json']) {
    assert.equal(existsSync(join(repo, name)), false, `the repository root must not hold ${name}: Claude Code would load it from the plugin`);
  }
});

test('SKILL.md names the plugin root once, in the installer command', () => {
  assert.equal(skill.split(PLUGIN_ROOT).length - 1, 1);
  assert.ok(skill.includes(BOOTSTRAP), `SKILL.md must contain ${BOOTSTRAP}`);
});

test('SKILL.md checks the factory is installed before the skills step', () => {
  const installed = skill.search(/^## Is the factory installed here\?\r?$/m);
  const skills = skill.search(/^## Before the first job: skills\r?$/m);
  assert.ok(installed >= 0, 'the section "Is the factory installed here?" is missing');
  assert.ok(skills > installed, 'it must come before "Before the first job: skills"');
});

test('SKILL.md has an upgrade command row', () => {
  assert.match(skill, /^\| `upgrade` \|/m);
});

test('README gives the plugin install lines built from the manifest names, and the upgrade command', () => {
  const readme = read('README.md');
  for (const line of [
    `/plugin marketplace add cbeeswax/${String(marketplace.name)}`,
    `/plugin install ${String(plugin.name)}@${String(marketplace.name)}`,
    `/${String(plugin.name)}:factory upgrade`,
  ]) {
    assert.ok(readme.includes(line), `README.md must contain ${line}`);
  }
});

test('CLAUDE.md and AGENTS.md are identical', () => {
  assert.equal(read('CLAUDE.md'), read('AGENTS.md'));
});
