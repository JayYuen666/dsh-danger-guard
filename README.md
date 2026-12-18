<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/JayYuen666/dsh-danger-guard@main/icon.svg" width="96" height="96" alt="dsh-danger-guard logo" />
</p>

<h1 align="center">dsh-danger-guard</h1>

<p align="center"><em>Dangerous shell commands and credential edits, physically refused before dispatch.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-danger-guard"><img src="https://img.shields.io/npm/v/@jayyuen66/dsh-danger-guard?style=flat-square&logo=npm&logoColor=white" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-danger-guard"><img src="https://img.shields.io/npm/d18m/@jayyuen66/dsh-danger-guard?style=flat-square" alt="npm downloads (18 months)" /></a>
  <a href="https://github.com/JayYuen666/dsh-danger-guard/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayYuen666/dsh-danger-guard/ci.yml?branch=main&style=flat-square&label=ci" alt="ci" /></a>
  <img src="https://img.shields.io/badge/license-MIT-4c1?style=flat-square" alt="MIT" />
  <img src="https://img.shields.io/badge/node-%3E%3D24.22.3-4c1?style=flat-square&logo=nodedotjs&logoColor=white" alt="node" />
  <img src="https://img.shields.io/badge/dsh-%5E0.3.0--rc.3-658EFF?style=flat-square" alt="dsh" />
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" /></a>
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=typescript,nodejs,react,vitest,githubactions" alt="tech stack" />
</p>

<p align="center">
  <a href="https://github.com/JayYuen666"><img src="https://img.shields.io/badge/GitHub-JayYuen666-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub" /></a>
  <a href="mailto:cqwkkj@gmail.com"><img src="https://img.shields.io/badge/Email-cqwkkj@gmail.com-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email" /></a>
  <a href="https://twitter.com/JayYuen666"><img src="https://img.shields.io/badge/Twitter-X%2FJayYuen666-000000?style=flat-square&logo=x&logoColor=white" alt="Twitter/X" /></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/lang-简体中文-658EFF?style=flat-square" alt="简体中文" /></a>
</p>

