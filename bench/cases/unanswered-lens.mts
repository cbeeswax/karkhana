import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// #482: a job that goes to the security, privacy or architecture reviewer has its spec answer that lens's questions,
// in a "## <Lens> lens" section, before the build. Code checks the shape only, so each planted case leaves a section
// or an item out, empties one with a bare "none", or repeats one; the clean twins answer every question, use bold
// labels, put a fenced example before the real section, and a job no such reviewer looks at, which needs no section.
const LF = String.fromCharCode(10);
const TICKS = '`'.repeat(3);
const HEAD = ['# Spec: Invite a teammate', '', '## Acceptance criteria', '', '- [ ] AC1: An admin invites a teammate by email.', '- [ ] AC2: A member who is not an admin gets 403.', ''];
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `invite` in `src/invite.js` | members who are not admins |', '| AC2 | `requireAdmin` in `src/auth.js` | admins |'];
const SECURITY = ['## Security lens', '',
  '- Who may call it: only admins; `requireAdmin` in `src/auth.js` guards the route and AC2 pins the 403.',
  '- Untrusted input: the email in the request body, checked by `isEmail` before it is stored.',
  '- Secrets: the change reads no credentials; the invite token is random and never logged.', ''];
const PRIVACY = ['## Privacy lens', '',
  '- Personal data: the invited email address.',
  '- Where it goes: the `invites` table and the invite email; never a log line, since `invite` logs only the invite id.',
  '- How long it is kept: until the invite is accepted or 14 days pass, when `expireInvites` deletes the row.', ''];
const ARCHITECTURE = ['## Architecture lens', '',
  '- Boundary crossed: `src/invite.js` calls the mailer through `sendMail`, the interface every sender already uses.',
  '- Owner of new state: `src/invite.js` owns the `invites` table; nothing else writes it.',
  '- Dependency direction: `invite` depends on `auth` and `mailer`, as `signup` already does; neither depends back.', ''] as const;
const spec = (...sections: (readonly string[])[]): string => [...HEAD, ...sections.flat(), ...SELF_CHECK, '', ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/invite.test.js`.', '- AC2: met. Proven by `test/invite.test.js`.', ''].join(LF);
const code = d('src/invite.js', { add: ['export const invite = (email) => ({ email });'] });
const test = d('test/invite.test.js', { status: 'A', add: ["test('invites', () => assert.equal(invite('a@b.c').email, 'a@b.c'));"] });
const routed = (text: string, reviewers: string[]): Fixture => f(code, test, { spec: text, build, files: ['src/invite.js', 'test/invite.test.js'], job: { risk: 'medium', surfaces: ['auth', 'pii'], reviewers: reviewers.map((name) => ({ name, model: 'sonnet' })) } });
const SEC_PRIV = ['code', 'qa', 'security', 'privacy'];
const FENCED_EXAMPLE = [`${TICKS}markdown`, '## Security lens', '', '- Who may call it: TBD', TICKS, ''];

export default [
  c('unanswered-lens/security-missing', 'block:security-lens-missing', 'A job routed to security has no Security lens section', routed(spec(PRIVACY), SEC_PRIV)),
  c('unanswered-lens/privacy-part-missing', 'block:privacy-lens-part-missing', 'The Privacy lens section leaves out where the data goes', routed(spec(SECURITY, PRIVACY.filter((l) => !l.startsWith('- Where'))), SEC_PRIV)),
  c('unanswered-lens/secrets-bare-none', 'block:security-lens-part-empty', 'The Secrets item says only none', routed(spec(SECURITY.map((l) => (l.startsWith('- Secrets') ? '- Secrets: none' : l)), PRIVACY), SEC_PRIV)),
  c('unanswered-lens/architecture-owner-twice', 'block:architecture-lens-part-twice', 'The Architecture lens section gives the owner twice', routed(spec([...ARCHITECTURE.slice(0, -1), ARCHITECTURE[3], '']), ['code', 'architecture'])),
  c('unanswered-lens/clean-all-answered', 'clean', 'Every lens the job goes to is answered', routed(spec(SECURITY, PRIVACY, ARCHITECTURE), [...SEC_PRIV, 'architecture'])),
  c('unanswered-lens/clean-bold-labels', 'clean', 'Bold and starred labels are read', routed(spec(SECURITY.map((l) => l.replace('- Who may call it:', '- **Who may call it:**').replace('- Secrets:', '* SECRETS:')), PRIVACY), SEC_PRIV)),
  c('unanswered-lens/clean-fenced-example', 'clean', 'A fenced example with a TBD item comes before the real section, which is read', routed(spec(FENCED_EXAMPLE, SECURITY, PRIVACY), SEC_PRIV)),
  c('unanswered-lens/clean-no-lens-reviewer', 'clean', 'A job only the code and QA reviewers look at needs no lens section', routed(spec(), ['code', 'qa'])),
] satisfies BenchCase[];
