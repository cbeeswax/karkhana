import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// A local split's child skips intake only when its ticket carries a complete, valid classification
// (decideTicketIntake). Each planted ticket breaks the classification one way, so the child must run intake instead;
// the clean twins are a valid classification, one with no surfaces, and a ticket with none at all.
const C = { type: 'feature', risk: 'medium', pain: 'low', surfaces: ['logic', 'api'] };
const BODY = 'Build this piece; it is done when its acceptance checks pass.';
const ticket = (classification?: unknown): Fixture => f({ ticket: { key: 'api', title: 'Billing API', body: BODY, dependsOn: [], ...(classification === undefined ? {} : { classification }) } });
const { pain, ...noPain } = C;

export default [
  c('prescoped-ticket/no-pain', 'block:invalid-classification', `The classification leaves out pain (intake would default it to ${pain}), so the child may not skip intake`, ticket(noPain)),
  c('prescoped-ticket/unknown-surface', 'block:invalid-classification', 'The classification lists a surface that is not one of SURFACES', ticket({ ...C, surfaces: ['logic', 'billing'] })),
  c('prescoped-ticket/unknown-risk', 'block:invalid-classification', 'The classification rates the risk with a word that is not low, medium or high', ticket({ ...C, risk: 'severe' })),
  c('prescoped-ticket/surfaces-string', 'block:invalid-classification', 'The classification gives surfaces as one comma-separated string, not a list', ticket({ ...C, surfaces: 'logic,api' })),
  c('prescoped-ticket/extra-key', 'block:invalid-classification', 'The classification has a key the factory does not read, a misspelt surfaces', ticket({ ...C, surface: 'ui' })),
  c('prescoped-ticket/clean-complete', 'clean', 'A complete, valid classification: the child starts planned', ticket(C)),
  c('prescoped-ticket/clean-no-surfaces', 'clean', 'A valid classification that touches no surface', ticket({ ...C, surfaces: [] })),
  c('prescoped-ticket/clean-no-classification', 'clean', 'A ticket with no classification runs intake, which is not a refusal', ticket(undefined)),
] satisfies BenchCase[];