**A pre-execution guard for [dsh](https://github.com/deepseek-ai/deepseek-harness): dangerous shell commands and credential edits are physically refused before dispatch, and the model is handed the reason plus a working way out.**

> [!IMPORTANT]
> This package has been merged into [`@jayyuen66/dsh-sentinel`](https://www.npmjs.com/package/@jayyuen66/dsh-sentinel) as its guard segment. New installs should take sentinel directly; this package stays installable but receives no further feature work.
>
> To switch over: install sentinel, remove this package from the profile, then restart dsh.

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What it does

- **It blocks at dispatch, it does not advise.** The decision is a synchronous predicate on `ctx.tools.guard`: returning a string rejects the call, and the host turns the reason into that call's error result. The model reads why the call was refused and what to write instead.
- **Three defences.** Dangerous shell commands, including `terminal_send` judged as command text; credential and secret paths on edit / write / `apply_patch` (`secretPathDeny`, matched by argument-key shape for editors and by the official patch parser for `apply_patch`; a target beyond the judgable limit is refused as `opaqueTarget`); and the first-edit fact gate (`lib/fact-gate.ts`: an edit whose target was not read, or lacks the evidence its risk tier requires, is refused with an action list naming the missing evidence; `apply_patch` is judged per target).
- **Preflight hands the reference surface over early.** On `tools/post-execute`, a read-only inspection (`read` / `view` / `str_replace_editor view`) gets its reference context attached to that read's result, so the model sees who references the target before its next edit. A blind edit gets the fact gate's action list and must read the target itself.
- **It exposes no extra surface.** No model tools, no CLI subcommand, no HTTP server of its own (only the `dangerGuardStats` namespace served through the host's `/api` gateway), no writes to disk and no network call. Optional host services are consumed when present; without them it keeps blocking and falls back.
- **Every refusal carries a way out.** The verdict holds a structured `Fix` naming the offending flags or targets, so the model reads "change these words and it passes". On an `ask` hit, one fixed read-only blast-radius rehearsal runs with no model input interpolated; repeated identical hits in one session are deduped.

### How a verdict is decided

- Only `bash` and `pwsh` command strings, `terminal_send` text, and MCP tools named `mcp__<server>__<tool>` whose arguments carry `command` / `cmd` are judged. Non-string input passes.
- One POSIX state machine does segment splitting, word lexing, the structure view and the unclosed-quote check. Wrapper words (`lib/prefix-tables.ts`), binary path prefixes, quoting and backslash continuations are not escape hatches: `git commit "--no-verify"` really skips the hook, and `"rm" -rf ~` judges like the unquoted form.
- **When unsure, let it through** - except an execution face that cannot be seen: an unextractable nested `-c` / `eval` body, nesting past the drill-down limit, or a command past the judgable length limit becomes `nestedShellUnconfirmed`; an interpreter running a code string or stdin (`python -c`, `python -`, `node -e`, ...) becomes `interpreterCode`. Both need explicit confirmation or a rewrite as one plain, quote-balanced layer. `interpreterCode` is not deferred to the sandbox in workspace-write: a code string can cause network or process side effects, while the sandbox only governs writes.
- **Deny wins over ask.** A command holding both an `ask` and a `deny` segment resolves as `deny`; the scan continues until it has a `deny`.

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Install

```sh
dsh plugin --profile web add @jayyuen66/dsh-danger-guard
```

Remove with `dsh plugin --profile web remove @jayyuen66/dsh-danger-guard`.

- **Requires Node.js `>=24.22.3` and host `dsh` `^0.3.0-rc.3`.** The range is read from `engines.dsh`; prereleases inside the window count (`0.3.0` satisfies; `0.4.0-rc.1` does not). A refused host needs `dsh plugin --profile <p> allow-version <pkg>@<ver> --dsh-version <exact> --accept-risk`. The support window rolls: this package is verified against every released host version inside the window at publish time and re-verified once the window moves, so the version number in this bullet is not a standing promise.
- **Package shape:** host packages imported for value stay externalized through peers; artifacts are minified on purpose; no TypeScript declarations ship, because the host loads `host.js`, `settings.js` and `client.js` by package name; `locale/` and `docs/` ship for the plugin page.

### Shared version floor

This package declares `^0.3.6`. A lower `overrides` pin installs a copy without the names imported at runtime: the host reports `N entries did not activate` together with `does not provide an export named ...`. The client stylesheets (`meta.stylesheets`) and the save-path `useInvalidFields.clear({ guard })` need `0.3.4` or later, and `./tool/gates` used by `scripts/gates.mjs` is not in `0.3.3`; the `^0.3.1` / `^0.3.2` ranges only keep older plugins compatible. Keep the pin at or above the declared range; a profile `overrides` pin still applies on top.

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Verify it is live

1. **Mounted:** the plugin page shows the danger-guard card, and `dsh --profile web --dump-config` lists this package's layer. `--dump-config` rewrites that profile's root assembly file, so read stdout and stderr separately; an unmatched patch target appears only on stderr.
2. **Blocking:** ask the agent to run `git commit --no-verify`; the call must fail with `Error: <reason>` naming a way out. `noVerify` is denied in all four presets, so "no change in behaviour" means the gate is not mounted.
3. **Settings:** open the card, change a value, `Save` becomes enabled, and the write returns 200. On a non-loopback page the controls are disabled with a read-only status.
4. **Stats:** opening the card (or pressing Refresh) invokes one Remote method on `dangerGuardStats`; it is read on demand, never subscribed.

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Enabling it in dsh

- **Bundle form:** `dsh.bundle.patch` in `package.json` points at `cordis.patch.yml`, and `dsh plugin add/remove` maintains the assembly layer.
- **Two rows plus a supplier:** `- id: danger-guard` is the guard half (no `Config`); `- id: danger-guard-settings` is the settings half (strict schema, subpath `./settings`); a `dsh-plugin-shared` row supplies the card's shared components - keep it enabled. Only the bare-package guard row brings up the card, and the card loads on the web platform only.
- **Scope:** the bundle inserts its rows at the profile root, so the guard is global and covers every agent chain. A second scoped mount steps aside because the instance lock is process-wide; keep one mount at the profile root.
- **Defaults and failure:** deployment defaults live on the settings row's `config:`; card values win. A broken settings line fails only the settings entry, and the guard falls back to the built-in defaults. A missing `tools` service means the entry never activates, and the startup diagnostic names it.

## <img src="https://api.iconify.design/lucide/ban.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What the rules block

Each row is one rule family; `allow` hands the call to the host and its sandbox, `ask` raises an approval request, `deny` refuses it. `RO` read-only, `WS` workspace-write, `FA` full access (`approval: never`), `AR` auto review.

| Family | Blocks / passes | RO | WS | FA | AR |
|---|---|---|---|---|---|
| Git hook bypass (`noVerify`) | `--no-verify` and its unambiguous abbreviations on `commit` / `push` / `merge` / `cherry-pick` / `rebase` / `am`; `commit -n`; `git -c core.hooksPath=` and `git config core.hooksPath <dir>`. Dry runs (`git push -n`, `git cherry-pick -n`) and config reads pass. | deny | deny | **deny** | **deny** |
| Catastrophic `rm` (`rmrf`) | Recursive and force against `/`, `~` and `~/...`, the literal home path, `.` / `..`, system and user directory trees, and absolute globs; `Remove-Item -Recurse` on those targets. Project-relative cleanup (`rm -rf node_modules`), force-only or lower-case recursion-only commands, `/var` and `/tmp` pass. | allow¹ | deny² | allow | **deny** |
| Scoped `find` deletion (`findDelete`) | `find` / `xargs` deletions with a predicate or path scope. A bare `rm`-family deletion stays under `rmrf` or `secretDelete`. | deny | ask | allow | allow |
| Download-and-run (`pipeShell`) | `curl` / `wget` / `fetch` piped into a shell or script interpreter, including through `sudo`, `xargs`, `parallel` or process substitution; Python / Node / Perl / Ruby / PHP / Lua / osascript count because they execute stdin. `curl -O`, `curl ... \| jq`, and a pipe with nothing downloaded pass. | ask | **deny** | allow | **deny** |
| Long-running dev server (`devServer`) | Bare `vite` / `next` / `nuxt` / `watchexec`, `webpack serve` / `--watch`, `cargo watch`, `npm` / `pnpm` / `yarn` / `bun run dev` / `watch` / `serve` / `start`, and long-running packages via `npx` / `bunx` / `exec` / `dlx`. Detection only: every preset hands the family to the host's cooperative timeout. | allow | allow | allow | allow |
| Secret-path edits (`secretPathDeny`)³ | Edits / writes / `apply_patch` targeting `.ssh`, `.gnupg`, `.aws`, `.kube`, `.docker`, the `.env` family, `*.pem` / `*.key` / `*.p12` / `*.pfx` / `*.keystore` / `*.jks`, credential JSON and `.git/config`; a target beyond the judgable limit is refused as `opaqueTarget`. `.env.example` and non-secret paths pass. | deny | deny | **deny** | **deny** |
| Secret deletion (`secretDelete`) | `rm`-family deletion of a secret path or `.git` metadata, including globs, `find` start paths / `-name` / `-delete` / `-exec rm`, and `xargs rm` sources. Non-secret relative paths pass. | deny | ask | allow | allow |
| Secret reads (`secretRead`) | `cat` / `head` / `tail` / `less` / `grep` / `rg` / `sed` / `awk` and similar reads of a secret path; native / MCP read tools (`read`, `read_image`, `str_replace_editor view`, `read_file`, ...) whose target hits the same table. Non-secret files pass. | ask | ask | allow | allow |
| Interpreter code string (`interpreterCode`) | `python -c`, `python -`, `node -e`, `perl -e`, `php -r`, `ruby -e`, `lua -e`, `osascript`, and the same through a path prefix. | ask | ask | allow | allow |
| Unextractable nested shell (`nestedShellUnconfirmed`) | A nested `-c` / `eval` body that cannot be extracted, nesting past the drill-down limit, or a command past the judgable length limit. | ask | allow | allow | allow |
| GitHub remote destruction (`ghDestroy`) | `gh repo delete` / `archive` / `rename` / `transfer`; destructive subcommands on releases, projects, codespaces, runs, caches, secrets, variables, labels, issues and gists; `gh pr merge --admin`; `gh api -X DELETE`; a visible GraphQL mutation. Read-only queries pass. | ask | ask | allow | allow |
| Git and infrastructure destruction (`gitResetHard` ... `dbMigrate`) | `reset --hard`, `checkout` / `restore` discards, `clean -f`, `stash drop`, `branch -D`, force push; `terraform destroy` / `apply -auto-approve`, `docker prune`, `docker compose down -v`, `kubectl delete`, and migration runners. Each has a legitimate use, so these ask instead of hard-denying. | ask | ask | allow | allow |

¹ In read-only the host refuses every write, so every target is covered; the guard defers and the host returns its official denial plus the `sandbox_permissions` escalation path.
² In workspace-write a target the sandbox fully covers is deferred to the host (allow); a target that encloses a writable root is denied because the sandbox is a path allow-list with no atomicity - `rm -rf ~` would wipe the workspace before the boundary stops it.
³ Secret-path writes (`secretPathDeny`) and the first-edit fact gate are not in the preset matrix: they are not preset-dependent and keep applying in every preset, including full access.

**Full access** means `approval: never`: for the bash-verdict families above, hits only increment the card's stats, except `noVerify`, which stays denied. A custom `danger-full-access + ask` reuses the workspace-write column, except `nestedShellUnconfirmed` stays `ask` because that arm has no sandbox. **Auto review** keeps three deterministic hard stops (`noVerify`, `rmrf`, `pipeShell`); everything else goes to the reviewer so the same action is not asked twice. When `approval: never` makes asking impossible, an `ask` collapses to `deny` with a note. When no sandbox mode is readable, a conservative column applies: write-side rules block and "cannot tell" still asks.

**Sandbox deferral.** `rmrf` is the only bash family with one. It applies only when the executor reports confinement, the resolved mode is not full access, and the target neither encloses nor lies inside a writable root (the workspace root, granted extra roots, `/tmp`, the platform temp directory; if any entry is unreadable, no scope is granted). `~`, `/`, `.` and `..` are never deferred. `secretPath` never defers: a false block sends the user to the terminal, while a miss leaks credentials.

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Settings

Settings live on the **danger-guard** card, and the card is their documentation: every visible field is grouped by purpose, carries a one-line hint in the host's language, and shows its default and range. This README does not keep a second field list that can drift.

`preflightEnabled` is the only field without a card control. Set it in the settings row's `config:` block; turning it off only removes the reference context attached to a read result, not the fact gate's evidence requirements. Values changed through the card are read again at the next decision, so no restart is needed.

**There is no allowlist for dangerous commands or disaster targets.** The `extra*` word lists and `refSearchTools` widen detection or evidence sources, not permissions. For a false positive, use the routes named in the denial text: turn `enabled` (or only `factGateEnabled`) off temporarily, take the `maxDenies` quota release, rewrite the command as suggested, or - for the fact gate - add the search tool you actually use to `refSearchTools`.

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Known boundaries

Each class is registered here and pinned by a test at its current verdict.

- **`cmd` as a segment head is not judged.** `cmd.exe /c rd /s /q C:\Windows` still escapes. The PowerShell family is covered instead: the `-c` / `-Command` body of `pwsh` / `powershell` is extracted and judged segment by segment; `-File` / `-EncodedCommand` without a code flag becomes a confirmation request.
- **Dry-run modifiers are not read.** `Remove-Item -WhatIf -Recurse ~` still denies.
- **Bare `~user` without a separator is not judged.** `rm -rf ~root` depends on the machine's account table; the delimited form `~user/...` is covered.
- **MCP command tools are judged as shell text, but have no bash sandbox.** Their write-side rules are not deferred to the resident sandbox; an explicit `sandbox_permissions` on `bash` is outside the deferral unless it exactly repeats the current `read-only` / `workspace-write` mode. `code` is deliberately not recognized.
- **MCP file tools enter the fact gate by suffix.** Write names end in `write_file`, `edit_file`, `apply_patch`, `replace_text` and similar suffixes; read evidence names end in `read_file`, `get_file_contents`, `view_file` and similar. The full table is in `lib/tool-names.ts`; `move_file` / `rename_file` / `delete_file` are not guessed.
- **`bash` redirection writes and split `terminal_send` calls bypass their gates.** `printf > f`, `tee`, `cat >` and `sed -i` bypass the "gather evidence first" requirement; a `terminal_send` command split across sends can evade the lexical check, and `submit: false` is not exempted.
- **Some `ask`-tier forms are blind.** A bare `git checkout <path>` is indistinguishable from switching branches, and `git push --force` does not resolve its target branch.
- **Msys/Cygwin mount forms are not translated, and content self-proof stops at 1 MiB.** `rm -rf /c/Windows/System32` needs a mount table on a real Windows host; above 1 MiB the guard returns "unknown" instead of reading the file, so the change counts as external and one successful read is required before the next edit.

### Extended patterns are the configurer's responsibility

Fragments in `extraSecretPatterns` are validated at load time with `new RegExp(pattern, "u")` and compiled for matching with the `iu` flags; the length cap only rejects obviously malformed input. It cannot rule out catastrophic backtracking, so whether a pattern is safe is the configurer's responsibility. An invalid fragment never takes effect and is named in the log once.

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Data and privacy

| Aspect | Content |
|---|---|
| Nothing is written, nothing is fetched | The verdict chain does no filesystem writes and no network calls; the only output surfaces are `console.*` warnings and the text sent back to the model. The one exception is the `ask`-tier rehearsal below. |
| The subprocess call (the only one) | On an `ask` hit, one fixed read-only command from `BLAST_COMMANDS` runs in the session cwd through `ctx.shell`, sharing the bash tool's sandbox and credential-scrubbed environment. Output is capped and rendered into the approval request's `reason` / `displayReason`; any failure falls back to a blind ask, and the command table interpolates no model input. |
| What it reads | The tool ledger from the session event history; `statSync` of the target and layer directories; one target-version probe and one reference scan when preflight attaches evidence to a read; one read-back of the last edited target for content self-proof; the home directory from `os.homedir()`. |
| What it keeps | Entirely in process memory - fact-gate shards, verdict ledgers and the counters the card reads - gone when the host exits, with no file left under the dsh data directory. |
| What leaves | With lesson-loop installed, the `report` payload carries cwd, session id, the matched command text or target path, the denial text, `judgeMs`, `judgeLength` and (on a secret-path hit) the resolved target forms. Each verdict additionally emits one `judge-cost` pass with face, milliseconds and character count, plus session id and cwd, never the command text or target path. Only the `judge-cost` pass is governed by `judgeStats`; the denial report has no independent switch. |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Development

```sh
pnpm install
pnpm run check     # check:pre (gates, source only) -> client build -> host build -> tests -> check:post (coverage, assembly)
pnpm run check:ci  # same chain without check:post - what CI runs
pnpm test          # vitest, with coverage
```

- `test/` has three layers: **unit** tests drive hand-written `ctx` stubs; **integration** tests drive the real `ToolRuntime` from the official testkit through `ctx.tools.execute`; **point-to-point** tests drive the real agent loop and session store, with only the model scripted. The last layer exists because executing a tool directly does not append to the session log, so "the model read or searched it" can only be credited there.
- Coverage is held at **100%** across four metrics by the `coverage` gate (it reads the raw counts in `coverage/coverage-summary.json`), so a new branch needs a case that reaches it. Build artifacts are not committed; `prepack` rebuilds them.

## Feedback

Issues and pull requests are welcome: [https://github.com/JayYuen666/dsh-danger-guard/issues](https://github.com/JayYuen666/dsh-danger-guard/issues).

If a plugin fails to boot, include the dsh host version, the profile install shape, and the browser console line. The `missed the module table` line is especially useful: it tells us whether the shared client row was materialized.

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> License

MIT. Source at [github.com/JayYuen666/dsh-danger-guard](https://github.com/JayYuen666/dsh-danger-guard).

The fact gate and the command rules are **ported in mechanism** from ECC (MIT, © Affaan Mustafa) - [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) records the upstream files, what differs in this package, and the item-by-item comparison showing that no upstream code, word list or message text was copied.
