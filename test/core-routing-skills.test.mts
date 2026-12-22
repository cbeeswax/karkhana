// Tests of missing skills and their install command, in factory/lib/core/routing/skills.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  installCommand,
  missingSkills,
} from '../factory/lib/core.mts';

test('skills: finds what is missing and builds a safe install command', () => {
  const sources = [{ source: 'a/b', skills: ['one', 'two'] }, { source: 'c/d', skills: ['three'] }];
  assert.deepEqual(missingSkills(sources, ['one', 'three']), [{ source: 'a/b', skills: ['two'] }]);
  assert.deepEqual(missingSkills(sources, ['one', 'two', 'three']), []);
  assert.equal(installCommand('npx -y skills add', 'a/b', ['one', 'two']), 'npx -y skills add a/b --skill one two -a claude-code --copy -y');
  assert.throws(() => installCommand('npx -y skills add', 'a/b; rm -rf .', ['one']), /Unsafe skill source/);
  assert.throws(() => installCommand('npx -y skills add', 'a/b', ['one && evil']), /Unsafe skill name/);
});
