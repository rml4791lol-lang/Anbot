# Anbot architecture decisions

Snapshot: 2026-12-02. These are product-architecture decisions for the AI-OS refactor, not implementation plans. The detailed message/turn blueprint remains [`docs/design/architecture.md`](docs/design/architecture.md).

The system-level target and deployment configuration are in [`docs/design/personal-ai-os.md`](docs/design/personal-ai-os.md).

Status values: **Accepted**, **Superseded**, **Proposed**. Every accepted decision names a reopen condition so it can be challenged by evidence instead of preference.

---

## ADR-001 — DSH is the only Agent Runtime and a mutable substrate

- **Status:** Accepted
- **Context:** Anbot currently runs every Bot through DSH Sessions and the DSH agent loop. Hermes Agent, OpenCode, Pi, Goose, LangGraph and Temporal all provide competing loop/session/state models. DSH is also the shared substrate for general Session, Turn, Tool and UI contracts, so treating it as permanently frozen would force product-specific workarounds into Anbot.
- **Decision:** DSH remains the only Agent Runtime and is a mutable foundation. General Session, Turn, Tool and UI contracts should land in DSH first when they are shared concerns; Bot-team organization, product semantics and the control center remain Anbot concerns. DSH changes happen in an independent DSH branch with a synchronized pinned version, cross-repo tests and a rollback path. Anbot does not add a second Agent Runtime.
- **Consequences:**
  - Model calls, tool calls, step boundaries, cancellation, compaction and Session replay remain DSH responsibilities.
  - Anbot owns Bot identity, teams, rooms, handoffs, memory semantics and the control center.
  - External runtimes may be run as independent products or external services, but may not be embedded as a second execution authority.
  - Production installs are never patched in place; a DSH change is released as a versioned dependency that both repositories can test and roll back.
- **Reopen condition:** DSH cannot expose a required lifecycle fact through a documented plugin API after a minimal compatibility spike; the proof must include the missing API and why a wrapper cannot recover it.

## ADR-002 — Anbot remains the only product and organization authority

- **Status:** Accepted
- **Context:** Hermes Bot Mode, OpenMausBot and Anbot all define rosters, Bot profiles, group membership and admin roles. Combining their models would create two sources of truth.
- **Decision:** Main Bots, member Bots, groups, admins, sections, model choice, workspace and capability attachment remain Anbot state. DSH provides execution identity and Session services beneath that state.
- **Consequences:**
  - “Chief Agent” is a product role over Main Bot plus group goals, not a fourth Bot type.
  - External projects cannot own a second roster or a second control center.
  - Any imported algorithm must accept Anbot ids and authorization checks at its boundary.
- **Reopen condition:** The product explicitly changes from a Bot/team model to a different primary object; that requires a product-direction decision and a migration design.

## ADR-003 — DSH upgrades are pinned compatibility releases

- **Status:** Accepted
- **Context:** Anbot pinned DSH `0.2.2-rc.1` when this was decided, with upstream master at `0.2.2-rc.3`; the pin has moved since (`0.2.2-rc.5` on 2026-12-02) and the rule did not change. Broad refactors increase the chance of missed runtime changes.
- **Decision:** DSH upgrades happen in an isolated branch with a package-level diff, a capability smoke test, host tests, client freshness, and a real Bot turn/group/handoff run. The app continues to ship one pinned DSH version.
- **Consequences:**
  - New DSH capabilities are not assumed to exist merely because upstream has them.
  - The capability map records both the pinned version and upstream inspection version.
- **Reopen condition:** A required security fix or a required ability is only available in a newer DSH release; the same gate still applies.

## ADR-004 — One Task Runtime, built over the existing evidence surfaces

- **Status:** Accepted
- **Context:** Anbot already has group goals, handoff work, the task ledger, board archive and resume records. The task-completion design explicitly forbids a third task system. The missing piece is a unified read/write contract, not another application.
- **Decision:** Introduce a single `TaskRuntime` product boundary over:
  - `group.goal` for objectives, acceptance criteria, stages and assignments;
  - `handoff` work for delegation and completion;
  - `task-ledger` for append-only lifecycle measurement;
  - board archive and resume records for evidence and recovery;
  - DSH jobs/workflow only as execution substrates.
- **Consequences:**
  - The UI must not invent a separate task status that contradicts those records.
  - Existing stage semantics remain compatible until a migration is tested.
  - A task graph with `blockedBy` and optional parallel branches is an extension of this model, not a replacement.
  - If the existing records cannot express assignment ancestry, atomic evidence or approval inheritance, OpenMausBot `server/runtime/{types,store,tree,level}.ts` is the conditional C extraction candidate; its server, rooms and ACP engines are not imported.
- **Reopen condition:** A required dependency shape cannot be represented without corrupting existing group-goal revisions or handoff completion invariants.

## ADR-005 — Local durable execution first; Temporal is a conditional backend

- **Status:** Accepted
- **Context:** DSH `dsh-jobs-local` is process-local and DSH workflow explicitly has no journal/resume. Anbot has restart-safe handoff results, inflight turn notes and goal state, but no generic multi-step durable executor. Temporal is mature but requires a cluster, persistence and workers.
- **Decision:** Keep Anbot's local persisted task path as the default. If a real repeated recovery/duplication failure is measured, add a `TaskRuntime` backend interface and evaluate a Temporal adapter outside the default modular monolith.
- **Consequences:**
  - A Temporal cluster is not shipped with Anbot in this phase.
  - Local writes need idempotency keys and evidence references before a backend abstraction is added.
  - Temporal semantics (workflow history, activities, retry/timeout, worker ownership) become the acceptance model for a later adapter.
- **Reopen condition:** A recorded acceptance failure shows a task cannot resume exactly once without a distributed durable executor, and the local path cannot be repaired with a bounded journal/retry change.

## ADR-006 — Single Memory Hub; local Markdown is the source of truth

- **Status:** Accepted
- **Context:** Anbot already implements the Agent Memory Repo format with Bot/group/team scopes, BM25 recall, journal, snapshots, review, tidy, undo and move/restore. OpenViking is AGPL and depends on a server/vector stack; importing it would duplicate memory authority.
- **Decision:** `memory.js` and its sibling modules remain the only memory write authority. The canonical format stays Markdown plus append-only journal. OpenViking may be evaluated only as an optional backend behind a future `MemoryAdapter`.
- **Consequences:**
  - No vector database is required for the default product.
  - External retrieval must preserve Anbot scopes, provenance, expiry, pinning and undo semantics.
  - OpenViking source is not copied or linked into the Apache-2.0 product.
- **Reopen condition:** Measured recall quality or document volume exceeds the local BM25/Markdown design enough to justify an opt-in external adapter; legal review must approve the AGPL service boundary first.

## ADR-007 — DSH Tool Registry + official MCP is the only tool path

- **Status:** Accepted
- **Context:** Anbot registers scoped tools, local-agent tools and MCP capabilities. OpenCode, Goose, Pi and Hermes each have their own tool registries and permission models.
- **Decision:** Every model-visible tool is registered through DSH's tool registry and governed by one Anbot/DSH permission path. Outbound MCP goes through DSH's MCP client; Anbot's local-agent loopback server must use the official MCP server SDK instead of a hand-written `2025-03-26` protocol.
- **Consequences:**
  - No project-specific tool registry, function-call schema parser or local-agent tool list becomes a second public tool API.
  - Local-agent loopback MCP remains a transport adapter, not a second registry.
  - The DSH client and Anbot server SDK versions must be coordinated; two transport/auth implementations do not coexist long-term.
  - Capability packs reference MCP/skills; they do not bypass approval or scoping.
