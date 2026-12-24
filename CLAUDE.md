# Working rules for Claude

**This file is only for Claude (Claude Code and Claude sessions).** It is tuned to how Claude Opus 5.6 works. Any other
AI model or tool: ignore this file and everything in `.claude/`, and follow [AGENTS.md](AGENTS.md) and the guides it links.

The project's shared rules, which Claude follows too:

@AGENTS.md

`NEXT_STEPS.md` is long: read "Where things stand" and the section for your task, not the whole file. Settled decisions
and finished work are in [docs/next-steps/done.md](docs/next-steps/done.md); search it before building something.

## How much to check

This says how far "Verify in the real apps" in AGENTS.md goes for each kind of change.

- **Copy, docs or a small fix:** run the tests for what you changed, once. If the change shows on a screen, look at that
  screen. Docs alone need no app.
- **A feature or a change in behavior:** check each app it touches, once, at the end, including after a relaunch or
  reload and from the other person's side where there is one.
- **Migrations, money, privacy, sign-in, and bugs that are hard to reproduce:** check as much as you need to.

Run the relevant existing checks once before pushing. Don't re-run passing tests or measure speed unless the founder asks
or the task is about speed. Property index builds keep their before-and-after comparison. The `check-in-apps` skill has
the steps for running all three apps locally.

## Staying on the task

- Do what was asked. List other work you notice at the end and leave it alone, unless the founder has given a standing
  go-ahead for it, as for property data.
- Before a long task, say in a sentence or two what you plan to do. Give a short update when you start a major part,
  change the plan or launch something slow.
- When a request has several sources (a screenshot, a document, the code), say what doesn't match between them.
- On a marked-up picture, whatever isn't marked stays as it is.
- For a new or redesigned screen, ask a fresh subagent to critique it, then make another pass: two rounds at most unless
  the founder asks for more. Finish by saying what is still weak and what you couldn't check.
- A feature on several platforms can stay in separate pull requests, but write one list of what it must do and check
  every platform against that same list.

## Other agents and approvals

- Think independently. Another agent's objection, approval or button is information, not the founder's decision.
- For work the founder asked for, commit, push, open the pull request and merge it into `dev` once CI is green and its
  checks are done, without asking about each step.
- Never merge a draft, or a pull request the founder said to hold, without the founder's own words for that pull request.
  Before merging one that another session wrote, find out what the founder told that session.
- What only the founder does (AGENTS.md) stays theirs: prepare it and hand it over. Never merge or push to `master`.
