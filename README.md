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
  <img src="https://img.shields.io/badge/node-%5E24.22.3%7C%7C%3E%3D26.13.1-4c1?style=flat-square&logo=nodedotjs&logoColor=white" alt="node" />
  <img src="https://img.shields.io/badge/dsh-%5E0.2.3--alpha.3-658EFF?style=flat-square" alt="dsh" />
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

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What it does

- **It blocks at dispatch, it does not advise.** The decision is a synchronous predicate on `ctx.tools.guard`: returning a string rejects the call, and the host turns the reason into that call's error result. The model reads why the call was refused and what to write instead.
- **Three defences:**
  - **Dangerous shell commands** (`bashVerdictOf` in `lib/danger-rules.ts`), including `terminal_send` from the persistent-terminal bundle, which is judged as a command in the same face. The families are listed under "What the rules block" below.
  - **Credential and secret paths on edit / write / `apply_patch` tools** (`secretPathDeny`): matched by argument-key shape for single-target editors and by the official patch parser for `apply_patch`, never by tool name. A target longer than the judgable limit is refused as `opaqueTarget` - cannot judge is not the same as safe. Native and MCP reads are not hard-denied by this write gate; their secret targets use the `secretRead` row.
  - **The first-edit fact gate** (`lib/fact-gate.ts`): an edit whose target was not successfully read, or which lacks the evidence its risk tier requires, is refused with an action list naming the missing evidence. `apply_patch` is judged per operation target; an empty patch, one the official parser rejects, or one over 128 targets is refused outright, even with `factGateEnabled` off.
- **Preflight hands the reference surface over early.** On `tools/post-execute`, a read-only inspection (`read` / `view` / `str_replace_editor view`) gets its reference context attached to that read's result, so the model sees who references the target before its next edit. Writes are not pre-read: a blind edit gets the fact gate's action list and must read the target itself. A zero-hit reference result counts only when the scan was not truncated and every walked file was actually read.
- **It exposes no extra surface.** No model tools, no CLI subcommand, no HTTP endpoint of its own (only the `dangerGuardStats` namespace feeding the card), no file on disk and no network call. Optional injections (`lessonLoop`, `sessionProjections`, `fs`, `workingDirectory`) are consumed when present; without them it keeps blocking and falls back.
- **Every refusal carries a way out.** The verdict holds a structured `Fix` naming the offending flags or targets, so the model reads "change these words and it passes".
- **On an `ask` hit, one read-only blast-radius rehearsal runs** from a fixed command table with no model input interpolated; its output is rendered into the approval request's `reason` and `displayReason`. Empty output does not prove the original action changes nothing. A failed probe falls back to a blind ask.
- **The same session, rule key and command text are not re-reported** (`AskDeduper`): no second lesson-bus report and no recomputed rehearsal, but the verdict and the prompt stay exactly as they were.

### How a verdict is decided

- Only `bash` and `pwsh` command strings, `terminal_send` text, and MCP tools named `mcp__<server>__<tool>` whose arguments carry `command` / `cmd` are judged. Non-string input passes.
- Segments split at `;`, `&&`, `||`, `|`, newline, `&`, `(`, `)`, backtick, never inside quotes. Segment splitting, word lexing, the structure view and the unclosed-quote check are four projections of one POSIX state machine.
- Wrapper words (`sudo`, `su`, `ssh`, `env`, `time`, `nice`, `stdbuf`, `timeout`, `taskset`, `watch`, `setsid`, `doas`, `pkexec`, `nohup`, `exec`, `command`, `xargs`, `parallel`, and the rest of `lib/prefix-tables.ts`; leading `VAR=x` counts too), binary path prefixes, quoting and backslash continuations are not escape hatches. A quoted flag or command word is a working spelling: `git commit "--no-verify"` really skips the hook, and `"rm" -rf ~` judges like the unquoted form.
- **When unsure, let it through** - except an execution face that cannot be seen: an unextractable nested `-c` / `eval` body, nesting past the drill-down limit, or a command past the judgable length limit becomes `nestedShellUnconfirmed`; an interpreter running a code string or stdin (`python3.14 -c`, `python -`, `node -e`, `perl -e`, `php -r`…) becomes `interpreterCode`. Both need explicit confirmation or a rewrite as one plain, quote-balanced layer. `interpreterCode` is not deferred to the sandbox in workspace-write: a code string can cause network or process side effects, while the sandbox only governs writes.
- **Deny wins over ask.** A command holding both an `ask` and a `deny` segment resolves as `deny`; the scan continues until it has a `deny`.

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Install

