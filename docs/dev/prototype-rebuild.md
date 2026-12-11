# Desktop prototype: dropped

The clickable prototype of 2026-12-04 was removed from the repository on 2026-12-10
(commit `805c3e7ce`): the design material the product does not read was dropped, and git
history keeps every file of it. The design specifications stay in `docs/design/`, because
`AGENTS.md` and `ARCHITECTURE_DECISIONS.md` send people to them before interface work.

This file used to say how to rebuild the prototype against `main`. That path went with the
prototype: nothing in the tree builds or ships it, and no test reads it. The interface the
prototype confirmed is the product's own now, so a change to it starts from
`ds-bot/src/client/` and the design note, not from the archived HTML.
