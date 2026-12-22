import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Spec rounds spent on gaps (#399). A gap that changes the design takes another spec round (counted); gaps the builder
// can close while building go to build with no spec round, so the clean cases count nothing.
const gap = (builder: string | null, human = 'no'): string => [
  '- **Gap:** what an empty list returns.',
  '  **Answer:** return null. **Evidence:** conventional default.',
  `  **Needs a human:** ${human}`,
  ...(builder ? [`  **Builder can close:** ${builder}`] : []),
].join('\n');
const grill = (...gaps: string[]): string => ['# Spec check, round 1: REVISE', '', '## Verdict', 'Gaps.', '', '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close', ...gaps, '', '## Claims checked', 'Nothing.', ''].join('\n');
const route = (text: string): Fixture => f({ specRoute: { grill: text } });

export default [
  c('builder-gaps/design-gap', 'count', 'A gap that changes the design goes back to the spec writer', route(grill(gap('no')))),
  c('builder-gaps/one-design-gap-of-two', 'count', 'One builder-closable gap and one design gap: the round goes to the spec writer', route(grill(gap('yes'), gap('no')))),
  c('builder-gaps/unmarked', 'count', 'A gap with no Builder can close marker goes to the spec writer, as before', route(grill(gap(null)))),
  c('builder-gaps/clean-builder-closable', 'clean', 'Every gap is builder-closable: the job goes to build, no spec round', route(grill(gap('yes')))),
  c('builder-gaps/clean-two-closable', 'clean', 'Two builder-closable gaps: still no spec round', route(grill(gap('yes'), gap('yes')))),
] satisfies BenchCase[];