- **Reopen condition:** DSH's tool registry cannot represent a required execution mode or permission fact through a documented extension point.

## ADR-008 — DSH Model Runtime, DeepSeek first; LiteLLM only as an external gateway

- **Status:** Accepted
- **Context:** DSH already has provider registration, DeepSeek adapters, retry and token metering. LiteLLM duplicates routing, fallback, rate limits, cost and provider catalogs in a separate gateway.
- **Decision:** Model selection, provider registration, per-Bot model state, retry and usage remain DSH/Anbot responsibilities. LiteLLM is not integrated as a router or proxy. A user-deployed LiteLLM may be configured only as an external OpenAI-compatible endpoint. USD cost support, if required, reuses price data plus a thin Anbot adapter.
- **Consequences:**
  - Anbot never copies LiteLLM router/proxy/Redis limiter or enterprise code.
  - Model migration and compatibility records belong in the DSH upgrade gate.
  - Cost data from an external gateway is displayed as provider-reported data, not conflated with DSH `token-meter` facts.
- **Reopen condition:** DSH cannot satisfy a required provider/rate-limit/cost policy after the compatibility gate, or an operator explicitly chooses an external gateway.

## ADR-009 — Observability is local-first, OTel via DSH

- **Status:** Accepted
- **Context:** Anbot has `usage.sqlite`, diagnostics, chat/task ledgers and turn metrics. DSH exposes `ctx.otel` channels, but mounting the service does not install global collection or consent.
- **Decision:** Local diagnostics and usage remain the default. If export is enabled, Anbot uses DSH `ctx.otel` with explicit transport, resource, redaction, queue and shutdown ownership; it does not install a global OpenTelemetry provider or independently upgrade the SDK. The current DSH app uses a coordinated `2.11.0 / 0.222.0 / API 1.9.1` line; upstream 3.1.1 requires a version-coordinated DSH upgrade.
- **Consequences:**
  - No API keys, raw paths or Session content are exported by default.
  - OTel loss/overflow is disclosed; telemetry is never treated as an authoritative task store.
  - An OTel adapter can be removed without changing task/memory behavior.
- **Reopen condition:** A deployment requires a collector and the DSH `dsh-otel` package is present in the pinned app composition; the consent and redaction review still applies.

## ADR-010 — One approval policy and one append-only governance trail

- **Status:** Accepted
- **Context:** Anbot has Bot/group permissions, approval cards and secret privacy; DSH has approval service, permission presets and sandbox policy. Goose/OpenCode/Hermes also expose mature approval mechanisms.
- **Decision:** DSH approval/preset/sandbox is the policy engine. Anbot actions must pass through that policy, and the product keeps an append-only governance view that records actor, action, target, outcome and evidence reference without storing secrets.
- **Consequences:**
  - A local-agent approval must not bypass the same policy.
  - UI-only approval state is not an audit trail.
  - Existing approval tests remain regression gates when adding tasks, memory, connectors or execution nodes.
- **Reopen condition:** DSH approval cannot express a required group/admin distinction through its documented API; the missing policy dimension must be proven first.

## ADR-011 — Control Center extends the existing client shell

- **Status:** Accepted
- **Context:** Anbot already has a React client, shell slots, settings pages, team board, activity feed, sidebar, command palette and theme system. An external dashboard template would be a second navigation and design system.
- **Decision:** Add Dashboard, Chat, Organization and Tasks as views over existing client primitives and current snapshots. Reuse current avatar, status, card, motion, theme and settings patterns.
- **Consequences:**
  - New pages are read-only projections first; mutations go through existing `teamActions` and host endpoints.
  - No second settings tree, icon system, permission matrix or task store.
  - Mock data is visibly labeled `Preview` and cannot be presented as live system state.
- **Reopen condition:** The existing slot/shell cannot host a required full-screen workspace without forking DSH client internals.

## ADR-012 — Evolution Engine builds on learning and task evidence

- **Status:** Accepted
- **Context:** Anbot has learning proposals, goal skills and learning cards, but no closed loop from capability gap to measured integration. Hermes and Goose provide useful self-review ideas but no drop-in product module.
- **Decision:** Extend `learning.js` and goal-skills into a measured loop: detect a repeated gap, research a candidate, create a test/prototype, record a reuse decision and promote a skill or adapter only after evidence. All integrations still pass ADR-013.
- **Consequences:**
  - Evolution cannot silently change permissions, models or production code.
  - The code-reuse registry is the memory of the Evolution Engine.
  - A generated skill is not a substitute for a tested adapter when the missing capability is executable behavior.
- **Reopen condition:** A measured evolution workflow outgrows the existing learning/task surfaces and needs its own durable experiment store.

## ADR-013 — External code adoption is evidence-gated

- **Status:** Accepted
- **Context:** “Reuse first” can turn into dependency and license sprawl without a strict adoption process.
- **Decision:** No external code enters the product without: version/commit, source paths, license review, dependency review, integration mode, test evidence, migration/rollback, NOTICE update and a matching registry entry.
- **Consequences:**
  - Code copy is the exception, not the default.
  - The preferred order is existing DSH service, official SDK/protocol, extracted module with adapter, then local implementation.
  - AGPL code requires an explicit standalone-service boundary and legal review; it is not linked into the product.
- **Reopen condition:** Never; the procedure may be simplified, but the evidence gates cannot be removed.

## ADR-014 — Organization reuse is conformance-driven, not wholesale import

- **Status:** Accepted
- **Context:** Hermes Bot Mode, OpenMausBot and Anbot overlap heavily. Directly importing any one of them would duplicate canonical chats, room state, mentions or approval.
- **Decision:** Use external organization projects as conformance cases for Anbot's existing room, handoff, queue and status semantics. A bounded, license-compatible host-state helper may be extracted after a failing Anbot test proves a gap: Hermes group-round/watermark logic or OpenMausBot assignment-ledger/tree/level logic are the only current C candidates. No model loop, server or ACP engine is extracted.
- **Consequences:**
  - No Python/Rust runtime, second Electron app or Hermes gateway dependency is added.
  - External tests can be translated into Anbot regression scenarios without copying their code.
  - Any extracted helper must operate on Anbot ids and authorization results, not a foreign roster.
- **Reopen condition:** A Anbot acceptance test remains failing after a bounded design comparison and the extracted helper is the smallest solution.

## ADR-015 — The Personal Agent is the product; the Bot team is the substrate

