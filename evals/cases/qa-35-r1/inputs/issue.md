# Do not run code suppression rules on Markdown

https://github.com/cbeeswax/software-factory/issues/35

## Problem

The slop scan's suppression rule (`lint-suppression`) runs on every changed file, including Markdown. In job #24, the gate failed on README.md because a sentence was appended to the line that documents the suppression markers. The builder had to rework the text around the rule (lesson L6).

## What done looks like

- Rules declare which file kinds they apply to; suppression and code-debris rules skip Markdown and other prose.
- The secrets scan still runs on every file, including Markdown.
- Tests: a README mentioning a suppression marker passes; a secret in a README still fails.
- A benchmark false-positive case for this.

---
Found while the factory was improving itself.
