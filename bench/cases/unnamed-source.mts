import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// #728: a reader must be able to follow every source a spec rests on. spec-done flags a spec that cites one by a bare
// phrase with nothing in the same paragraph naming it. Planted: a Goal resting on "the article", a Decisions row on
// "the RFC", a list item on "the design doc", a plan on "the paper" with the link two paragraphs away, a Sources section
// that does not clear a phrase in the Goal, and "the study" beside a one-word quote. Clean: each phrase named by a link,
// an issue, a path, a quoted title and an RFC number in its own paragraph; the phrase inside code; and a bare phrase under off.
const LF = String.fromCharCode(10);
const spec = (...body: string[]): string => ['# Spec: Retry failed uploads', '', '## Goal', '', ...body, '', '## Acceptance criteria', '', '- [ ] AC1: A failed upload is retried three times.', ''].join(LF);
const cited = (mode: 'off' | 'flag', ...body: string[]): Fixture => f({ unnamedSource: { spec: spec(...body), mode } });
const flagged = (...body: string[]): Fixture => cited('flag', ...body);

export default [
  c('unnamed-source/bare-article', 'count', 'The Goal rests on "the article" and names no article', flagged('Retry with backoff, as the article recommends.')),
  c('unnamed-source/bare-rfc', 'count', 'A Decisions row cites "the RFC" without its number', flagged('Retry only idempotent requests.', '', '## Decisions', '', '| Decision | Why |', '|---|---|', '| Retry PUT, not POST | the RFC says PUT is idempotent |')),
  c('unnamed-source/bare-design-doc', 'count', 'A list item cites "the design doc" with the path in the next item', flagged('- Keep the queue as the design doc describes.', '- See `docs/upload-queue.md` for the queue.')),
  c('unnamed-source/link-far-away', 'count', 'The link to the paper is two paragraphs from "the paper"', flagged('Use jittered backoff, as the paper shows.', '', 'The queue keeps order.', '', 'https://example.com/backoff.pdf')),
  c('unnamed-source/sources-section-elsewhere', 'count', 'A Sources section does not name the source "the research" in the Goal rests on', flagged('Three retries is enough, the research says.', '', '## Sources', '', '- "Exponential Backoff And Jitter", https://example.com/backoff')),
  c('unnamed-source/one-word-quote', 'count', 'A one-word quote is no title for "the study"', flagged('Users give up after three tries, as the study found ("abandonment").')),
  c('unnamed-source/clean-link', 'clean', 'The article is linked in its own paragraph', flagged('Retry with backoff, as the article [Exponential Backoff And Jitter](https://example.com/backoff) recommends.')),
  c('unnamed-source/clean-issue', 'clean', 'The design doc is named by its issue', flagged('Keep the queue as the design doc in #412 describes.')),
  c('unnamed-source/clean-path', 'clean', 'The research is named by its file path', flagged('Three retries is enough, the research in docs/research/retries.md says.')),
  c('unnamed-source/clean-title', 'clean', 'The talk is named by its quoted title', flagged('As the talk "Designing Resilient Uploads" showed, users retry by hand.')),
  c('unnamed-source/clean-rfc', 'clean', 'The RFC is named by its number', flagged('Retry only idempotent methods, as the RFC defines them (RFC 9110, section 9.2.2).')),
  c('unnamed-source/clean-code', 'clean', 'The phrase is inside code, not prose', flagged('The log line reads `retrying as the paper says`.', '', '```', 'see the article', '```')),
  c('unnamed-source/clean-off', 'clean', 'A bare phrase under specSources.mode off', cited('off', 'Retry with backoff, as the article recommends.')),
] satisfies BenchCase[];
