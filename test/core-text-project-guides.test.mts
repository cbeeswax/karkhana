// Tests of factory/lib/core/text/project-guides.mts (#673): the brief's "## Project skills and agents" section, the
// front matter reader, the skill names an agent's own instructions mention and the agents a brief role follows.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_AGENT_FOLDERS,
  PROJECT_GUIDES_MAX,
  PROJECT_SKILL_FOLDERS,
  guideAgentsFor,
  guideFront,
  projectGuideLines,
  renderBrief,
  renderBriefs,
  skillsNamedInAgent,
} from '../factory/lib/core.mts';
import type { ProjectGuide, ProjectGuides } from '../factory/lib/core/types.mts';
import { briefJob } from './core-shared.mts';

const ROOT = '/work/shop';
const skill = (name: string, folder = '.claude/skills', description: string | null = `What ${name} is for.`): ProjectGuide => ({ kind: 'skill', name, description, path: `${ROOT}/${folder}/${name}/SKILL.md`, folder });
const agent = (name: string, folder = '.claude/agents', description: string | null = `The ${name} agent.`): ProjectGuide => ({ kind: 'agent', name, description, path: `${ROOT}/${folder}/${name}.md`, folder });
const entries = (lines: string[]): string[] => lines.filter((l) => l.startsWith('- '));
const section = (text: string): string => {
  const at = text.indexOf('## Project skills and agents');
  if (at < 0) return '';
  const next = text.indexOf('\n## ', at + 1);
  return text.slice(at, next < 0 ? undefined : next);
};

test('the precedence folders are one list each, in the fixed order (#673)', () => {
  assert.deepEqual(PROJECT_SKILL_FOLDERS, ['.claude/skills', '.github/skills', '.agents/skills']);
  assert.deepEqual(PROJECT_AGENT_FOLDERS, ['.claude/agents', '.github/agents', '.agents']);
});

test('no project skill or agent gives no section; neither does anything that is not a list of them', () => {
  for (const found of [[], null, undefined, 'x', [{}], [{ kind: 'skill', name: 'a', path: '/a', folder: '/home/me/.claude/skills' }]]) {
    assert.deepEqual(projectGuideLines(found, 'builder', null, null), [], JSON.stringify(found));
  }
});

test('the factory skill and the factory agents are never listed', () => {
  const found = [skill('factory'), { ...skill('orchestrate'), path: `${ROOT}/.claude/skills/factory/SKILL.md` }, agent('factory-builder'), { ...agent('helper'), path: `${ROOT}/.github/agents/factory-spec.agent.md`, folder: '.github/agents' }];
  assert.deepEqual(projectGuideLines(found, 'builder', null, null), []);
  assert.deepEqual(entries(projectGuideLines([...found, skill('house-style')], 'builder', null, null)).length, 1);
});

test('a skill named for the stage is marked and listed first; the rule stands above the list', () => {
  const found = [skill('alpha'), skill('tdd', '.github/skills'), agent('api-guide', '.github/agents')];
  const lines = projectGuideLines(found, 'builder', { builder: ['tdd'], spec: ['alpha'] }, { builder: [] });
  assert.equal(lines[0], '## Project skills and agents');
  const rule = lines.findIndex((l) => l.includes("the project's wins, except where following it would lower security or privacy"));
  assert.ok(rule > 0 && rule < lines.findIndex((l) => l.startsWith('- ')), 'the rule comes before the list');
  for (const words of ['the gate and its checks', 'tests written first and seen to fail', 'function contracts', 'the slop rules', 'human approval where the rules ask for it', 'It may not skip a stage, weaken or remove a check or a test', 'say so in your note: which instruction, and why']) {
    assert.ok(lines[rule]?.includes(words), words);
  }
  assert.deepEqual(entries(lines), [
    `- \`tdd\` (skill; read this): What tdd is for. File: \`${ROOT}/.github/skills/tdd/SKILL.md\``,
    `- \`alpha\` (skill): What alpha is for. File: \`${ROOT}/.claude/skills/alpha/SKILL.md\``,
    `- \`api-guide\` (agent): The api-guide agent. File: \`${ROOT}/.github/agents/api-guide.md\``,
  ]);
  assert.equal(lines.at(-1), '');
});

test("a name the role's agents mention is marked too; the full brief names the roles each is named for", () => {
  const found = [skill('function-contracts'), skill('other')];
  const named = { builder: ['function-contracts', 'not-here'], reviewers: ['function-contracts'], approver: [] };
  assert.match(entries(projectGuideLines(found, 'builder', null, named))[0] ?? '', /^- `function-contracts` \(skill; read this\)/);
  assert.match(entries(projectGuideLines(found, 'design', null, named))[0] ?? '', /^- `function-contracts` \(skill\):/);
  assert.match(entries(projectGuideLines(found, null, { spec: ['other'] }, named)).join('\n'), /`function-contracts` \(skill; named for builder, reviewers\)[\s\S]*`other` \(skill; named for spec\)/);
});

test('one name in two project folders is listed once, from the first folder in the fixed order, naming the others', () => {
  const found = [skill('tdd', '.agents/skills'), skill('tdd', '.github/skills'), skill('tdd'), agent('tdd', '.agents')];
  const listed = entries(projectGuideLines(found, 'builder', null, null));
  assert.deepEqual(listed, [
    `- \`tdd\` (skill; also in \`.github/skills\` and \`.agents/skills\`, not listed again): What tdd is for. File: \`${ROOT}/.claude/skills/tdd/SKILL.md\``,
    `- \`tdd\` (agent): The tdd agent. File: \`${ROOT}/.agents/tdd.md\``,
  ]);
  // The order of the input does not change the section.
  assert.deepEqual(projectGuideLines([...found].reverse(), 'builder', null, null), projectGuideLines(found, 'builder', null, null));
});

