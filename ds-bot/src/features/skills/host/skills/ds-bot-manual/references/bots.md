# Bots, roles and characters

A Bot is a long-lived identity with its own saved profile: instructions, model, thinking level, working folder and permissions, plus its own chat and memory. This is not a separate DSH installation profile. The **Label** is a short description under its name. It does not grant permissions. **Main Bot** is an administrative right, not just a label.

## Where and how

Open **Settings → Bots** and select a Bot. **Profile** contains **Name** and **Label**. **Instructions** define its work. **Working folder → Folder** sets where file tools and commands start. The avatar editor offers **Bot**, **Upload** and **Library**; **Reset** restores the default character.

The same name and avatar controls apply to Chief, the initial Main Bot. Editing them does not change its Main Bot rights.

Call `list_bots` to inspect the team. Call `update_bot` without bot to change yourself. Supported fields include name, role, instructions, color, avatar, model, effort, work_dir and spec. Instructions replace the old text; preserve rules the user still wants. Use an absolute working folder, such as /opt/projects/site. An empty work_dir returns to the team workspace. A folder change can need user approval.

The spec field is the Bot's job contract, for a professional Bot whose job the user spelled out. Its fields are domain (what it owns), notResponsible (what it does not), inputs (what it must receive first), deliverables (what it hands back), dod (the acceptance standard), escalation (when it hands work to the user) and stopRules (when it stops). Each field is text or a list of short lines, at most 12 lines and 600 characters. Leave a field out to keep its saved text; an empty value clears it; null clears the contract. domain, notResponsible, deliverables, dod and stopRules enter the Bot's prompt; inputs and escalation are stored but not yet used.

Only a Main Bot can call `create_bot` or change another Bot with `update_bot`. Check for duplicates first. Do not invent a model preference: pass model or effort when the user names one. A Main Bot archives or permanently deletes a professional Bot with `delete_bot` only after writing a rebuild list of the whole team; a chat turn asks the user on the card, while an external API/MCP run whose token has the `team:manage` scope uses it as the authorization and shows no card. A private Bot is deleted by the user only. Any Main Bot can make another Bot a Main Bot or remove that role with `set_main_bot`, except it cannot demote itself, the team keeps at least one Main Bot, and a Main Bot that still manages professional Bots hands them over first. There can be several Main Bots.

## Private Bots and local agents

The user controls **Privacy → Private**. Give private work a separate folder. Other Bots cannot read a private Bot's folder, memory or history. Sending messages out or writing outside its folder requires approval. A private Bot cannot be a Main Bot or join a group. Deleting it does not automatically release its protected records and folder. This is a team boundary, not an OS sandbox: shell and network access still matter.

The user can choose **Local agent** when creating or configuring a Bot. This uses an installed CLI's sign-in, models, tools and context. Only the user switches between DS Bot models and a local CLI, or between CLIs. There is no update_bot field for that route switch.

## Common problems

- A role named “Main” does not make a Bot a Main Bot. Ask the user to review its actual rights.
- A changed folder is not a permission grant for every file on disk. Respect approval cards.
- A local agent's tools and context differ from shared DSH tools. Check the CLI's setup in **Settings → Local agents**.

Sources: README.md (Bot, Main bot, Private bot, Local agents); src/features/bot-settings/client/bot-settings.js; src/host/tools.js; docs/plans/2026-10-27-private-bots.md.
