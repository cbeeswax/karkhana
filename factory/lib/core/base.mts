// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { createHash } from 'node:crypto';
import type { BinaryLike } from 'node:crypto';

// Line breaks any reader might split on, and other control characters: never inside a rendered line.
export const LINE_BREAKERS = /[\x00-\x1f\x7f\x85\u2028\u2029]/g;

/** The SHA-256 of `text`, as lower-case hex. */
export const sha256 = (text: BinaryLike): string => createHash('sha256').update(text).digest('hex');

/** How an id is written in text: `#12` for a number, `PROJ-123` as it is for a key. */
export const ticketRef = (id: unknown): string => (typeof id === 'number' ? `#${id}` : String(id));
