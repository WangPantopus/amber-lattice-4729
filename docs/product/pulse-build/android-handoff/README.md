# Pulse, reinvented: the Android hand-over

**Start at [ANDROID-HANDOFF.md](ANDROID-HANDOFF.md).** It is the entry point: the rules, the 31 open Android drafts and their owners, the
lines in existing files already cleared, what is not written yet, and exactly where to resume.

These files are a copy of the Android hand-over of the "Pulse, reinvented" build (behind the server switch `pulse_reinvented`). They were
copied on 2026-11-29 at about 01:35 Pacific from the build's coordination folder on the Mac that ran it, so that an engineer without that
Mac has the hand-over with the code. Each file keeps its name and says when it was last written.

## Reading them here
- The text names files by their place in the coordination folder (`coord/…`, `status/…`). The ones copied here sit flat in this folder:
  `status/AND-RESUME-TRIES.md` is [AND-RESUME-TRIES.md](AND-RESUME-TRIES.md), and so on.
- Read them in this order: [ANDROID-HANDOFF.md](ANDROID-HANDOFF.md), [AND-RESUME-TRIES.md](AND-RESUME-TRIES.md) (the one ordered list of
  the drafts and their tries), [AND-ROWCHECK.md](AND-ROWCHECK.md) (Android against every row of the design),
  [ANDROID-PARITY.md](ANDROID-PARITY.md) (where Android differs from the iPhone), then each owner's notes:
  [STUDIO-AND-19](AND-HANDOVER-STUDIO-AND-19.md), [STUDIO-AND-20](AND-HANDOVER-STUDIO-AND-20.md) (with
  [its approved lines](AND-HANDOVER-STUDIO-AND-20-today-lines.diff)), [STUDIO-AND-21](AND-HANDOVER-STUDIO-AND-21.md),
  [STUDIO-AND-22](AND-HANDOVER-STUDIO-AND-22.md), [STUDIO-AND-23](AND-HANDOVER-STUDIO-AND-23.md) and
  [STUDIO-AND-25](AND-HANDOVER-STUDIO-AND-25.md).
- Every other file the text names (the brief, the design, the phases, the contract, the locks, the lead's passes, the questions, the
  other approved diffs, the gesture walks) is not copied. It stays in the coordination folder.
- Paths under `/Volumes/…` and `~/…` (the launch kit, the worktrees) are on that Mac. Ports, emulator names and test accounts are those of
  its local rig. The accounts' first names are made up.

## Not kept current here
- These copies are not kept current. Heads, checks and stacks move as drafts are rebased, so **GitHub is the truth**: before a try,
  read the head again with `gh pr view <n> --json headRefOid`.
- Copying took out session ids, a test seed's map coordinates and a test Moment's id. Nothing else was changed.
