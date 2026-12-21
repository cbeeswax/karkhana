# How it learns

```mermaid
flowchart TD
  subgraph record["Recorded as it happens, by job.mjs"]
    gatefail["failed gate"]
    reviewfail["failed review"]
    gap["spec gap"]
    human["human feedback or answer"]
    sloppy["sloppy work caught by a check"]
  end
  record --> waits["finished job waits to be learned from"]
  corrected["a person changes the job's lines after it merged"] -->|job.mjs corrections or learn| waits
  waits -->|retroBatch jobs waiting, or /factory learn| retro("retro agent reads the batch")
  retro -->|one-off| drop(["no lesson"])
  retro -->|new, or seen in two jobs| lessons["lessons.json, tagged by agents, kinds of job, areas of code"]
  retro -->|known and repeated| seen["lesson seen again"]
  seen --> lessons
  lessons -->|filtered per role| briefs["brief-role.md of jobs planned later"]
  lessons -->|seen 3 times| waiting{{"waits for a check: ticket with a drafted check"}}
  waiting -->|lesson landed| check["slop rule, spec-done reader or gate check"]
  lessons -->|not sighted in retireAfterJobs jobs| archived["archived, out of briefs"]
  archived -->|seen again or unarchived| lessons
  classDef code fill:#e5e7eb,stroke:#374151,color:#111827
  classDef agent fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef human fill:#fef3c7,stroke:#b45309,color:#451a03
  classDef file fill:#f8fafc,stroke:#64748b,color:#0f172a,stroke-dasharray:3 3
  class gatefail,reviewfail,gap,human,sloppy,waits,seen,corrected code
  class retro agent
  class waiting human
  class lessons,briefs,archived,check file
```

Grey: `job.mjs` records it, no agent. Blue: the retro agent. Amber: waits for a person to land a check. Dashed boxes: what the factory keeps in `factory/memory/lessons.json` and hands to later jobs.

The factory keeps a record of its own mistakes and feeds them back into later jobs.

Separately, `job.sloppyWork` counts each time a code check caught an agent handing on sloppy work (a repeated spec check, a build note citing a file that is not committed); `job.mjs stats` reports it per stage, pooled and per month of job creation. A finished job with any sloppy work goes to retro even when it made no mistakes, and the retro reads it by kind and stage. `job.mjs stats` also reports `gapsPerSpecRound`: for each spec round number, how many questions and gaps the spec checks of that round raised and how many of them were new, so the effect of asking the spec check for every gap in one pass can be measured.

1. **Every failure is recorded as it happens.** A failed gate, a failed review, a gap the spec check found, a correction or answer from a human: the job script writes each one into the job's record. No agent has to remember to report it.
2. **A job that made mistakes or handed on sloppy work is not finished until it has been learned from.** After it merges or is rejected, it waits; once `memory.retroBatch` such jobs are waiting (10 by default), or when you run `/factory learn`, one retro agent reads them together, finds the causes, and decides for each mistake and each kind of sloppy work whether it is a one-off, something new worth remembering, or something the factory already knew and did anyway. A cause seen in two or more jobs of the batch is worth remembering.
3. **Lessons are stored in the repository.** `factory/memory/lessons.json` holds them, each tagged with the agents it is for and the kinds of job and areas of code it applies to. `factory/LESSONS.md` is the readable view. Commit both and the whole team's factory shares one memory.
4. **The next job is briefed with the lessons that apply to it.** A lesson about migrations reaches the builder of the next job that touches data, and does not clutter a CSS change. Each stage gets its own copy of the brief with only its skills and the lessons for it and for everyone, so a reviewer never reads the builder's lessons; the approver and decompose read the full brief. The lessons a job reads are fixed when it is planned, so a lesson another job records or edits meanwhile reaches only jobs planned afterwards.

   `plan.skills` keys that are not stage names appear only in the full brief. Lessons that match more of the job's areas of code come first, then the most-repeated, then the most recent; a lesson tagged with no area ranks as one that matches one area.
