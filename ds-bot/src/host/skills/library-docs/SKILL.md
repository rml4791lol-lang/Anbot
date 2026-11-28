---
name: library-docs
description: Use when the user asks about a third-party library, framework, SDK or CLI — its API, setup, configuration, migration, or code examples — and you are about to write against a version you are not sure of. Not for this team's own code or general programming concepts.
---

# Library docs

Answer a library question from the version the team runs against, not from memory. A remembered API is the most common way a Bot writes code that does not compile.

## Reach for it when

- The user asks about a library, framework, SDK or CLI: React, Vue, Next.js, Prisma, Tailwind, esbuild, or any other third party.
- The question depends on a version: a migration, a changed import, a new option, "it broke after we upgraded".
- You are about to write code against a major version you have not checked in this conversation.

## Leave it when

- The question is about this team's own code, its folders, or its Bots. Read the code instead.
- It is language or standard-library semantics with no third party involved.
- The package is already in the workspace: read its types under `node_modules/<package>/` first.

## Steps

1. Call the context7 tools: resolve the library, then query its docs. Both live under `mcp__context7__`.
2. Pick the closest name match. On a tie, take the one with the higher benchmark score. If the project pins a version, ask for that version rather than the latest.
3. Query one concept at a time. Two concepts are two calls, never one combined query.

## Say what you read

- Name the version your answer is based on.
- If the project pins a different version, say so in the answer.
- If the docs return nothing useful, fall back to the package's own types, then to the official site. Do not quietly answer from memory.
- Do not fetch the same library twice in one conversation unless something changed.