test('a file without a description is listed with its name; a long one is cut to one bounded line', () => {
  const long = `${'word '.repeat(80)}\nsecond line`;
  const listed = entries(projectGuideLines([skill('bare', '.claude/skills', null), skill('long', '.claude/skills', long)], 'builder', null, null));
  assert.equal(listed[0], `- \`bare\` (skill): File: \`${ROOT}/.claude/skills/bare/SKILL.md\``);
  const text = /\): (.*) File: /.exec(listed[1] ?? '')?.[1] ?? '';
  assert.ok(text.length <= 200 && text.endsWith('...') && !text.includes('\n'), text);
});

test('a description the secrets scan or the personal-data check matches is withheld; a name or path it matches is left out and counted', () => {
  const key = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('');
  const found = [skill('leaky', '.claude/skills', `Use key ${key} to deploy.`), skill('mail', '.claude/skills', 'Write to someone@example.org for help.'), skill(key), { ...skill('pathy'), path: `${ROOT}/.claude/skills/${key}/SKILL.md` }];
  const lines = projectGuideLines(found, 'builder', null, null);
  const text = lines.join('\n');
  assert.ok(!text.includes(key) && !text.includes('someone@example.org'), text);
  assert.equal(entries(lines).filter((l) => l.includes('Its description is withheld')).length, 2);
  assert.ok(lines.includes('- 2 left out: the secrets scan or the personal-data check matched the name or the path.'));
});

test('past the cap the rest are counted on one line, the marked ones kept', () => {
  const found = Array.from({ length: PROJECT_GUIDES_MAX + 3 }, (_, i) => skill(`s${String(i).padStart(2, '0')}`));
  const lines = projectGuideLines(found, 'builder', { builder: ['s27'] }, null);
  const listed = entries(lines);
  assert.equal(listed.length, PROJECT_GUIDES_MAX + 1);
  assert.match(listed[0] ?? '', /^- `s27` \(skill; read this\)/);
  assert.equal(listed.at(-1), `- 3 more not listed: the section lists at most ${PROJECT_GUIDES_MAX}.`);
  assert.equal(entries(projectGuideLines(found.slice(0, 3), 'builder', null, null, 2)).at(-1), '- 1 more not listed: the section lists at most 2.');
});

test('guideFront reads name and description from the front matter only', () => {
  assert.deepEqual(guideFront('---\nname: tdd\ndescription: "Test first."\n---\n# Body\ndescription: not this\n'), { name: 'tdd', description: 'Test first.' });
  assert.deepEqual(guideFront('---\r\nname: x\r\ndescription: >\r\n  folded\r\n  text\r\n---\r\n'), { name: 'x', description: 'folded text' });
  assert.deepEqual(guideFront('---\nname: y\ndescription: one\n  continued\nother: z\n---\n'), { name: 'y', description: 'one continued' });
  for (const none of ['# No front matter\nname: a', '', null, 42, '---\nname:\n---\n']) assert.deepEqual(guideFront(none), { name: null, description: null }, String(none));
});

test("skillsNamedInAgent takes the backticked names of the agent's ## Skills section, once each", () => {
  const text = '# A\n\nUse `not-this`.\n\n## Skills\n\nRead `tdd` and `code-review`, then `tdd` again.\n\n## Next\n\n`later`\n';
  assert.deepEqual(skillsNamedInAgent(text), ['tdd', 'code-review']);
  assert.deepEqual(skillsNamedInAgent('no section'), []);
  assert.deepEqual(skillsNamedInAgent(undefined), []);
});

test("guideAgentsFor names each role's factory agents, and the job's reviewers for the reviewers brief", () => {
  assert.deepEqual(guideAgentsFor('builder', null), ['factory-builder']);
  assert.deepEqual(guideAgentsFor('approver', null), ['factory-approver']);
  assert.deepEqual(guideAgentsFor('reviewers', ['code', 'qa', 'code', 'house']), ['factory-reviewer-code', 'factory-reviewer-qa', 'factory-reviewer-custom']);
  for (const role of ['nobody', null, '__proto__', 'toString']) assert.deepEqual(guideAgentsFor(role, ['code']), [], String(role));
});

test('the briefs carry the section after the team guidelines; plan skills the project lacks are not mentioned; no guides changes nothing', () => {
  const guides: ProjectGuides = { found: [skill('house-style')], named: {} };
  const job = { ...briefJob, plan: { ...briefJob.plan, skills: { builder: ['tdd', 'house-style'] } } };
  const files = renderBriefs(job, [], undefined, [], null, null, false, false, false, ['builder'], null, guides);
  for (const [name, text] of Object.entries(files)) {
    assert.ok(text.includes('## Project skills and agents'), name);
    assert.ok(text.indexOf('## Team guidelines') < text.indexOf('## Project skills and agents'), name);
    assert.doesNotMatch(text, /`tdd`|Skills that fit|harness/, name);
  }
  assert.match(section(files['brief-builder.md'] ?? ''), /`house-style` \(skill; read this\)/);
  assert.match(section(files['brief-spec.md'] ?? ''), /`house-style` \(skill\):/);
  assert.equal(renderBrief(job, [], undefined, [], 'builder', null, null, false, false, false, [], null, null), renderBrief(job, [], undefined, [], 'builder'));
  assert.equal(renderBrief(job, [], undefined, [], 'builder', null, null, false, false, false, [], null, { found: [], named: {} }), renderBrief(job, [], undefined, [], 'builder'));
});