- **Status:** Accepted
- **Context:** Anbot currently describes itself primarily as a team of long-lived Bots. That model is strong for organization, transparency and execution, but it makes the user reason about rosters, groups, handoffs and task mechanics before receiving value. The Personal Agent thesis is different: the product wins by removing the friction between intent and outcome—context switching, re-explaining context, remembering follow-ups and operating several devices—not by exposing more agents or more chat. A Personal Agent also needs a trust surface that lets a user observe, approve, stop and undo consequential work.
- **Decision:** Anbot's primary product subject is one Personal Agent with a stable identity, persistent memory and a single relationship with the user. The Bot team remains the internal execution model behind that relationship. The product must support four inputs—user intent, user-created schedules, explicitly authorized ambient events and task follow-ups—and one trust loop: plan → preview/approval → execute → progress → verify → undo or rollback where possible. Multi-Bot organization is an observability and control surface, not a prerequisite for normal use.
- **Consequences:**
  - Chat remains a primary surface, but it is not the only entry. The control center must expose a small “Now/Inbox” surface for pending events, approvals, progress, results and recoverable failures.
  - The Main Bot can present as the user's single Personal Agent while specialist Bots work behind it. Group and Organization views explain and control the team; they do not become the default task-entry flow.
  - Proactive behavior is trigger-whitelisted. An ambient source needs an explicit user grant, a scope, a retention rule, a rate budget and a way to revoke it. “Record everything” is not an acceptable implementation of context awareness.
  - The TaskRuntime, DSH Sessions, approvals, evidence and task ledger remain the execution and safety substrate; this decision does not create a second runtime or a second task model.
  - Memory stays under the existing single write authority. Personal Agent context is assembled from scoped memory, history and event adapters; it is not copied into a new personal data lake.
  - Local models and local routers are supported through DSH provider configuration. V1 does not build a competing inference engine or model router; the entity that must remain local in the first product promise is sensitive context and governance, not every model weight.
  - Personal Agent success is measured by reduced human friction and trusted completion, not by message count, Bot count, token burn or automation volume.
- **Reopen condition:** Real usage shows that users primarily value explicit multi-Bot orchestration, while proactive, context-aware assistance fails to improve completion, trust or retention. Any reversal still has to preserve the existing execution, evidence and approval guarantees.

## ADR-016 — Orca is a transaction-pattern reference, not a replacement model

- **Status:** Accepted
- **Context:** Orca has useful idempotency, freshness and capability-reporting mechanics, but its orchestration objects (`dispatch`, `gate`, `worker_done`) do not match Anbot's Goal/admin-pass and living-handoff semantics. Copying them would create a second task model and weaken the behavior Anbot already gets from room goals, claims, handoff result trees and DSH approvals.
- **Decision:** Borrow transaction properties, not Orca's state machine:
  - Use the existing `requests.js` identity/receipt layer for Goal changes that can otherwise be applied twice; do not build another idempotency store.
  - Expose `lastEventAt` and a `possiblyStalled` view flag as an observational heuristic; never convert it into a cancelled or failed state without a separate timeout policy.
  - Declare local-agent capabilities from what the protocol driver can carry, and report version/sign-in probes that actually exist. Do not invent per-CLI compatibility ranges.
  - Treat plan-quota probes, dispatch ledgers, gates and improved notification delivery as separate upgrades that need a concrete failing test or threat model.
- **Consequences:**
  - `group_goal` change actions can be replayed without advancing a stage twice.
  - The existing `message_bot` request ids, handoff result tree, claims checks and approval cards remain the canonical paths.
  - A local-agent's capabilities may honestly read `planQuota: false` or `subagentSessions: false`; the UI must show that limitation rather than infer a healthy state.
  - Orca source can be used to design tests and conformance cases, but not vendored as a second runtime.
- **Reopen condition:** A real Anbot task loses Goal/handoff state that the existing `requests.js`, result tree, resume and evidence records cannot recover; the missing operation must be demonstrated with a failing restart or duplicate-side-effect test before introducing a new orchestration object.

## ADR-017 — Workflow capabilities beyond DSH's engine ship as an Anbot plugin behind DSH's engine seam

- **Status:** Accepted
- **Context:** DSH's workflow engine has no journal, so a run cannot be resumed; a subagent cannot ask its orchestrator mid-run; a script cannot read files or git or run a command. Anbot's Bots need these to work the way a professional assistant does. ADR-001 routes shared Session, Turn, Tool and UI contracts into DSH, and a DSH change costs a branch, a synchronized pin, cross-repo tests and a rollback path. On 2026-12-02 the owner chose the plugin route for these capabilities. DSH already defines the engine as a named service with one required method and observe-only events, says that a context holds one engine and that swapping engines means loading another engine plugin, and confines the script in its PTC runtime, which any plugin may inject.
- **Decision:** When the product needs a workflow capability DSH's base engine lacks, Anbot ships it as its own engine plugin behind the same `workflowEngine` seam, with the capabilities as switchable modules of that plugin, instead of changing DSH. The plugin implements DSH's contract unchanged and reaches parity with the base engine before it adds anything. It keeps DSH's confinement: the script still runs in DSH's confined process. Subagents still start on DSH's subagent seam and runs remain DSH jobs, so there is no second Agent Runtime. Bot-team and product semantics (records, surfaces, definitions, schedules, the authoring guide) stay in the `anbot` plugin's main entry, its host and client modules; the engine is a second entry of the same package.
- **Consequences:**
  - The `workflow` tool and its `tool-workflow/*` session events do not change when the engine does. Anbot's run records keep those events as the source of a run's lifecycle and add their own annotations for resumed and reused members.
  - The desktop app mounts the engine at launch: it already regenerates a preset overlay on every start, and the engine row replaces DSH's `workflow-ptc` row in that same overlay. DSH upgrades re-derive the overlay, so no copy of the preset is maintained by hand. A profile without the app, such as the user's own DSH with `anbot` installed, keeps the base engine.
  - Parts of the engine are ported from `@deepseek-ai/dsh-workflow-ptc` (MIT), so the port follows ADR-013's adoption evidence and a DSH upgrade includes re-porting them and a parity check against the base engine.
  - The execution journal is a bounded local journal, the kind ADR-005 allows before any durable executor is considered; it is not one.
  - A capability that DSH later ships in its base engine retires the matching module here.
- **Reopen condition:** DSH's base engine ships the same capability, so the module only duplicates it; or the plugin route is shown to weaken confinement or break parity with the base engine, in which case ADR-001's DSH-change path applies to that capability.

## ADR-018 — Three tiers: Anbot is the human's single entry and professional Bots never talk to the user

