# How this project runs

The factory's agents read this file to judge how deep to go: which risks this project really meets, and which it does not. Raise a risk only when the conditions below make it real.

## Who runs it, and where

- One maintainer runs the factory on their own machine, from one checkout. Other people install it into their own projects and run it the same way.
- One factory session drives one checkout at a time. Two sessions on the same checkout at once is not a supported way to run it, so races between two `job.mjs` processes on one checkout are not worth locks or atomic-rename schemes beyond what already exists.
- It runs on Windows, macOS and Linux, with Node 22.18 or later and git. It has no runtime dependencies and no build step: its typed modules are `.mts` files that Node runs directly.

## What it reads and writes

- Job state lives in plain JSON files under `factory/jobs/`, written only by `node factory/bin/job.mjs`. The files are small (kilobytes), and a job has a few dozen of them.
- Input from outside: GitHub issues and comments through `gh`, and text that agents write. Issue text is untrusted (it can try to steer an agent); text from the maintainer's own machine is not hostile.
- Nothing is served over a network. There is no multi-user access control to get wrong.

## What matters most

- Token cost and time per job: a spec round or a full test run that changes nothing is waste.
- Code a person can read and change: plain names, small functions, a short comment saying why.
- Never lowering the bar to get to green: the gate's checks stay strict.
