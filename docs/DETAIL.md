# Danger guard

Stops destructive commands before they run, protects credential paths, and requires evidence before a file is edited for the first time in a session.

![Capability map covering command safety, file safety, first-edit evidence, permissions, observability, integrations, and privacy.](images/capability-map.svg)

The map covers the plugin's user-facing feature families. Exact command spellings, exceptions, and the full permission-preset matrix stay in the package README.

## How a verdict is decided

![Three independent checks combine into an allow, ask, or deny verdict before the host dispatches a tool call.](images/guard-flow.svg)

A denial stops the call and gives the model a reason plus a specific way out. An `ask` verdict goes through the host's approval flow. The permission preset and the sandbox boundaries decide the final disposition; the full matrix is in the package README.

## First-edit evidence

The fact gate checks successful reads, project-level reference searches, and the test/e2e/docs layers required by the write's risk tier.

![Low, middle, and high risk edits require different evidence; quota release never waives a missing read.](images/fact-gate-tiers.svg)

The settings card exposes the thresholds and search-tool names used by this flow. Evidence counts only when the underlying tool call succeeded. If the evidence cannot be determined, the gate asks the user instead of silently allowing the edit.

`apply_patch` has a fixed boundary outside the card: every operation target is checked separately, and an empty patch, one the official parser rejects, or one over the 128-target budget is refused outright. That refusal still applies when `factGateEnabled` is off.

## The settings card is the reference

Every visible field on the **danger-guard** card carries its own hint, in the host's language. Defaults, ranges, and the effect of changing each value belong there; this document does not keep a second field list that can drift.

All values written through the card are read again at the next decision, so changes take effect without restarting the host.

## Settings outside the card

`preflightEnabled` is the only settings field without a card control. It is volatile, but the settings entry registers its form with `auto: false`; set it in the settings row's `config:` block instead. Turning it off only removes the reference context attached to a read result, not the fact gate's evidence requirements.

## What it needs from outside

Nothing it cannot supply itself — no external CLI, interpreter or credential. `zg_search` counts as evidence only when the Zvec indexed search plugin is installed.

MCP command tools are recognized only when the tool name starts with `mcp__` and the arguments carry a `command` / `cmd` string; MCP edit tools are recognized by their final name segment (`write_file`, `edit_file`, `create_file`, `replace_in_file`, `patch_file`, `str_replace`, `write_text_file`, `append_file`, `replace_text`, `insert_text`, `delete_text_range`, `apply_diff`, `apply_patch`), and write text from `content` / `file_text` / `new_text` / `new_string` / `new_str` / `text` enters this session's own edit ledger; read evidence also accepts `read_multiple_files`, whose `paths` / `file_paths` array records and settles each target. No MCP server configuration, credential or connection is read; other MCP tool names stay outside the guard.

## Further detail

The rule vocabulary, the permission-preset behaviour, the sandbox deferral and the known boundaries are in the package README (`README.md` / `README.zh-CN.md`).

## Feedback

Issues and pull requests are welcome: [https://github.com/JayYuen666/dsh-danger-guard/issues](https://github.com/JayYuen666/dsh-danger-guard/issues).

If a plugin fails to boot, include the dsh host version, the profile install shape, and the browser console line. The `missed the module table` line is especially useful: it tells us whether the shared client row was materialized.