5. **A lesson that keeps recurring becomes a check.** When the same mistake happens three times despite the lesson, it waits for a check: the factory files a ticket with a drafted check (once the retro's jobs are marked learned) (a `slop.rules` entry, a `spec-done` reader or a gate check), and until someone records the check with `node factory/bin/job.mjs lesson landed`, every job whose brief carries the lesson must answer it in its spec check. A job planned while the lesson waited still answers it after the check lands, and a lesson that starts waiting mid-job holds only jobs planned afterwards. Closing the ticket without a check leaves the lesson waiting: record an existing check with `lesson landed`, or delete the advice with `lesson remove`.
6. **A lesson that stops firing is archived.** When the retro's jobs are marked learned, a lesson that no job sighted in the last `memory.retireAfterJobs` finished jobs it applies to (30 by default) is archived: it stays in `factory/memory/lessons.json`, is listed under "Archived" in `factory/LESSONS.md` and by `node factory/bin/job.mjs lesson list`, and is left out of the briefs of jobs planned from then on. Jobs are counted from this checkout's job folders, and only jobs that merged or were learned from, so a fresh clone archives nothing until jobs finish there. A lesson waiting for a check is never archived, and neither is one whose check landed: landed lessons stay in briefs. Seeing the mistake again (`lesson seen`, or a `lesson add` with the same text) brings the lesson back, and so does `node factory/bin/job.mjs lesson unarchive <id>`.
7. **A person's fix after the merge is a mistake too.** Within `learning.correctionWindowDays` (14) of a job's merge, `job.mjs corrections`, and `job.mjs learn` before it offers the retro, look for a person's commit that is mostly a change of the job's own lines: at least two of them, and at least half of what the commit changes. Factory jobs, reverts and lines moved elsewhere do not count. Each one is recorded once as a `human-correction` mistake naming the commit and sends the job back to the retro, which reads the commit to see what this project expected. What people write on the job's pull request in the same window (comments, reviews and line comments, from people, not bots, and not `/factory` commands) is recorded the same way, as a `human-review-comment` mistake, with the words in `pr-comments.md` for the retro. On GitHub and GitLab; GitLab marks no bot in a note, so only an access token's bot user is left out by name there, and other automation goes in `learning.ignoreAuthors`.
8. **What carrying a lesson costs is measured.** Every brief carries the lessons that apply, and on this repository that is about 20 KB per job. `job.mjs stats` lists, under `lessonCarry`, each lesson that a job's frozen lesson set carried: in how many jobs (`carried`), how many of those jobs made its mistake again anyway (`repeated`), and its size (`bytes`, and `bytesCarried` across all those jobs), largest first. A lesson that keeps repeating while carried is not working as text, and needs a check (step 4). Whether carrying lessons helps at all is measured on the eval set: run the same cases with `--lessons off` and compare (see [production](production.md)). Archiving on that evidence is not automatic yet.

You can teach it directly too: `/factory lessons` lists what it knows, and `node factory/bin/job.mjs lesson add --text "..." --agents builder` adds one.

## Research notes

Facts that took research to find (how a tool behaves on each version, a file format) can be kept with their source: `node factory/bin/job.mjs note add --topic node/test-runner/only-flag --fact "..." --source <url, command or path>`. A note stays fresh for `notes.freshDays` days (90 by default) after it was last verified, or for its own `--fresh-days`; `note verify <id>` confirms it again, and `note list` shows every note as fresh or stale. Only one fresh note is kept per topic. Notes are refused if they hold a likely secret, an email address, a home-folder path or a URL with a user name or password. Each job gets the fresh ones in `notes.md` in its folder, those whose topic words appear in the job's title and issue first, up to `notes.maxBytes`; stale ones are listed by id and topic only. The design, spec, spec check and builder agents read it before they research a fact, and record a new note after research that took real effort. A source must be a URL, a command or a path inside the repository, never an absolute path on your machine.

## Module prose

Agents can record what a module is for and the conventions it keeps: `node factory/bin/job.mjs prose set <path> --purpose "..." --convention "..."`. The record is stamped with the file's hash and shown in each job's `atlas.md` beside the module's entry while the file matches the stamp; otherwise `atlas.md` says the recorded text is for another version of the file instead of showing it. The builder records prose for at most three modules it read closely. `prose remove <path>` drops a record. Each purpose and convention is one line of at most 200 characters, with at most five conventions, and is refused when the secrets scan or the personal-data check research notes use finds something in it; a refusal names the field and rule, never the text.
