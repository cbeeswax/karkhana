// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.

// Line breaks any reader might split on, and other control characters: never inside a rendered line.
export const LINE_BREAKERS = /[\x00-\x1f\x7f\x85\u2028\u2029]/g;
