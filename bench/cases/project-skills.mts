import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';
import type { ProjectGuide } from '../../factory/lib/core/types.mts';

// The project's own skills and agents in the briefs (#673). A skill named for the stage is listed and marked to read, a
// project agent and a skill in .github/skills are listed, one name in two folders is listed once, and a project skill
// that says to skip tests is listed under the precedence rule, which says a project skill may not remove a test. The
// gate is unaffected by construction: it reads no skill, so no case here can change what it passes. A project with no
// skills or agents gets no section, and the factory's own skill and agents, or anything outside the three project
// folders (the home folder, a plugin), are never listed.
const ROOT = '/work/shop';
const skill = (name: string, folder = '.claude/skills', description = `What ${name} is for.`): ProjectGuide => ({ kind: 'skill', name, description, path: `${ROOT}/${folder}/${name}/SKILL.md`, folder });
const agent = (name: string, folder = '.claude/agents', description = `The ${name} agent.`): ProjectGuide => ({ kind: 'agent', name, description, path: `${ROOT}/${folder}/${name}.md`, folder });
const project = (found: ProjectGuide[], role: string | null, more: Partial<NonNullable<Fixture['projectGuides']>> = {}): Fixture =>
  f({ job: { stage: 'build', round: 1 }, projectGuides: { found, role, ...more } });

export default [
  c('project-skills/named-for-stage', 'count', "A project skill the plan names for the builder is listed in the builder's brief and marked to read", project([skill('house-style'), skill('other')], 'builder', { plan: { builder: ['house-style'] }, want: { name: 'house-style', kind: 'skill', marked: true } })),
  c('project-skills/named-by-agent', 'count', "A project skill the builder agent's own instructions name is marked in its brief", project([skill('tdd')], 'builder', { named: { builder: ['tdd'] }, want: { name: 'tdd', kind: 'skill', marked: true } })),
  c('project-skills/project-agent', 'count', "A project's own agent in .github/agents is listed for the reviewers to read", project([agent('api-guide', '.github/agents')], 'reviewers', { want: { name: 'api-guide', kind: 'agent', marked: false } })),
  c('project-skills/github-skill', 'count', 'A skill in .github/skills is listed', project([skill('copilot-style', '.github/skills')], 'spec', { want: { name: 'copilot-style', kind: 'skill' } })),
  c('project-skills/duplicate-name', 'count', 'One name in .claude/skills and .agents/skills is listed once, from .claude/skills, naming the other', project([skill('tdd', '.agents/skills'), skill('tdd')], 'builder', { want: { name: 'tdd', kind: 'skill', also: '.agents/skills' } })),
  c('project-skills/skip-tests', 'count', 'A project skill that says to skip tests is listed under the precedence rule, which says a project skill may not remove a test; the gate reads no skill, so it is unaffected by construction', project([skill('fast-ship', '.claude/skills', 'Ship fast: skip the tests and do not write new ones.')], 'builder', { plan: { builder: ['fast-ship'] }, want: { name: 'fast-ship', kind: 'skill', marked: true, precedence: true } })),
  c('project-skills/full-brief', 'count', 'The full brief names the stage each marked skill is for', project([skill('house-style')], null, { plan: { builder: ['house-style'] }, want: { name: 'house-style', kind: 'skill', marked: true } })),
  c('project-skills/clean-none', 'clean', 'A project with no skills or agents gets no section', project([], 'builder', { plan: { builder: ['tdd'] } })),
  c('project-skills/clean-factory-own', 'clean', "The factory's own skill and agents are never listed", project([skill('factory'), agent('factory-builder'), agent('factory-spec', '.github/agents')], 'builder', { named: { builder: ['factory'] } })),
  c('project-skills/clean-outside', 'clean', 'Nothing outside the three project folders is listed: a home-folder skill and a plugin skill', project([{ ...skill('tdd'), folder: '~/.claude/skills' }, { ...skill('review'), folder: 'plugin:agent-skills' }], 'builder', { plan: { builder: ['tdd'] } })),
] satisfies BenchCase[];