```sh
dsh plugin --profile web add @jayyuen66/dsh-danger-guard
```

Remove with `dsh plugin --profile web remove @jayyuen66/dsh-danger-guard`. The package is on the public npm registry, so installation needs no credentials and no scoped-registry line.

- **Requires Node.js `^24.22.3 || >=26.13.1` and host `dsh` `^0.2.3-alpha.3`.** The host range is read from `engines.dsh`, which decides compatibility alone; prereleases inside the window count (`0.2.4-rc.1` satisfies; `0.2.2` and earlier, and `0.3.0` with its own prereleases, do not). A refused host needs `dsh plugin --profile <p> allow-version <pkg>@<ver> --dsh-version <exact> --accept-risk`. The support window rolls: this package is verified against every released host version inside the window at publish time and re-verified once the window moves, so the version number in this bullet is not a standing promise.
- **No `@deepseek-ai/*` under `dependencies`** (a contract pinned by `test/publish-manifest.test.ts`): host code is consumed only through the host's own copies, so a consumer profile never materializes a second copy.
- **Package shape:** host packages imported for value stay externalized through peers; artifacts are minified on purpose; no TypeScript declarations ship, because the host loads `host.js`, `settings.js` and `client.js` by package name; `locale/` and `docs/` ship for the plugin page.
- Build artifacts are not committed; `prepack` rebuilds them.

### Shared version floor

If your profile pins `@jayyuen66/dsh-plugin-shared` with a pnpm `overrides` entry, that pin must be at least the version this package declares. A lower pin installs a copy without the names imported at runtime, and the host then reports `N entries did not activate` together with `does not provide an export named ...` at boot - the package installs fine and never loads, and no per-repository CI run can see it. From `0.2.3-alpha.3` on, `mergeBundlePlugins` binds the bundle's `dsh-plugin-shared` supply row to the **first bundle in profile layer order that inserts that row and declares the dependency**; it is not necessarily this package's own copy, so install and layer order change the supplier. A profile `overrides` pin still applies on top, and the floor above is unchanged.

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Verify it is live

1. **Mounted**: the plugin page shows the "danger-guard danger block" card, and `dsh --profile web --dump-config` shows this package's layer. `--dump-config` rewrites that profile's root assembly file, so read stdout and stderr separately; an unmatched patch target appears only on stderr. A layer line may read `# == <layer>` or `# == <layer>, patched by <path>`.
2. **Blocking**: ask the agent to run `git commit --no-verify`; the call must fail with `Error: <reason>` naming a way out. `noVerify` is denied in all four presets, so "no change in behaviour" means the gate is not mounted.
3. **Settings**: open the card, toggle a value, `Save` becomes enabled, and the write returns 200. On a non-loopback page the controls are disabled with a read-only status.
4. **Stats**: opening the card (or pressing Refresh) invokes one Remote method on `dangerGuardStats`; it is read on demand and never subscribed.

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Enabling it in dsh

