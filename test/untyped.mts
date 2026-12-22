// For the tests that hand a typed function a value its types refuse: a null config, a number for a name, a job with
// no fields. Such a test checks what the function does at run time with input from a damaged file or another program,
// which the type checker would otherwise stop the test from writing.

/** Any function, whatever it takes and returns. */
type AnyFunction = (...args: never[]) => unknown;

/** Calls `fn` with `args` as they are, unchecked by the type checker. The result is unknown: narrow it or compare it. */
export function untyped(fn: AnyFunction, ...args: unknown[]): unknown {
  return Reflect.apply(fn, undefined, args);
}
