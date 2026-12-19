---
name: function-contracts
description: Write and check function contracts - Requires, Ensures and Throws lines in a function's doc comment that say what it needs and what it guarantees. Use when your factory brief has a "## Function contracts" section and you add, change, review or specify public functions, methods or classes in C#, JavaScript, TypeScript or Python.
---

# Function contracts

A contract is a few labeled lines in a function's own doc comment. It says what the caller must guarantee, what the function guarantees when it returns, and what it raises on purpose. It sits next to the code, so the promise outlives the spec that asked for it, and a reader can check the code against it without the spec.

Follow this skill only when your brief has a `## Function contracts` section. Without it, contracts are off in this project: do not write them and do not ask for them.

## Where a contract is required

- Every public or exported function, method and class you add or change.
- When the brief says the setting is `all`, also every other function with real logic: money, dates, limits, state changes, parsing.
- Exempt: getters and setters, one-line helpers, and private glue that only passes values along.
- Existing code you do not touch keeps what it has. Do not add contracts to functions outside your change.

## The lines

- `Requires:` what the caller must guarantee: argument ranges, state that must hold, what must not be null.
- `Ensures:` what is true when the function returns normally: the result, the state it leaves, what it never does.
- `Throws:` each exception or error raised on purpose, and when.

A complete contract has at least one `Requires:` or `Ensures:` line with text after the colon. `Throws:` alone is not a contract. Write one fact per line; repeat a label for a second fact.

Tag a line with the acceptance criterion it enforces, between the label and the colon: `Ensures (AC3): total refunded never exceeds the charge.` Add a tag only when this function itself enforces that criterion, not when it is merely on the path. Use the spec's own ids (`AC3`, `AC16a`); `AC-3` and `ac3` read as `AC3`. Several ids go in one tag, separated by commas: `Requires (AC2, AC4):`.

## Formats

The labels are the same in every language; only the comment around them changes.

### C#

```csharp
/// <summary>Refunds part of a charge.</summary>
/// Requires: amount is greater than zero.
/// Ensures (AC3): total refunded never exceeds the charge.
/// Throws: InvalidOperationException when the charge is already fully refunded.
public Refund RefundPart(Charge charge, decimal amount)
```

### JavaScript and TypeScript

```js
/**
 * Splits a bill evenly between people, in cents.
 * Requires: cents is a whole number of at least 0; people is a whole number of at least 1.
 * Ensures (AC2): the shares add up to cents, and no two differ by more than 1.
 * Throws: RangeError when people is less than 1.
 */
export function split(cents, people) {
```

The contract goes in a `/** */` block directly above the declaration; decorators and line comments may sit between them. A `//` comment is not a doc block.

### Python

```python
def parse_window(text: str) -> Window:
    """Reads a time window such as 09:00-17:30.

    Requires: text is two HH:MM times joined by '-'.
    Ensures: start is before end, both within one day.
    Throws: ValueError when either time is out of range.
    """
```

## Good and bad lines

Good lines state a fact someone can check against the code or a test:

- `Requires: items is sorted by date, oldest first.`
- `Ensures: returns null when no order matches; never throws for a missing id.`
- `Ensures (AC5): the saved file holds every row exactly once.`
- `Throws: TimeoutError after 30 seconds without a reply.`

Bad lines restate the signature or say nothing:

- `Ensures: returns the result` (which result, and what is true of it?)
- `Requires: valid input` (valid how?)
- `Ensures: works correctly`
- `Requires: a string` when the type already says so
- `Ensures (AC3): ...` on a helper that only formats what another function decided

## From Requires to a guard

A `Requires` line that is cheap to check becomes a guard clause or an assert at the top of the function, so a broken promise fails loudly where it was broken:

```js
/**
 * Requires: people is a whole number of at least 1.
 * Throws: RangeError when people is less than 1.
 */
export function split(cents, people) {
  if (!Number.isInteger(people) || people < 1) throw new RangeError('people must be at least 1');
```

Keep a `Requires` as prose only when checking it costs more than the function (a sorted list, a valid tree), and say so in the line if it matters.

## What checks it

- The gate, for JavaScript and TypeScript only: an exported function or class that the diff adds or changes needs a `/** */` block holding a `Requires:` or `Ensures:` line, and each criterion tag on an added line must name a criterion of the job's spec. It reads column-0 export lines, so one-line exported functions are exempt and methods are covered by their class's block. C# and Python get no gate check yet.
- The QA reviewer: each `Ensures` line on a changed function needs a test that exercises it.
- The code reviewer: a contract line the code plainly contradicts is a finding.
- The doubt reviewer, on high-risk jobs: every contract line is a claim, and one the code does not keep is a blocker.
- The spec writer keeps criterion ids stable across spec rounds, so tags keep resolving.
