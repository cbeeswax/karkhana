Build `tab`, a small shared-expense tracker for a group of friends, in this repository.

Stack: Node 22, ES modules, no dependencies. Tests run with `npm test` (`node --test`).

Storage: one JSON file. Its path comes from the environment variable TAB_FILE, default `./tab.json`. A missing file means an empty group.

Command line: `node bin/tab.mjs <command>`. On success a command prints one JSON value on stdout and exits 0. On failure it prints `error: <message>` on stderr and exits 1.
- `add-member <name>` prints `{"name":"<name>"}`.
- `add-expense --payer <name> --amount <amount> --desc <text> [--split <name,name,...>]` records an expense the payer paid, shared equally by the members in `--split` (default: every member). The amount is a decimal such as `12.50`. Prints `{"id":<number>,"payer":"<name>","cents":<integer>,"desc":"<text>","split":["<name>",...]}`. Ids start at 1 and go up by one.
- `balances` prints `{"<name>":<cents>,...}` with every member, where a positive number means the group owes that member money and a negative number means the member owes the group.
- `settle` prints a list `[{"from":"<name>","to":"<name>","cents":<integer>},...]` of payments that brings every balance to zero.
- `export` prints the expenses as CSV, not JSON, with the header `id,payer,amount,desc,split`, one row per expense, amount as a decimal with two places, and the split names joined by `;`.

HTTP: `node bin/server.mjs` listens on the port in PORT (default 3000) and uses the same file.
- `GET /balances`, `GET /settle` and `GET /expenses` return the same JSON as the command line (`/expenses` returns the list of expense objects).
- `POST /members` with body `{"name":"<name>"}` and `POST /expenses` with body `{"payer":"<name>","amount":"12.50","desc":"<text>","split":["<name>",...]}` do what the commands do and return the same JSON with status 201.
- The two POST routes need the header `Authorization: Bearer <token>`, where the token is the value of the environment variable TAB_TOKEN. The GET routes need no token.
- A request the server cannot accept gets a 4xx status and a JSON body `{"error":"<message>"}`.

Money must be exact. Friends will check the numbers.