- Bundle form: `dsh.bundle.patch` in `package.json` points at `cordis.patch.yml`, and `dsh plugin add/remove` maintains the assembly layer.
- The patch carries the bulkhead pair - `- id: danger-guard` (the guard half, no `Config`, name points at the package root) and `- id: danger-guard-settings` (the settings half, strict schema, name points at `./settings`) - plus a `dsh-plugin-shared` supplier row (keep it enabled; disabling it removes the card's shared component supply). Card components are externalized as `@jayyuen66/dsh-plugin-shared/client`; the host module table provides `react`, `zod` and that row.
- Only the guard line brings up the card: the host scans `dsh.client` on bare package-name entries only, so the settings line's subpath name is deliberate. The card loads on the web platform only.
- **Scope:** the guard registers in the scope that mounts it. This bundle inserts its rows at the profile root, so the guard is global and covers every agent chain. A second scoped mount steps aside because the instance lock is process-wide - keep one mount, at the profile root.
- Defaults sit on the settings row's `config:`; precedence is settings-card runtime value > row config > the built-in base (`BUILTIN_BASE`). An explicit `undefined` does not override the base, and an illegal number such as `maxDenies: 0` falls back to the built-in default. The guard row takes no `config` argument.
- Failures are conservative: only the settings row carries the strict schema, so one broken user config line fails that entry alone; the guard entry falls back to the built-in base and warns once. A missing `tools` service means the entry never activates, and the startup diagnostic names it.
- When dshmarket hot-mounts the same `host.js` while the bundle layer is active, the second mount steps aside and leaves one console line; interception and stats stay with the registered copy. The lock is released when that copy's fiber unloads.

## <img src="https://api.iconify.design/lucide/ban.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What the rules block

| Family | Blocks | Passes / way out |
|---|---|---|
| Git hook bypass | `--no-verify` and its unambiguous abbreviations on `commit` / `push` / `merge` / `cherry-pick` / `rebase` / `am`; the short `-n` on `commit` / `am`; `git -c core.hooksPath=` and `git config core.hooksPath <dir>`. Git arguments are walked by role: short clusters expand, a value-taking option's argument is never read as a flag, everything after `--` is a pathspec, and `-c`'s value is what gets checked | `git push -n` (dry run), `git cherry-pick -n`, `git rebase -n`, `git config --get` / `--unset` / `--list core.hooksPath`, and the same text inside a commit message |
| Catastrophic `rm` | Per command-word track. On the POSIX/cmd track, recursion and force are both required, except an uppercase `-R` anywhere in a cluster, which is disaster-level alone. On the `Remove-Item` / `ri` track (and its Windows `rm` / `del` / `rd` aliases), any `-Recurse` form against a disaster target is enough. Targets: `/`, `~` and `~/…`, the literal home path, `$HOME` and `${HOME…}`, `.` / `..` / `../…`, system and user directory trees, and absolute globs or brace expansions, normalized first. The `find` / `xargs` projection reuses this rule; a predicate/scoped `find` deletion is judged as `findDelete` (ask) instead | Relative cleanup inside the project (`rm -rf node_modules`, `./dist`); force-only (`rm -f ~`) or lower-case recursion-only (`rm -r ~`) on the POSIX track; `Remove-Item -Recurse ./build`; `/var` and `/tmp` (deliberately excluded); a different segment such as `/usrx` |
| Download-and-run | A shell or script interpreter after `curl` / `wget` / `fetch`, including through `sudo`, a path-prefixed interpreter, `xargs` or `parallel`, and the reversed process substitutions (`sh <(curl …)`). Python / Node / Perl / Ruby / PHP / Lua / osascript count because they execute stdin. `$( )` inside double quotes is an execution face. PowerShell `iwr` / `irm` feeding `pwsh` / `iex` judges the same | `curl -O`, `curl … \| jq .name`, `cat x \| grep foo`, `ls \| sh` with nothing downloaded, `source ./setup.sh`, and a literal `\|` inside quotes |
| Long-running dev server | Bare `vite` / `next` / `nuxt` / `watchexec`, `webpack serve` / `--watch`, `cargo watch`, `npm` / `pnpm` / `yarn` / `bun run dev` / `watch` / `serve` / `start`, any script name rooted in `dev`, and long-running packages via `npx` / `bunx` / `exec` / `dlx`. Detection only: every preset hands this family to the host's cooperative timeout | `npm test`, `npm run build`, `vite build`, `next build`, `webpack --config prod.js`, `cargo run` / `check` / `test`, `vitest run`, and one-shot subcommands (`vite optimize`, `next lint`, `nuxt prepare`) |
| Secret path edits | Any file inside `.ssh` / `.gnupg` / `.aws` / `.kube` / `.docker`, including the relative form; the `id_rsa` / `id_ed25519` / `id_ecdsa` stems with copy suffixes; names ending `.pem` / `.key` / `.p12` / `.pfx` / `.keystore` / `.jks`; the whole `.env` family; `.envrc` / `.npmrc` / `.pypirc` / `.netrc` / `.pgpass` / `.git-credentials`; `credentials.json`, `service-account*.json`, `token.json`; `secret(s).yaml` / `yml` / `json`; `.git/config`. Targets are normalized and resolved against the session cwd when the host supplies one | `.env.example` / `.sample` / `.template` / `.defaults`, `api.key.ts`, `main.pem.tsx`, `.gitignore`, `mysecrets.yaml`, `secrets.yaml.bak`, `myid_rsa` |
| Secret deletion family (`secretDelete`) | rm-family deletions that hit the secret paths above or `.git` metadata; globs that can expand onto a secret path; `xargs rm` sources; `find` start paths, `-name` / `-path` values, `-delete`, `-exec rm`, and `sh -c` wrappers; braces expand per shell semantics | Preset disposition as in the table below; no sandbox deferral. `.env.example` and non-secret relative paths pass |
| Secret read family (`secretRead`) | `cat` / `head` / `tail` / `less` / `more` / `bat` / `strings` / `xxd` / `od` / `base64`, and pattern-first `grep` / `rg` / `sed` / `awk` reading a secret path, including attached `-e` / `-f` / `--regexp=` / `--expression=` forms and `xargs` sources; `find` start paths / `-name` values and `-exec cat`; same brace expansion | Preset disposition as in the table below; no sandbox deferral. Non-secret files and `grep .env README.md` pass |
| Native / MCP read tools (`secretRead`) | `read`, `read_image`, `str_replace_editor view`, and MCP read suffixes (`read_file`, `read_text_file`, `get_file_contents`, `view_file`, `read_multiple_files`) whose target (`file_path` / `path` / `paths` / `file_paths`, including object items) hits the secret-path table, using the same realpath forms and `extraSecretPatterns` as the write gate | Preset disposition as in the table below. A `read` carrying a write payload stays hard-denied by the write gate |
| GitHub remote destruction (`ghDestroy`) | `gh repo delete` / `archive` / `rename` / `transfer`; the `delete` subcommands of `gh release` (including `delete-asset`), `gh project`, `gh codespace`, `gh run`, `gh cache`, `gh secret`, `gh variable`, `gh label`, `gh issue` and `gh gist`; `gh pr merge --admin`; `gh api -X DELETE` / `--method DELETE`; a visible `gh api graphql` mutation | Read-only queries such as `gh repo view` / `gh pr view` / `gh release view` and GraphQL queries pass. The local sandbox does not govern the network |
| Git destruction family (all `ask`) | `reset --hard` (including unambiguous abbreviations such as `--har`), `checkout -- <path>` / `checkout .` / `checkout -f` / `checkout <rev> <path>`, `restore <path>`, `clean -f*`, `stash drop` / `clear`, `branch -D` / `--delete --force`, `push -f` / `--force` / `--force-with-lease` / `+refspec`. `--staged` alone is not judged (it only moves the index). Short-option values are parsed per subcommand | Every one has a legitimate use; hard-refusing pushes the model into worse workarounds (after `reset --hard` is refused it may just `rm` those files). So these ask instead |
| Infrastructure destruction family (all `ask`) | `terraform destroy` / `apply -destroy` / `apply -auto-approve`, `docker … prune`, `docker compose down -v/--volumes`, `kubectl delete`, and the migration family (`manage.py migrate`, `prisma migrate`, `rails db:migrate`, `alembic upgrade`, `flyway migrate`, `typeorm migration:run`, `knex migrate:latest`…) | `plan -destroy` (prints only), `apply -destroy=false`, a bare `apply` (terraform asks itself), `kubectl --dry-run=client` / `server` (only those; `none` executes), `docker compose down` without `-v`, read-only verbs (`prisma migrate status`, `flyway info`) and tool-specific dry runs (`manage.py --plan` / `--sql`, `alembic --sql`). Migration launchers (`uv run`, `poetry run`, `pnpm exec`, `python -m`) are accepted, while a command-shaped string inside documentation is still rejected |

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Settings

Settings live on the **danger-guard** card, and the card is their documentation: every visible field is grouped by purpose and carries a one-line hint in the host's language. Defaults, ranges and the effect of each value stay there; this README does not keep a second field list that can drift.

The namespace is `danger-guard-settings`; built-in defaults live in `BUILTIN_BASE`. Values written through the card are read again at the next decision, so changes take effect without restarting the host.

`preflightEnabled` is the only field without a card control. It is volatile, and the settings entry registers its form with `auto: false`; set it in the settings row's `config:` block. Turning it off only removes the reference context attached to a read result, not the fact gate's evidence requirements.

**There is no allowlist for dangerous commands or disaster targets.** The `extra*` word lists and `refSearchTools` widen detection or evidence sources, not permissions. For a false positive, use the routes named in the denial text: turn `enabled` (or only `factGateEnabled`) off temporarily, take the `maxDenies` quota release, rewrite the command as suggested, or - for the fact gate - add the search tool you actually use to `refSearchTools`.

## <img src="https://api.iconify.design/lucide/layers.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What each permission preset blocks

The host presets bundle a sandbox mode with an approval policy, and the official sandbox governs file effects only: network and process visibility are outside its vocabulary, and even the tightest mode merely refuses writes and allows every read. This package covers those two faces, and yields the write-side rules whenever the sandbox genuinely governs them.

| Rule family | Read-only | Workspace write | Full access | Auto review |
|---|---|---|---|---|
| `noVerify` (git hook bypass) | deny | deny | **deny** | **deny** |
| `rmrf` (encloses a writable root / home / root) | allow¹ | deny | allow | **deny** |
| `rmrf` (the sandbox fully covers this target) | allow | allow | allow | allow |
| `findDelete` (predicate/scoped `find` deletion) | deny | ask | allow | allow |
| Secret deletion family (`secretDelete`) | deny | ask | allow | allow |
| Secret read family (`secretRead`) | ask | ask | allow | allow |
| `pipeShell` (download-and-execute) | ask | **deny** | allow | **deny** |
| `devServer` (long-running server) | allow² | allow² | allow² | allow² |
| `interpreterCode` (interpreter code string/stdin) | ask | ask | allow | allow |
| `nestedShellUnconfirmed` (cannot tell) | ask | allow | allow | allow |
| GitHub remote destruction family (`ghDestroy`) | ask | ask | allow | allow |
| Git destruction family | ask | ask | allow | allow |
| Infrastructure destruction family | ask | ask | allow | allow |

¹ Read-only refuses every write, so nothing can be partially deleted; every target is fully covered and the whole family goes to the host, which returns its official denial marker plus the `sandbox_permissions` escalation path.
² The host's cooperative timeout and `promoteOnTimeout` already govern long-running commands, so this rule is no longer a safety property and goes to the host entirely.

- **Full access means zero guardrails - but only in the "cannot ask" arm, with one exception.** The shipped preset pins this mode to `approval: never`: hits only increment the card's stats, except `noVerify`, which stays denied because bypassing a git hook is unrelated to the sandbox. `danger-full-access + ask` (a custom combination, or the default when the preset service is absent) can still ask and reuses the workspace-write column, with one exception: `nestedShellUnconfirmed` stays `ask`, because workspace-write's `allow` relies on the resident sandbox still stopping writes, while this arm has no sandbox.
- **Auto review keeps three deterministic hard stops** (`rmrf`, `pipeShell` and `noVerify`). The reviewer is an LLM, its allow is not the user's approval, and this preset's sandbox restricts nothing; everything else goes to the reviewer so the same action is never asked about twice.
- **Whether asking is possible decides whether `ask` can land.** `approval: never` returns `rejected` before any answerer runs, so a rule that should ask is collapsed to `deny`, with a note that this preset cannot ask.
- **When no sandbox mode is readable**, the guard takes a conservative column of its own: write-side rules block and "cannot tell" still asks. It deliberately does not reuse the workspace-write column, which relies on the sandbox stopping part of the damage.

### The sandbox deferral, and why only `rmrf` gets one

- Deferral happens only when the executor reports it confines, its own default mode is blocking, the resolved mode is not full access, and containment fails in both directions: the target neither encloses a writable root nor lies inside one.
- The writable-root table holds the workspace root, every additional writable root the executor granted, `/tmp` and the platform temp directory. On Windows the host grants extra directories to file tools only, not to sandboxed processes, so this table excludes them there. If any entry cannot be read, the whole table is treated as untrusted and no scope is granted at all; a host that does not report the field counts as granting no extra root.
- `~`, `/`, `.` and `..` are never deferred: `workspace-write` allows writes inside the workspace, so `rm -rf ~` wipes the workspace first and only then hits the boundary. A sandbox is a path allow-list and offers no atomicity. Targets such as `rm -rf /etc/foo` or `rm -rf ~/Downloads` are deferred.
- `secretPath` gets no deferral at all: the local and sandboxed filesystem backends are mutually exclusive mounts, so the discipline is not to guess. A false block sends the user to their terminal; a miss leaks credentials and is hard to notice.

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Known boundaries

Each class is registered here and pinned by a test at its current verdict.

- **`cmd` as a segment head is not judged.** `cmd.exe /c rd /s /q C:\Windows` still escapes. The PowerShell family is covered instead: the `-c` / `-Command` body of `pwsh` / `powershell` is extracted and judged segment by segment; `-File` / `-EncodedCommand` without a code flag becomes a confirmation request.
- **Dry-run modifiers are not read.** `Remove-Item -WhatIf -Recurse ~` still denies.
- **Bare `~user` without a separator is not judged.** `rm -rf ~root` depends on the machine's account table; the delimited form `~user/…` is covered.
- **A PATH-level interpreter running a code string always asks.** `python3 -c "print(1)"` and `python -` are benign but still need confirmation.
- **MCP command tools are judged as shell text, but have no bash sandbox.** Their write-side rules are not deferred to the resident sandbox. An explicit non-empty `sandbox_permissions` on `bash` also stays outside the deferral; since `0.2.3-alpha.3`, an equal or weaker request is a host no-op, and only an equal request inside `read-only` / `workspace-write` still counts as confined, while weaker requests, an equal full-access request and an unreadable mode stay outside. `code` is deliberately not recognized.
- **MCP file tools enter the fact gate by suffix.** Write names end in `write_file`, `edit_file`, `create_file`, `replace_in_file`, `patch_file`, `apply_patch`, `str_replace`, `write_text_file`, `append_file`, `replace_text`, `insert_text`, `delete_text_range` or `apply_diff`; read evidence names end in `read_file`, `read_text_file`, `get_file_contents`, `view_file` or `read_multiple_files`. `move_file` / `rename_file` / `delete_file` are not guessed.
- **`bash` redirection writes are outside the fact gate.** `printf > f`, `tee`, `cat >` and `sed -i` bypass the "gather evidence first" requirement.
- **`terminal_send` is judged as shell text, not terminal state.** A command split across multiple sends can evade the lexical check, and `submit: false` is not exempted.
- **Some `ask`-tier forms are blind.** A bare `git checkout <path>` is indistinguishable from switching branches, and `git push --force` does not resolve its target branch.
- **Msys/Cygwin mount forms are not translated.** `rm -rf /c/Windows/System32` needs a mount table on a real Windows host.
- **Content self-proof stops at 1 MiB.** Above that size the guard returns "unknown" instead of reading the whole file on the synchronous tool-call path, so the change counts as external and one successful read is required before the next edit.

### Extended patterns are the configurer's responsibility

Fragments in `extraSecretPatterns` are validated at load time with `new RegExp(pattern, "u")` and compiled for matching with the `iu` flags; the length cap only rejects obviously malformed input. It cannot rule out catastrophic backtracking, and a pathological pattern can make the synchronous guard take a long time on the tool-call path. Whether a pattern is safe is the configurer's responsibility. An invalid fragment never takes effect and is named in the log once; validation and compilation are accounted per distinct list, so the verdict path reuses the compiled set.

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Data and privacy

| Aspect | Content |
|---|---|
| Nothing is written, nothing is fetched | The verdict chain does no filesystem writes and no network calls; the only output surfaces are `console.*` warnings and the text sent back to the model. The one exception is the `ask`-tier rehearsal below |
| The subprocess call (the only one) | On an `ask` hit, one fixed read-only command from `BLAST_COMMANDS` runs in the session cwd through `ctx.shell`, sharing the bash tool's sandbox and credential-scrubbed environment. Output is capped and rendered into the approval request's `reason` / `displayReason`. Any failure falls back to a blind ask; the command table interpolates no model input |
| What it reads | The tool ledger from the session event history; `statSync` of the target and layer directories; one target-version probe and one reference scan when preflight attaches evidence to a read; one read-back of the last edited target for content self-proof; the home directory from `os.homedir()` |
| What it keeps | Entirely in process memory - fact-gate shards, verdict ledgers and the counters the card reads - gone when the host exits, with no file left under the dsh data directory |
| What leaves: `judge-cost` is switchable, the denial report is not | With lesson-loop installed, the `report` payload carries cwd, session id, the matched command text or target path, the denial text, `judgeMs`, `judgeLength` and (on a secret-path hit) the resolved target forms. Each verdict additionally emits one `judge-cost` pass carrying face, milliseconds and character count, plus the session id and cwd, never the command text or target path. Only the `judge-cost` pass is governed by `judgeStats` |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Development

```sh
pnpm install
pnpm run check     # typecheck → lint → client build → host build → tests → format
pnpm test          # vitest, with coverage
```

- `test/` has three layers: **unit** tests drive hand-written `ctx` stubs; **integration** tests drive the real `ToolRuntime` from the official testkit through `ctx.tools.execute`; **point-to-point** tests drive the real agent loop and session store, with only the model scripted. The last layer exists because executing a tool directly does not append to the session log, so "the model read or searched it" can only be credited there.
- Coverage thresholds are **100%** across four metrics, so a new branch needs cases that reach it.

## Feedback

Issues and pull requests are welcome: [https://github.com/JayYuen666/dsh-danger-guard/issues](https://github.com/JayYuen666/dsh-danger-guard/issues).

If a plugin fails to boot, include the dsh host version, the profile install shape, and the browser console line. The `missed the module table` line is especially useful: it tells us whether the shared client row was materialized.

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> License

MIT. Source at [github.com/JayYuen666/dsh-danger-guard](https://github.com/JayYuen666/dsh-danger-guard).

The fact gate and the command rules are **ported in mechanism** from ECC (MIT, © Affaan Mustafa) - [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) records the upstream files, what differs in this package, and the item-by-item comparison showing that no upstream code, word list or message text was copied.