- **Status:** Accepted
- **Context:** ADR-015 makes the Personal Agent the product and lets the Main Bot present as that agent while specialist Bots work behind it. The product still gives every Bot its own chat and lets a user address any group member, so specialist Bots talk to the user as a matter of course. On 2026-12-02 the maintainer made that a hard rule and set the shape around it (#79): Anbot on top as the single entry, one industry Main Bot per industry, professional Bots below; behaviour built on what DSH gives natively, prompts allowed but not relied on. DSH already provides the enforcement: an agent preset is a plugin list, sub-agents take `agentPreset` and `allowedAgentPresets`, and the interception points carry typed decisions (`PreToolDecision`, `ToolGuard`); `dsh-permission-rules` (Apache-2.0) already implements allow, deny and ask on `tools/pre-execute`. DeepSeek's `dsh-superagent-prototype` (MIT) documents the same Router/Worker shape but runs its workers approval-free and leaves long-range memory open.
- **Decision:** Anbot is organized in three tiers. Anbot is the human's single entry and the only agent that coordinates across industries. An industry Main Bot plans and commands one industry and coordinates with other industries through Anbot. A professional Bot does the work and never interacts with the user: its preset carries no ask-the-user tool and the host delivers no user message to it, enforced by the runtime rather than by a prompt; a question goes up to the layer that dispatched the work. Work moves down as a Ticket with a Mandate (goal, acceptance, evidence, scope, budget, tools and folders) and up as a six-state report whose `ready` carries evidence; the layer above verifies before it reports. Anbot and the industry Main Bots are DSH presets that Anbot adapts; professional Bots may share a base preset. Governance is a DSH plugin on the interception points, built on `dsh-permission-rules` with a deny-only `guard` for hard invariants, and its rules are selected per Bot, not per preset. A professional Bot keeps its original name, title and tags; a user may only add remarks. A professional Bot is generally not promoted to a Main Bot; it keeps its specialty.
- **Consequences:**
  - ADR-015 is sharpened, not reversed: the Personal Agent is Anbot, the Bot team is the substrate, and the trust loop (plan → approval → execute → progress → verify → undo) stays.
  - A professional Bot's private chat changes meaning: it is persona chat in a separate session with no work tools or workspace, off by default. In a group only the admin talks to the user and members' lines are progress and results.
  - Because professional Bots may share a preset, anything keyed on presets (permission rules, capability packs, the grade) is keyed on the Bot; the selector of `dsh-permission-rules` (`main`, `subagent` or `preset:*`, with no Bot id) is extended or wrapped.
  - A workflow run's child agents (ADR-017) inherit the no-user-interaction rule; the per-Bot governance applies through the Bot that owns the run.
  - Hard rules live in the governance plugin and in the preset's plugin list; `AGENTS.md`, skills and prompts remain context. A rule that exists only as prose is not a rule.
  - DSH's hooks are alpha and its agent-team and worktree plugins are experimental, so the pin is held and re-verified on every DSH upgrade (ADR-003).
- **Reopen condition:** Runtime enforcement is shown to block a flow the user needs, for example a question only the human can answer that routing through Anbot or a Main Bot answers worse than the Bot asking directly; or DSH ships a native single-interface mode that makes the plugin redundant.

## ADR-019 — Interface work lands from the prototype shown to the owner; the build commander accepts it before merge

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The 2026-12-04 clickable prototype was confirmed by the owner; `docs/agents/working-rules.md` makes UI first and says the prototype is the archive; #115 orders the desktop interface packages. On 2026-12-06 the owner changed that rule: the prototype is shown to the owner, implementation starts without waiting for a confirmation, and the owner reviews the running result afterwards; interface work stays with the current agent and is not handed to a subagent. The result still has to be accepted against the prototype, not against a written description.
- **Decision:** The current agent implements each page 1:1 from the clickable prototype in `docs/design/desktop-prototype/`, without invention or redesign, and starts as soon as the prototype is shown to the owner, without waiting for a confirmation. The owner reviews the running result afterwards; rejected work is redone. The build commander accepts the result against the prototype itself and its screenshots before merge: the implementation does what the prototype shows, the tests, the client-bundle check and lint pass, and an independent review has approved it. UI changes that need a different shape go back to a new prototype first, which is shown to the owner and does not wait for a confirmation.
- **Amendment (2026-12-06):** The owner's confirmation of a prototype no longer blocks anything: the prototype is shown to the owner, implementation starts at once, and the owner reviews the running result afterwards; rejected work is redone. Interface work stays with the current agent and is not handed to a subagent; only polishing may go to a polish subagent. The build commander still accepts the implementation against the prototype and its screenshots before merge. Acceptance means the implementation does what the prototype shows, tests, the client-bundle check and lint pass, and an independent review has approved it. Nothing unaccepted merges. This reading is the build commander's; the owner may adjust it. The title, the third consequence and the reopen condition say the same since 2026-12-06.
- **Consequences:**
  - The prototype and its screenshots are the acceptance reference; a PR carries the matching screenshots.
  - Code review checks the component and token names against `docs/design/components.md` and `docs/design/ui-standard.md`, not taste.
  - A page that diverges from the prototype is not merged; a deliberate divergence goes back to a new prototype first, which is shown to the owner and does not wait for a confirmation.
- **Reopen condition:** The owner asks for a redesign of a page, or adjusts the amendment of 2026-12-06.
- **Change (2026-12-06):** Context and Decision now state the rule the amendment of 2026-12-06 records; the 2026-12-05 wording that named a confirmed prototype and a subagent is replaced.
- **Change (2026-12-12):** The prototype and its screenshot sets were removed from the repository on 2026-12-10 with the owner's approval (`805c3e7ce`); Git history keeps them, so the paths this ADR names are no longer in the tree. The pages were built as the owner confirmed them on 2026-12-04. The rule is left as it is; what the acceptance reference becomes now that the prototype is out of the tree is the owner's to decide.

## ADR-020 — Missing backend features get the simplest real logic; no fake data

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #115 asks to build every decided feature and interface into the desktop app; the backend for some of them does not exist yet. The evolution design says a page must not show a number the host cannot produce, and #103 explicitly has no real price or tier source.
- **Decision:** When a feature behind a page has no implementation, build the simplest real logic that implements the same data contract, not a demo. If a real service is missing, the interface leaves the field empty or writes "还没接"; it never fills it with invented data. Demo data stays in the prototype.
- **Consequences:**
  - `docs/design/data-contract.md` marks every field 已有, 这次做 or 还没接; a 这次做 field names its issue.
  - A simple real implementation can be replaced without changing the page shape.
  - A plan price, a grade or a quote with no source is shown as missing, not as an example.
- **Reopen condition:** A real source arrives, or the owner decides to show a clearly labeled placeholder.

## ADR-021 — One data contract and one glossary; one concept, one name

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** `docs/agents/domain.md` expects one `GLOSSARY.md` at the repository root; the evolution design defines the dex interface types in §6 but the terms around them are scattered. #113 asks for the name and interface place of the intent reader to be recorded in an ADR and the glossary.
- **Decision:** Keep one data contract at `docs/design/data-contract.md` and one glossary at `GLOSSARY.md`; one concept has one name. A feature PR updates both when it adds a field or a term. The intent reader is named `intent reader` (解读); its result appears as a card in the conversation that starts the assignment, before the assignment, and is also handed to the lead that takes the work.
- **Consequences:**
  - The glossary, the contract and the ADRs use the same English and Chinese names; a design note's other wording is listed as "also seen as".
  - A field that only exists in a prototype is marked 还没接, not treated as a contract.
  - A new concept is added to the glossary before code uses it.
- **Reopen condition:** A concept genuinely splits into two; the qualified names are added to the glossary first.

## ADR-022 — One session star map component in two places; the lead page keeps three forms

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #110 defines the session star map as one component in two places: each session's own page and the lead page's "what it is doing". #115 item 9 says the lead page keeps the route star map in flat and 3D, with the session star map as a third form. The working rules say visualization forms are kept rather than replaced.
- **Decision:** Build the session star map once and mount it in two places: from a session header as its own page, and on the lead page's "what it is doing". Do not add a left-column entry for it. The lead page keeps all three forms: route star map flat, route star map 3D, and session star map.
- **Consequences:**
  - The same component and data serve both places; no second implementation.
  - The route star map and its 3D form stay unchanged.
  - A session's page is reached from its header, not from the column; modules still do not add column entries.
- **Reopen condition:** The owner moves the session star map or adds a fourth visualization form.

## ADR-023 — The left column is a table of registered main-area pages

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #115 item 2 replaces a growing list of column entries with a rule: whoever registers a main-area page appears in the column. The working rules and the evolution design both say modules must not add entries; the owner's reason is that the column would otherwise grow without end.
- **Decision:** The fixed entries of the left column are a table. A page registers a main-area route; its entry appears. An entry with no page behind it does not appear. #94 adds automation and plugins; #97 (workbench) and #93 (dex) add their own entries in their packages. Modules stay on the workbench page and add no column entry.
- **Consequences:**
  - No dead entry and no entry that opens nothing.
  - New pages declare their entry in one table instead of editing the column by hand.
  - The workbench, automation, dex and plugins are fixed entries; modules are cards.
- **Reopen condition:** A required page cannot register through the table, or the owner decides on a different column shape.

## ADR-024 — PR #108 merges only on a real data source, not on demo data

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** PR #108 carries the first dex page but reads a demo data source; the evolution design records that the host side is not implemented and #115 says #108 must not merge on demo data. #93 is the package that builds the dex page on the real source.
- **Decision:** PR #108 is not merged with its demo data source. #93 rebuilds the dex page on the real contract; fields the host cannot yet produce stay empty or say they are not connected. Demo data remains only in the prototype.
- **Consequences:**
  - The dex page ships only with real roster, grade and evidence data, or with honest gaps.
  - PR #108 is reworked rather than accepted as a preview.
  - The data contract's 这次做 and 还没接 marks are the checklist for #93.
- **Reopen condition:** The owner explicitly accepts a demo-labeled preview as a separate, visible mode.

## ADR-025 — Interface zoom is deferred (#114)

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #114 records why the fourth account-menu item is out of this program. The prototype implemented interface zoom as CSS `zoom`; in the real plugin every menu, context menu, command palette, update card and shell menu measures an element and positions itself in unscaled coordinates, so zoom would misplace every fixed overlay. `docs/agents/prototype-checks.md` records the same trap. A zoom that works in only the account menu is not a working zoom.
- **Decision:** Interface zoom is out of this program and stays in #114. The account menu ships language, theme and mode only; no zoom item. A later change first decides whether the DSH shell or the plugin owns zoom, and if the plugin owns it, sends every fixed overlay through one coordinate conversion.
- **Consequences:**
  - No half-working zoom is shipped.
  - #94's account menu has three interface items, not four.
  - #114 keeps the reason and the work needed to add the item back.
- **Reopen condition:** The owner picks an owner for zoom and schedules the overlay conversion.

## ADR-026 — Bot creation follows design §12.4; AGENTS.md is unchanged

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The evolution design §12.4 said users do not create Bots themselves, leads do not create directly, and every Bot goes through Anbot's draft card. `AGENTS.md` still says a Main Bot can create and change other Bots. #115 item 7 records the conflict and chooses the product flow; the conflict itself stays recorded in #104. D-193 (2026-12-07) has since let a Main Bot create a Bot from the professional Bot library on the spot and tell the owner which entry it used, asking the owner first only when the library has no fit; D-206 (2026-12-08) keeps building and removing Bots as Anbot's own work. §12.3–§12.5 of the design now say that.
- **Decision:** The product flow follows design §12.4: a user states a need, Anbot prepares one draft card, the user agrees, revises or rejects, and only then is the Bot created under a lead. A Main Bot (Anbot or a lead) may also create a Bot itself from the professional Bot library and says which entry it used; when the library has no fit it asks the user first (D-193). `AGENTS.md` is not changed in this program.
- **Consequences:**
  - The user-facing create form stays open beside the draft card until the owner retires it (#115's item 36); the existing Bot settings form stays (#98).
  - Anbot direct Bots remain limited to research and thinking types, at most three.
  - The remaining prose conflict between §12.4 and `AGENTS.md` — deleting, permissions and Main Bot status — stays visible in #104 until the owner decides.
- **Reopen condition:** The owner changes §12.4 or `AGENTS.md`, or decides the two rules can be reconciled.

## ADR-027 — The account menu keeps the product's real entries

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The confirmed prototype's account menu has interface language, theme and mode, then usage, update and plan. The product already has team activity, classic Agent mode and DeepSeek sign-in/sign-out in the same menu (`sidebar.js` `AccountLauncher`). #115 item 4 says a function that exists must not disappear just because the prototype did not draw it.
- **Decision:** The account menu keeps these real functions in a final group: team activity, classic Agent mode, DeepSeek sign-in/sign-out. The update cloud stays in the footer. The prototype's items stay in their confirmed order. The old launcher's other entries move, they do not vanish: Models and API keys is the composer's **Manage models** chip (`model-menu.js` `ModelChoiceDock` → Settings › Models), Connectors is Settings › Connectors (`settings.js` `ConnectorsPage`), Automation tasks is the column's 自动化 fixed entry (the schedules panel), and Settings is the foot's gear (Settings › Overview). The owner may remove any of these after seeing them.
- **Consequences:**
  - No function disappears. Models and API keys and Connectors left this menu but are reached from the composer and from Settings; 自动化 is a fixed entry and Settings is the foot gear.
  - Sign-out keeps its confirmation and error path (`sidebar.js`).
  - The menu has a prototype part and a product part, separated by a divider.
- **Reopen condition:** The owner removes an entry or asks for a different grouping.

## ADR-028 — The DSH Agent row stays, after the group chats

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The confirmed prototype's column does not draw the DSH Agent row, but the product has one (`sidebar.js` `AgentRow`) and its Sessions are the entry to the plain Agent mode. #115 item 5 says the row stays so existing session entries do not vanish.
- **Decision:** Keep the DSH Agent row in the new column. It sits after the group chats. The prototype is the reference for the rest of the column; this row is an explicit addition from the existing product.
- **Consequences:**
  - Existing DSH Agent Sessions stay reachable from the column.
  - Agent mode and Bot mode keep their existing switch.
  - The column order is Anbot card, fixed entries, leads and their professional Bots, Anbot direct, group chats, DSH Agent, archived.
- **Reopen condition:** The owner decides to remove the DSH Agent row or move it.

## ADR-029 — Workflow work order: product side first, engine line second

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #66 left the version split, the budget defaults and the professional-preset recipes open. The owner confirmed on 2026-12-02 that workflow capabilities beyond DSH's engine ship as an Anbot plugin (ADR-017), and #71 starts the product side without waiting for the engine line.
- **Decision:**
  - The product side goes first (run by name, schedules, budget display and storage, the authoring guide), the engine line second (engine parity, journal and resume, escalate and holes, reading the world, module page switches); each slice merges its smallest working step first, and no version number is assigned now.
  - A definition without a budget shows no budget bar and no estimate, and a temporary script's Bot-level default is also no budget; pressing "Continue" at the budget releases the amount equal to the budget in force at that moment, while whether a run hard-stops waits until the owner has run one real usage measurement.
  - The first batch of professional-preset recipes carries only the few the authoring-guide acceptance needs; the rest wait until the owner names them.
  - The product workflow scope follows the Bot's professional preset: only the recipes in its own preset's folder are listed and mountable. Until the roster records a professional preset (#127), a Bot without one gets no product recipe in its list or mounts, and a product mount left from earlier reports the reason `no preset`.
- **Consequences:**
  - Work on #71 and its sibling product slices proceeds without a DSH change or an engine switch.
  - The engine slices stay reusable; they are not designed around one product surface.
  - A version number is chosen only when the owner sets one, so the pin and the changelog never claim a release that has no scope.
  - A Bot created before the preset record shows no product recipes and says why; the filter turns on when that record lands.
- **Reopen condition:** The owner sets a version, changes the order, or accepts the engine line before the product side; then this section is superseded by that decision in #66.

## ADR-030 — Plans: three tiers, a free record, and no limits

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #103 leaves seven points open: tiers, prices and billing period, limits, what a plan governs, going over a limit, the data, and upgrade/downgrade/expiry. The confirmed prototype shows the page shape but carries made-up names, prices and limits; the product may not ship invented numbers. The owner's brief for #103 says the build commander decides these seven points by best practice and writes them down.
- **Decision:**
  1. Tiers: three, with ids `free`, `basic` and `pro` and the prototype's names Free, Basic and Pro; changing a tier means changing the one table (`PLAN_TIERS` in `ds-bot/src/features/plan/host/plan.js`).
  2. Prices and billing periods: there is no real source, so this version writes no number; the free tier shows `¥0` and the other tiers say Not connected yet.
  3. Limits: this version's plan limits nothing — professional Bots, scheduled tasks and working folders have no cap; the plan card shows the real counts, not limits.
  4. What the plan governs: nothing in this version; it is one record and one page.
  5. Going over a limit: there is no limit, so this case does not exist.
  6. Data: `state.plan` holds one record `{ id, since }`, the tier table lives in code, the `plan` endpoint is read-only, and an id outside the table falls back to the free tier.
  7. Upgrade, downgrade and expiry: none is connected; the Upgrade button shows a one-line notice that upgrades are not connected yet.
- **Consequences:**
  - No invented price, billing period or limit reaches the product; the page says Not connected yet and Not decided yet where the prototype had numbers.
  - The record starts as `{ id: 'free', since: <now> }` on a fresh team and on old data at load; there is no write path, so nothing can change it yet.
  - The three counts read the roster, DSH's schedule list and the folders saved on Bot records; they are counts, not allowances.
  - A later upgrade flow adds a write path and a real price source without changing the page's shape.
- **Reopen condition:** The owner decides a tier, a price, a billing period, a limit, or the upgrade flow.

## ADR-031 — A Bot the user asks for in words is created from Anbot's proposal card

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #98 asks for the Bot creation flow of design §12.3: the user says one sentence, Anbot's own model sorts out the six things and puts a draft card in Anbot's chat, and the Bot is created only when the user agrees. §12.4's other roads are still in the tree — a Main Bot's `create_bot` and the user's own create form — and #115's item 36 keeps both open until the owner retires them, so this ADR records which road a Bot asked for in words travels on without closing the others.
- **Decision:**
  - `propose_bot` and `revise_bot_proposal` are Anbot's tools and work only in Anbot's own chat with the user; `ds-bot/src/host/tools.js` hides them from every other Bot, group and background task. A draft is a proposal, never a Bot.
  - The draft lives in `state.proposals`, keyed by its id. At most `PROPOSALS_MAX` (200) records are kept, and a draft still waiting for the user outlives a settled one, so agreeing never finds the draft gone.
  - The card is drawn in the chat by `ds-bot/src/features/proposals/client/proposal-card.js`. Its two actions are user-channel calls and never a Bot tool: `proposal-agree` and `proposal-drop` (`ds-bot/src/host/channel.js`).
  - Only `proposal-agree` creates a Bot, and it runs the existing create path with `createdBy` Anbot, `managers` the draft's leads and `createdVia: 'proposal'`. A dropped draft, a refusal and a name conflict create nothing; a conflict leaves the draft in the user's hands.
  - The job contract is the `spec` with its seven fields (domain, notResponsible, inputs, deliverables, dod, escalation, stopRules); a draft without them is refused. A Bot with no model of its own runs on what its first lead runs on, unless that lead runs on a local agent — the local agent is the user's to decide, so the card asks.
  - The other roads stay open: a Main Bot's `create_bot` and the user's own create form. #115 keeps both until the owner retires them.
- **Consequences:**
  - Nothing is on the roster before the user agrees; the draft is the only record of what was asked.
  - The created Bot records `createdVia: 'proposal'`, so the two roads stay apart afterwards, and `isNewBot` reads that field: a Bot from a draft is new until a Goal gives it a task.
  - Agreeing is also the user's approval of what the card asked for — a working folder of its own, a local agent.
  - A revision changes the draft, not the Bot: the card shows what changed and the user still agrees.
  - Nothing is taken from the user until the owner retires the old roads.
- **Reopen condition:** The owner retires the create form or the Main Bot's `create_bot` road, changes the card's fields, or changes the rule that only the user agrees.

## ADR-034 — The intent reader runs before the turn, classifies itself, and is capped by day

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #113 puts one reader before any work is assigned: it reads the user's message once, says what they want, for what, under what limits, what is missing, who should take it, and what could go wrong. The brief leaves the trigger, the chat/task split, the default, the daily cap and the correction's effect to be decided by best practice.
- **Decision:**
  1. Trigger: a user message in Anbot's or a lead's own private chat, at the first step of its turn (`agent/pre-step`, step 1), before the model sees it. Group chats, subagents, background tasks and professional Bots' chats never call it. It reads once per turn.
  2. The call classifies itself. `kind: 'chat'` keeps one record line, makes no card and hands nothing on; a task answer makes the card and the `intent` a work carries. An output the fixed format cannot read keeps one line with the error and makes no card.
  3. The call is one model call outside every agent loop, with no tools and no acting. Its model is the receiving Bot's own API route, else the team default.
  4. Default on, because it guards against assigning the wrong work; the user can turn it off in Settings (`intent-set`).
  5. A daily cap (`tokensPerDay`, default 50,000) counts the real usage the provider reports, resets at local midnight, and a turn that would start over it does not call. `intent-set` changes both the switch and the cap.
  6. Result: one `intent` session event plus one record in `state.intents`; the chat shows a `kind: 'intent'` card for a task. The lead comes from the roster and must be a Main Bot; uncertainty is `null` with a reason.
  7. Correction: `intent-correct` is a user-channel write only; it appends a line and updates the intent and every open or closed work made from it. The corrected words win.
- **Consequences:**
  - A user message in a Main Bot's private chat waits for one extra model call before its turn; the daily cap bounds the cost.
  - A chat read is never silent: one record line stays in `state.intents` and in the session log.
  - Analysis failures never fail the user's turn; they leave a line.
- **Reopen condition:** The owner moves the trigger, the default, the daily cap, or the correction's effect; or the interface half needs a different card shape.

## ADR-037 — Skill ledger: facts only, misses judged only against an expectation

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #84 is the first step of the skill system in #88: skills are offered, loaded and judged for misses. The map layer records why (docs/research/2026-12-02-skill-trigger-reliability.md): a use rate cannot tell "did not need it" from "did not trigger", so the record needs the task-level expectation and what the doing Session actually loaded. Proficiency is a separate measure and must not punish a missed trigger.
- **Decision:**
  1. One row per work ticket given to a Bot, in `state.skillLedger`, keyed by the work id. A Goal task that carries a work (`task:<id>`) is a ticket too. A group wait and a subagent run are not tickets: neither hands work to one Bot.
  2. `given` is the receiver's `skillShortlist` names at the moment the ticket opens, as a snapshot; later shortlist edits do not rewrite it. A Bot without a shortlist records an empty list, not the whole catalog.
  3. `loaded` is read from Session events with the same call/result pairing the task evidence uses: only a `skill` call whose result came back without an error counts. No load records an empty list.
  4. `expectSkills` comes only from the delegator (`delegate_work`'s `expect_skills` to `openWork`'s `expectSkills`). Without it the row judges nothing and `missed` is empty.
  5. `missed` is the pure comparison `expectSkills` minus `loaded`; a repeated name counts once.
  6. `outcome` follows the ticket: its live state while open, its close result (`answered`, `abandoned`) or `dropped` after it goes. The ledger invents no outcome.
  7. The read interface `skill-ledger { botId }` is in `READS`, newest first, at most 200 rows per Bot; the stored rows are capped at the same number per Bot.
  8. Proficiency is not computed here; the ledger is the source a later proficiency measure conditions on loaded work.
- **Consequences:**
  - A later missed-skills view or experiment can read the ledger; no interface ships in this change.
  - `delegate_work` gains one optional parameter, which lengthens every Bot prompt that carries the team tools; the smoke's in-place condense calibration moves with it.
  - An old team gets `state.skillLedger` on its first ticket; nothing else is migrated.
- **Reopen condition:** The owner or the skill-system design (#88) changes what a ticket is, how an expectation is written, or whether proficiency may read the ledger.


## ADR-032 — The Workflow engine port ships at parity first, and its capability switches start off

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** ADR-017 puts Anbot's Workflow capabilities behind DSH's `workflowEngine` seam as a second entry of the `anbot` package. The engine replaces `@deepseek-ai/dsh-workflow-ptc` without changing what Bots, runs or the client see, and the later slices (journal and resume, escalate and holes, world and report, budget, the module page) each need a stable place to attach.
- **Decision:**
  - `ds-bot/workflow-engine` (source `ds-bot/src/workflow-engine/`) is a port of DSH 0.2.2-rc.5's `workflow-ptc` host and script-execution halves (MIT; ADR-013 evidence in `docs/reuse/code-reuse-registry.json` and `NOTICE`). It imports no `dsh-workflow-ptc` internal module; the confined-process guest travels as an embedded source from `guest.mjs`.
  - Parity is the gate: `start()` validates meta, body and limits synchronously; the six `workflow/*` events keep their names, payloads and timing; the script globals stay exactly `agent`, `parallel`, `pipeline`, `phase`, `log`, `args`; children start on DSH's subagent seam with the same five options and the same caps; cancellation and disposal match.
  - The seven capability switches (`journal`, `resume`, `escalate`, `holes`, `world`, `report`, `budget`) are booleans in the engine row and default to `false`. This slice gives them only a position and a registration, no behavior; a capability opens with the slice that ships it.
  - The engine registers `{ name, version, capabilities }` through anbot's `anbotWorkflowEngine` service at startup; anbot exposes the read-only `workflow-engine` endpoint for the module page. A profile without anbot runs the engine at parity and registers nothing.
  - The desktop app mounts the row from its launch overlay (`reconcileGoal(profile, true)`, explicitly on at the call site); the bench has its own `ENGINE=anbot|ptc` switch and a bench-only overlay generator until both halves of #67 merge.
- **Consequences:**
  - A DSH upgrade includes re-porting the two halves and re-running the parity test; the parity test only finds differences, it cannot merge them.
  - The engine's behavior and events are testable against DSH's base engine in one process with fake seams; the bench proves the real confined process and the preset mount.
  - The module page can show a truthful engine and switch state before any capability has behavior; until #68–#74 open them, all seven read `false`.
- **Reopen condition:** DSH's base engine ships one of the capabilities, so the matching module only duplicates it; or the port is shown to weaken confinement or break parity, in which case ADR-001's DSH-change path applies to that capability.

## ADR-033 — Advisor: one consultation layer, five real triggers, bounded and off by default

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #111 asks for a stronger model to look at what a Bot did and give advice. The owner's brief fixes the product semantics: a configuration layer, not a new Bot type; off by default; five real moments; a bounded context; a fixed machine-readable format; every opinion recorded in the session and visible on the star map. The advisor is Anbot's own plugin module over DSH's documented model service, not a second agent runtime.
- **Decision:**
  - The advisor is one record on a Bot (`bot.advisor`) and one host module (`ds-bot/src/features/advisor/host/`), not a new Bot type and not a second runtime. `normalizeAdvisor` cleans the saved record; a Bot without one has the advisor off.
  - The defaults are: off, no target, all five triggers on, scope `digest`, delivery `show`, and the limits `perTurn` 1 and `tokensPerDay` 50,000.
  - The five triggers are `plan`, `stage`, `turnEnd`, `failure` and `manual`. The first four are automatic; `manual` is the user's own `advisor-review` endpoint on the Bot channel.
  - The target is a saved model or a saved Bot. With no saved target a professional Bot inherits its first manager; Anbot and the other Main Bots have no manager, so they must name a model and the advisor does not run without one. A Bot that advises answers in character: the advisor system prompt, then that Bot's name, role and the start of its instructions.
  - What the advisor reads is the digest the star map shows (`digestOf`, `ds-bot/src/shared/star-model.js`), never the session text: the latest turns, at most eight of them and 24,000 characters. The scope widens it to the changed file paths — paths, never file bodies — and `digest-changes-tests` adds the test output cut to 4,000 characters.
  - One model call outside the agent loop: `purpose: 'advisor'`, no tools, a 60-second deadline. The answer is at most five notes, each `must`, `suggest` or `optional` with a reason.
  - Every opinion is a plugin record in the reviewed session: `plugin:anbot/advisor-opinion` with `data.kind: 'advisor-opinion'` (`ds-bot/src/shared/advisor-records.js`). The star map names the note on that turn's star, and the adoption is a second record, `plugin:anbot/advisor-adopted`.
  - The delivery is one of `show`, `send` or `block`. `show` records the opinion and the card is how the user sees it; `send` hands the notes to the model it advises; `block` cancels the running turn when a note is `must`, with the inbox kept.
  - Adoption is the small `advisor_adopt` tool, offered only to a Bot that has an advisor, and the adopted notes are handed back to that Bot.
  - The day's spending is recorded under `state.advisorUsage` and reset per local day in `rt.config.timeZone`, the team's own midnight (`dayKey`, `ds-bot/src/features/advisor/host/advisor-config.js`); `perTurn` bounds the automatic looks of one turn, and a manual look is not counted.
- **Consequences:**
  - Off by default: no model is called until a Bot's advisor is on and has a target.
  - Only the digest, a path list and a cut test output reach the advisor; the session text never does.
  - An answer that cannot be read becomes one `optional` note that says so, and a look that fails is the advisor's, never the Bot's: no opinion is dropped silently.
  - The opinion is a record in the session, so the chat and the star map show it whether it was adopted or not.
  - The advisor never speaks to the user: the user sees the opinion as a card, and the model it advises is the one that receives the notes.
- **Reopen condition:** The owner changes the trigger set, the default target, a limit or the delivery; or DSH ships an advisor of its own that the plugin should use instead.

## ADR-035 — A lead is what the roster says, leads by a bundled skill, and acceptance comes from facts

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #112 makes the second tier real: a lead takes a goal, splits it, assigns it to professional Bots, watches, reviews with evidence and reports. The design (§10.1, §10.3) puts the tier in the roster and the lead's own Goal on its roster entry; the group Goal design defines the write rules. Nothing may invent a second promotion path, a static "passed" flag, or a long hard-coded prompt.
- **Decision:**
  1. Who is a lead is read in one place: `state.mainBotIds[1..]` (`rt.isLead`). Only the user's `setMain` writes that list; no result, grade or behavior adds a professional Bot to it.
  2. The six steps are one bundled skill, `anbot-leading`, in `ds-bot/src/features/skills/host/skills/anbot-leading/SKILL.md`. Its provider answers only for a lead's Agent scope, a lead's stored `skillShortlist` names it when it has one (migration and role changes keep it there), a lead without a shortlist is not given one (a shortlist hides every other skill), and a professional Bot's catalog never shows it.
  3. A lead's own Goal is one record on its roster entry (`bot.goal`), written in its own chat by `lead_goal` with the same rules as `group_goal` (align, start, pass with evidence, rework, complete, stop); a terminal Goal moves to `bot.pastGoals` before the next draft or start. The tool is not served in group sessions, background tasks or professional Bots.
  4. "Accepted" is derived, never stored: `leadAcceptanceOf(botId)` returns six items (`takeGoal`, `split`, `assign`, `watch`, `review`, `report`), each with the record or event that carries it; `accepted` is true only when all six have evidence. The `lead-acceptance` read endpoint returns it, and the roster carries `leadAccepted`.
- **Consequences:**
  - A professional Bot cannot promote itself, and a lead cannot promote one; the only path is the user's roster action.
  - The skill's text is the capability's instructions; changing behavior in the six steps is editing the skill, not shipping demo data or a model prompt.
  - A stale or partial lead shows its missing items; the interface reads `leadAccepted` and the items, never a guess.
  - Delegating from a lead's own chat attaches the work order to its own Goal task (`goal:<goal>:<stage>:<task>`), so one task and one ticket stay the same record; group Goals keep the existing group path.
  - Completion still needs every stage passed and typed checks verified (the group Goal rule); a goal with no typed checks can pass stages but not complete.
- **Reopen condition:** The owner decides a professional Bot may be promoted automatically, a lead may keep several own Goals, or acceptance may be reversed by a manual decision.

## ADR-036 — The unified data source: one local library, five calls, files first

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #82 is the first host step of the unified data source: memory, knowledge, documents and terms in one local library, layered by Anbot's own scope and each project's. The design note (`docs/plans/2026-12-05-unified-data-source.md`) keeps eight points open for the owner and gives each a recommended default; the implementation landed on those defaults, and the owner may still change them.
- **Decision:**
  - One host service, `rt.dataSource`, with five calls — `get(scope, id)`, `put(scope, record)`, `list(scope, filter)`, `search(scope, query, options)` and `merge(scope, records)` — plus `device` and `reindex`. The storage sits behind them.
  - The caller names the scope; nothing is guessed. The library's scopes are `anbot`, `shared` and `project:<id>`, read from the most specific to the widest (`project:<id>` → `shared` → `anbot`). `team`, `bot:<id>` and `group:<id>` are memory's, and they go through memory.js's own changes, never around it (ADR-006).
  - The first version is files: one Markdown file per record under `<data directory>/library/`, with the record's id, type, scope, field times and devices, its sources and its delete mark in the frontmatter. The types are `knowledge`, `doc` and `term`, and a scope folder keeps them under `knowledge/`, `docs/` and `glossary/`. `INDEX.md` is written from the records for a person and is never edited.
  - Merging follows four rules: the same record again is a no-op; a field takes the newer change; a field changed on both sides at the same moment keeps one deterministic copy and leaves the other in `library/conflicts/<id>-<device>-<at>.md`; a delete is a tombstone that wins, unless a later restore brings the record back. A change made beside a delete goes into the conflict file too.
  - Search reads a SQLite FTS5 index with the trigram tokenizer under `library/.index/`, rebuilt when missing; when SQLite or FTS5 is unavailable the search reads every record and ranks with BM25. The index is never the truth: delete `.index/` and the next search rebuilds it.
  - Anbot's own bundled notes — every skill under `ds-bot/src/features/skills/host/skills/` (its `SKILL.md` and its references) and the technical notes copied into `ds-bot/knowledge/` — are registered in the `anbot` scope at the first read of a writable host: a new note is added, a changed one rewritten and one the bundle no longer has retired. The records are the person's after that; nothing imports the person's own DSH and a note deleted by hand stays deleted.
- **Consequences:**
  - The data is portable and readable without the host; a damaged index costs one rebuild, not the data.
  - Memory keeps its single writer and its own file format; the data source only adapts it.
  - A delete is a tombstone, so a merge never revives a removed record, and the body stays in the file as a way back.
  - The storage architecture is not a final decision: a later backend replaces the file implementation behind the same five calls, and a migration reuses the same record ids and tombstones.
  - Field times come from each device's own clock, so a wrong clock lands in a conflict file rather than deciding by itself.
- **Reopen condition:** The owner decides the storage architecture, a record type or scope beyond these, or a merge rule different from the four; or ADR-006's single memory writer changes.

## ADR-043 — A lead's own Goal is one `goal` field on its roster entry, read only

- **Status:** Accepted — the owner's brief for #95 fixes this version's shape; the owner may extend it
- **Context:** Design §10.3 says a lead may open Goals of its own, stored on its roster entry at the same level as `bot.tasks[]`; it also says a lead may have several at once. #95 only reads them: no tool writes a lead's Goal until the lead-capability package (#112) lands. The brief for #95 names the field `goal` (one object, the same shape as a group Goal) and sorts a lead's routes by `createdAt`.
- **Decision:** `rt.routesOf(leadId)` reads one Goal from `bot.goal`, not a list, and adds it after the Goals of groups the lead administers; all routes are sorted by `createdAt`. There is no new Bot tool and no write path in this version. A lead without a Goal gets an empty list and the page shows its empty state.
- **Consequences:**
  - Existing data needs no migration: nothing writes `bot.goal` yet.
  - When #112 adds more than one own Goal, the field becomes a list and `routesOf` learns it; the page's node shape does not change.
  - `bot-routes` returns the page's node shape (`label`, `state`, `how`, `by`, `reworks`, `passed`, `evidence`) beside the column's stage shape; states are `done`, `working`, `review`, `blocked` and `next`, with `evolve` reserved for #87.
- **Reopen condition:** The owner or #112 decides a lead keeps several own Goals, or a writer needs a different field.
