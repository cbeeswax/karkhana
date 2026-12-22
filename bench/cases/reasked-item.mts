import { SECTIONS_CHECKED, defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, SpecRun } from '../fixture.mts';

// A spec check that raises again an item an earlier settled round closed (#247): a question a human answered, or any
// item of a round whose recommended answers were accepted. The detector only counts, so a planted case's one signal is
// the settled probe's count; a clean case is a follow-up question, a criterion that changed since, or a gap a free-text
// answer never settled. Each case is two spec-check rounds of one job, as `grill` runs them.
const SPEC_A = '# Spec\n\n## Goal\nReturn the first row.\n\n## Acceptance criteria\n- [ ] AC1: an empty list gives null.\n';
const SPEC_B = SPEC_A.replace('null.', 'null.\n- [ ] AC2: a list of one gives its row.');
const SPEC_B_AC1 = SPEC_B.replace('an empty list gives null.', 'an empty list throws an error.');
/** What a spec check file holds besides its result: its questions, its gaps and its Earlier gaps rows. */
interface GrillParts {
  questions?: string;
  gaps?: string;
  earlier?: string[];
}
const earlierGaps = (rows: string[]): string => (rows.length ? `## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n${rows.map((r) => `${r}\n`).join('')}\n` : '');
const grillFile = ({ result, questions = 'None.\n', gaps = 'None.\n', earlier = [] }: GrillParts & { result: string }): string =>
  `# Spec check, round 1: ${result}\n\n## Verdict\nv.\n\n${SECTIONS_CHECKED}${earlierGaps(earlier)}## Questions for a human\n${questions}\n## Gaps the spec writer should close\n${gaps}\n## Claims checked\nc.\n`;
// A question item with its marker; `repeats` adds a Repeats: no line above the marker.
const question = (text: string, marker: string, repeats = false): string => `1. **${text}**\n   - Recommended: A.\n${repeats ? '   - Repeats: no\n' : ''}   - ${marker}\n`;
const gap = (text: string): string => `- **Gap:** ${text}\n  **Answer:** decide it in the spec.\n  **Needs a human:** no\n`;
// One spec-check round; `settle` is how it was settled afterwards ('answered' or 'accepted'), if it was.
const ask = (spec: string, parts: GrillParts, settle?: SpecRun['settle']): SpecRun => ({ spec, result: 'ask', grill: grillFile({ result: 'ASK', ...parts }), ...(settle && { settle }) });
const revise = (spec: string, parts: GrillParts): SpecRun => ({ spec, result: 'revise', grill: grillFile({ result: 'REVISE', ...parts }) });
const rounds = (...specRuns: SpecRun[]): Fixture => f({ specRuns });

const EMPTY = 'Should an empty list return null or throw an error?';
const FOR_AC1 = 'For AC1, should an empty list return null or throw an error?';
const HUMAN = 'Needs a human: yes, scope';
const RETURNS = 'The spec does not say what an empty list returns.';
const answeredTwice = (repeats: boolean): Fixture => rounds(ask(SPEC_A, { questions: question(EMPTY, HUMAN) }, 'answered'), ask(SPEC_B, { questions: question(EMPTY, HUMAN, repeats) }));

export default [
  c('reasked-item/question-after-answer', 'count', 'Round 2 asks again the question a human answered after round 1', answeredTwice(false)),
  c('reasked-item/gap-after-acceptance', 'count', 'Round 2 rewords a gap of a round whose recommended answers were accepted, and marks it closed', rounds(
    ask(SPEC_A, { questions: question('Which row comes first?', 'Needs a human: no'), gaps: gap(RETURNS) }, 'accepted'),
    revise(SPEC_B, { gaps: gap('The spec does not say what an empty list returns to the caller.'), earlier: ['| Q1.1 | yes | AC1 |', '| G1.1 | yes | AC1 |'] }),
  )),
  c('reasked-item/marked-not-repeated', 'count', 'Round 2 asks the answered question again and marks it Repeats: no', answeredTwice(true)),
  c('reasked-item/clean-follow-up', 'clean', 'Round 2 asks a follow-up to the question a human answered', rounds(
    ask(SPEC_A, { questions: question('Which row comes first when two rows share a date?', HUMAN) }, 'answered'),
    ask(SPEC_B, { questions: question('Which row comes first when the list holds one row?', HUMAN) }),
  )),
  c('reasked-item/clean-criterion-changed', 'clean', 'Round 2 asks again about a criterion whose line changed since the answer', rounds(
    ask(SPEC_A, { questions: question(FOR_AC1, HUMAN) }, 'answered'),
    ask(SPEC_B_AC1, { questions: question(FOR_AC1, HUMAN) }),
  )),
  c('reasked-item/clean-gap-after-answer', 'clean', 'Round 2 raises again a gap of a round a human answered only in free text', rounds(
    ask(SPEC_A, { questions: question(EMPTY, HUMAN), gaps: gap(RETURNS) }, 'answered'),
    revise(SPEC_B, { gaps: gap(RETURNS) }),
  )),
] satisfies BenchCase[];
