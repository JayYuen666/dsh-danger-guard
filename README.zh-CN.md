<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/JayYuen666/dsh-danger-guard@main/icon.svg" width="96" height="96" alt="dsh-danger-guard logo" />
</p>

<h1 align="center">dsh-danger-guard</h1>

<p align="center"><em>危险命令与凭据路径编辑，在下发之前就被物理拒绝。</em></p>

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
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-658EFF?style=flat-square" alt="English" /></a>
</p>

**一个 [dsh](https://github.com/deepseek-ai/deepseek-harness) 的前置守卫：危险 shell 命令与凭据路径编辑在下发之前就被物理拒绝，而模型拿到的是理由加一条真能走通的出路。**

> [!IMPORTANT]
> 本包已并入 [`@jayyuen66/dsh-sentinel`](https://www.npmjs.com/package/@jayyuen66/dsh-sentinel)，成为它的守卫段。新装请直接装 sentinel；本包仍然装得上，但不再接收功能改动。
>
> 换过去的顺序：装 sentinel → 从 profile 里移除本包 → 重启 dsh。

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 它做什么

- **它在下发前拦截，不是建议。** 判定挂在 `ctx.tools.guard` 的同步谓词上：返回字符串即拒绝该次调用，宿主把理由变成这次调用的错误结果。模型读到的是为什么被拒、改成什么写法。
- **三条防线。** 危险 shell 命令（含按命令文本判定的 `terminal_send`）；编辑 / 写 / `apply_patch` 上的凭据与密钥路径（`secretPathDeny`：单目标编辑器按参数键形识别，`apply_patch` 走官方补丁解析器；目标超出可判定上限时按 `opaqueTarget` 拒绝）；首次编辑事实门（`lib/fact-gate.ts`：没成功读过目标、或缺少当前风险档要求的证据，编辑会被拒，并附一份点名缺项的行动清单；`apply_patch` 按每个操作目标逐枚过门）。
- **预检提前交出引用面。** 在 `tools/post-execute` 上，只读检视（`read` / `view` / `str_replace_editor view`）的引用上下文随这次读取的结果一起交给模型，于是模型在下一次编辑之前就看得见谁引用了目标。盲改拿到事实门的行动清单，模型必须自己读目标。
- **它不提供额外接口面。** 不注册模型工具、不加 CLI 子命令、没有自己的 HTTP 服务（只有经宿主 `/api` 网关提供的 `dangerGuardStats` 命名空间）、不写盘、不联网。宿主服务存在时就用，没有时照样拦截并走回退路径。
- **每个拒绝都自带出路。** 判定结果带一枚结构化的 `Fix`，点名越界的旗标或目标，模型读到的是「改这几个词就能过」。`ask` 命中时跑一趟只读爆炸半径预演，不插值任何模型输入；同一会话里重复的同一命中会去重。

### 判定是怎么做出来的

- 只判 `bash` 与 `pwsh` 的命令串、`terminal_send` 的 `text`，以及注册为 `mcp__<server>__<tool>` 且参数带 `command` / `cmd` 的 MCP 工具；非字符串输入放行。
- 同一台 POSIX 状态机负责断段、切词、结构视图与引号闭合检查。包装词（`lib/prefix-tables.ts`）、bin 路径前缀、引号与反斜杠续行都不是逃逸口：`git commit "--no-verify"` 确实跳过钩子，`"rm" -rf ~` 与不加引号同判。
- **认不准就放行**，唯一例外是看不见的执行面：取不出可靠文本的嵌套 `-c` / `eval` 体、超过下钻上限、或超出可判定长度的命令，判 `nestedShellUnconfirmed`；解释器在执行代码串或从 stdin 读代码（`python -c`、`python -`、`node -e`…），判 `interpreterCode`。两者都要显式确认，或改写成单层、引号闭合的形态。`interpreterCode` 在工作区档也不让给沙箱：代码串能发起网络或进程副作用，而沙箱只保护写入。
- **严重度择优**：同一串里既有 `ask` 段又有 `deny` 段时，整串按 `deny` 处理；扫描持续到拿到 `deny` 为止。

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 安装

```sh
dsh plugin --profile web add @jayyuen66/dsh-danger-guard
```

卸载：`dsh plugin --profile web remove @jayyuen66/dsh-danger-guard`。

- **要求 Node.js `>=24.22.3`，宿主 `dsh` 满足 `^0.3.0-rc.3`。** 范围由 `engines.dsh` 单独决定；窗口内的预发布也算（`0.3.0` 满足；`0.4.0-rc.1` 不满足）。被拒的宿主需要 `dsh plugin --profile <p> allow-version <pkg>@<ver> --dsh-version <exact> --accept-risk`。支持窗口是滚动的：本包在发布时把窗口内的每个已发布宿主版本逐版取证，窗口滚动后重新取证，不把这一句里的版本号当长期承诺。
- **包形态：** 按值导入的宿主包经 peer 保持外部化；产物刻意压缩；不随包发 TypeScript 声明，因为宿主按包名载入 `host.js`、`settings.js` 与 `client.js`；`locale/` 与 `docs/` 随包发出，供插件页使用。

### shared 的版本下限

本包声明 `^0.3.6`。如果 profile 用 pnpm `overrides` 把它钉得更低，卡片会装到一份缺少运行期所导入名字的产物：宿主报 `N entries did not activate` 与 `does not provide an export named ...`。本版起的客户端样式表（`meta.stylesheets`）与保存回路的 `useInvalidFields.clear({ guard })` 需要 `0.3.4` 或更晚，`scripts/gates.mjs` 用的 `./tool/gates` 也不在 `0.3.3` 里；`^0.3.1` / `^0.3.2` 的范围只为兼容旧插件。把钉版保持在本包声明的范围或之上；profile 的 `overrides` 仍然压得过它。

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 确认它真的在工作

1. **已装载：** 插件页出现 danger-guard 卡片，且 `dsh --profile web --dump-config` 出现本包的层。`--dump-config` 会重写该 profile 的根装配文件，所以分开读 stdout 与 stderr；未匹配的 patch 目标只出现在 stderr。
2. **有拦截：** 让 agent 跑 `git commit --no-verify`，这次调用必须失败并给出 `Error: <理由>` 与一条出路。`noVerify` 四档全拒，所以「行为毫无变化」意味着闸门没装。
3. **设置：** 打开卡片改一个值，`保存` 由 disabled 转 enabled，写入回 200。非本机 loopback 页面上控件禁用并显示只读状态。
4. **读数：** 打开卡片（或手动「刷新」）会走一次 `dangerGuardStats` 命名空间的 Remote 调用；按需拉取，不订阅。

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 在 dsh 里启用

- **组合包形态：** `package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，由 `dsh plugin add/remove` 维护装配层。
- **两行加一条供应：** `- id: danger-guard` 是拦截半（没有 `Config`）；`- id: danger-guard-settings` 是设置半（严格 schema，子路径 `./settings`）；另加一条 `dsh-plugin-shared` 供应行，必须保持开启。卡片只由裸包名的拦截行带出，且只在 web 平台装载。
- **作用域：** bundle 的行插在 profile 根，所以 guard 是 global、覆盖所有 agent 链。单实例锁是进程级的，第二个 scoped 挂载会让路——保持一份，挂在 profile 根。
- **默认值与失败方向：** 部署默认值写在设置行的 `config:` 上，卡片运行时值优先。设置行被改坏只让设置条目失败，拦截半回落内置默认。缺 `tools` 服务意味着条目从未激活，启动诊断会点名它。

## <img src="https://api.iconify.design/lucide/ban.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 规则拦什么

每行一个规则族。`allow` 表示交给宿主与它的沙箱，`ask` 表示发审批请求，`deny` 表示本包拒绝。`RO` 仅可查看，`WS` 工作区内修改，`FA` 完全权限（`approval: never`），`AR` 自动审查。

| 规则族 | 拦什么 / 放行 | RO | WS | FA | AR |
|---|---|---|---|---|---|
| git 钩子绕过（`noVerify`） | `commit` / `push` / `merge` / `cherry-pick` / `rebase` / `am` 上的 `--no-verify` 及其无歧义缩写；`commit -n`；`git -c core.hooksPath=` 与 `git config core.hooksPath <dir>`。dry-run（`git push -n`、`git cherry-pick -n`）与 config 只读查询放行。 | deny | deny | **deny** | **deny** |
| 灾难性 `rm`（`rmrf`） | 递归与强制同时命中 `/`、`~` 与 `~/...`、家目录字面路径、`.` / `..`、系统与用户目录树、绝对 glob；`Remove-Item -Recurse` 命中上述目标。项目内相对清理（`rm -rf node_modules`）、只有 `-f` 或只有小写 `-r` 的命令、`/var` 与 `/tmp` 放行。 | allow¹ | deny² | allow | **deny** |
| 带范围的 `find` 删除（`findDelete`） | 带谓词或路径范围的 `find` / `xargs` 删除；裸 `rm` 家族删除仍归 `rmrf` 或 `secretDelete`。 | deny | ask | allow | allow |
| 下载即执行（`pipeShell`） | `curl` / `wget` / `fetch` 之后接 shell 或脚本解释器，包括经 `sudo`、`xargs`、`parallel` 或过程替换；Python / Node / Perl / Ruby / PHP / Lua / osascript 都算，因为它们把 stdin 当代码执行。`curl -O`、`curl ... \| jq`、没有下载来源的管道放行。 | ask | **deny** | allow | **deny** |
| 长驻 dev server（`devServer`） | 单独出现的 `vite` / `next` / `nuxt` / `watchexec`、`webpack serve` / `--watch`、`cargo watch`、`npm` / `pnpm` / `yarn` / `bun run dev` / `watch` / `serve` / `start`，以及经 `npx` / `bunx` / `exec` / `dlx` 起的长驻包。只做检测：四个预设都把这一族交给宿主的协作式超时。 | allow | allow | allow | allow |
| 密钥路径编辑（`secretPathDeny`）³ | 编辑 / 写 / `apply_patch` 命中 `.ssh`、`.gnupg`、`.aws`、`.kube`、`.docker`、`.env` 家族、`*.pem` / `*.key` / `*.p12` / `*.pfx` / `*.keystore` / `*.jks`、凭据 JSON 与 `.git/config`；目标超出可判定长度时按 `opaqueTarget` 拒绝。`.env.example` 与非密钥路径放行。 | deny | deny | **deny** | **deny** |
| 密钥删除（`secretDelete`） | rm 家族删除命中密钥路径或 `.git` 元数据，包括 glob、`find` 起始路径 / `-name` / `-delete` / `-exec rm`，以及 `xargs rm` 的 source。非密钥相对路径放行。 | deny | ask | allow | allow |
| 密钥读取（`secretRead`） | `cat` / `head` / `tail` / `less` / `grep` / `rg` / `sed` / `awk` 等读取密钥路径；原生 / MCP 读工具（`read`、`read_image`、`str_replace_editor view`、`read_file`…）目标命中同一张表。非密钥文件放行。 | ask | ask | allow | allow |
| 解释器代码串（`interpreterCode`） | `python -c`、`python -`、`node -e`、`perl -e`、`php -r`、`ruby -e`、`lua -e`、`osascript`，以及经路径前缀的同一形态。 | ask | ask | allow | allow |
| 取不出文本的嵌套 shell（`nestedShellUnconfirmed`） | 取不出可靠文本的嵌套 `-c` / `eval` 体、超过下钻上限、或超出可判定长度的命令。 | ask | allow | allow | allow |
| GitHub 远端破坏（`ghDestroy`） | `gh repo delete` / `archive` / `rename` / `transfer`；release、project、codespace、run、cache、secret、variable、label、issue、gist 的破坏性子命令；`gh pr merge --admin`；`gh api -X DELETE`；可见的 GraphQL mutation。只读查询放行。 | ask | ask | allow | allow |
| git 与基础设施破坏（`gitResetHard`…`dbMigrate`） | `reset --hard`、`checkout` / `restore` 丢弃、`clean -f`、`stash drop`、`branch -D`、force push；`terraform destroy` / `apply -auto-approve`、`docker prune`、`docker compose down -v`、`kubectl delete` 与迁移启动器。每条都有正当用法，所以是问不是拒。 | ask | ask | allow | allow |

¹ 只读档拒一切写，所以每个目标都被沙箱完全覆盖；本包让路，宿主给出官方拒绝标记与 `sandbox_permissions` 升级路径。
² 工作区档里，沙箱完全覆盖的目标让给宿主（allow）；包住可写根的目标必须拒——沙箱是路径白名单、不提供原子性，`rm -rf ~` 会先删光工作区再在边界外被拒。
³ 密钥路径写闸（`secretPathDeny`）与首次编辑事实门不在预设矩阵里：它们不随预设分叉，在四档（含完全权限）都照常生效。

**完全权限**指 `approval: never`：上表这些 bash 判定族命中时只进卡片统计，例外是 `noVerify`，它仍然拒绝。自定义的 `danger-full-access + ask` 沿用工作区档那一列，唯一例外是 `nestedShellUnconfirmed` 仍为 `ask`，因为这一支没有沙箱。**自动审查**留三条确定性硬拦（`noVerify`、`rmrf`、`pipeShell`），其余交给 reviewer，避免同一动作问两次。`approval: never` 让「问」不可能时，`ask` 折成 `deny` 并附说明。读不到沙箱模式时走保守列：写类判据照拦，「认不准」照问。

**与沙箱的让路。** `rmrf` 是唯一有让路的 bash 族。让路只在四件事同时成立时发生：执行器自报在拦、解析出的模式不是完全权限、且目标既不能包住可写根也不落在可写根之内（可写根 = 工作区根 + 执行器授予的额外根 + `/tmp` + 平台临时目录；任何一项读不出来就完全不让路）。`~`、`/`、`.`、`..` 一律不让路。`secretPath` 完全不让路：误拦只是让用户去终端改，漏拦是凭据外泄且难以发现。

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 设置项

设置项在 **danger-guard** 卡片上，卡片就是它们的文档：每个可见字段按用途分组、随宿主语言给出一行提示，并显示默认值与范围。本文不再维护一份会漂移的字段表。

`preflightEnabled` 是唯一没有卡片控件的字段，只能在设置行的 `config:` 中修改；关闭它只移除读取结果附带的引用上下文，不减少事实门要求的证据。通过卡片写入的值在下一次判定时重新读取，不需要重启宿主。

**本包对危险命令与灾难目标没有白名单。** `extra*` 词表与 `refSearchTools` 放宽的是检测或证据来源，不是权限。误拦时按拒绝文案给出的出路处理：临时关闭 `enabled`（或只关 `factGateEnabled`）、使用 `maxDenies` 配额放行、按提示改写命令；事实门误拦时，把实际在用的检索工具名加进 `refSearchTools`。

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 已知边界

按类登记，每类各钉一条现状用例。

- **`cmd` 当段头判不到。** `cmd.exe /c rd /s /q C:\Windows` 仍会逃逸。PowerShell 家族已覆盖：`pwsh` / `powershell` 的 `-c` / `-Command` 体按 join 语义取出、逐段判；点了 `-File` / `-EncodedCommand` 而没有取体旗标时升格为需确认。
- **干跑修饰不进判据。** `Remove-Item -WhatIf -Recurse ~` 照拦。
- **词尾没有分隔符的 `~user` 不收。** `rm -rf ~root` 取决于本机账号表；带分隔符的 `~user/...` 已收。
- **MCP 命令工具按 shell 文本判，但背后没有 bash 沙箱。** 写侧规则不会让位给常驻沙箱；`bash` 显式带 `sandbox_permissions` 时，只有与当前 `read-only` / `workspace-write` 档完全等值的请求仍算被沙箱罩着。`code` 刻意不认。
- **MCP 文件工具按名字末段进事实门。** 写类末段是 `write_file`、`edit_file`、`apply_patch`、`replace_text` 一类，读证据末段是 `read_file`、`get_file_contents`、`view_file` 一类；完整名单在 `lib/tool-names.ts`。`move_file` / `rename_file` / `delete_file` 不猜。
- **`bash` 重定向写入与拆分的 `terminal_send` 会绕过各自的闸。** `printf > f`、`tee`、`cat >`、`sed -i` 绕过「先取证」；`terminal_send` 拆成多次发送可以绕过词法判定，`submit: false` 不豁免。
- **少数 `ask` 档形态是盲问。** 只给一个参数的 `git checkout <path>` 与切分支在词法上不可分，`git push --force` 不解析目标分支。
- **MSYS/Cygwin 挂载形态不折算，内容自证上限为 1 MiB。** 真实 Windows 宿主上 `rm -rf /c/Windows/System32` 需要一张挂载表；超过 1 MiB 就把结论记为「不知」，不在同步的工具调用主路径上整份读入，于是这次改动按外部改动处理：下一次编辑之前需要一次成功的 read。

### 扩展模式由配置者自负

`extraSecretPatterns` 的片段在加载期逐条用 `new RegExp(pattern, "u")` 校验，匹配时用 `iu` 标志编译；长度上限只拦明显写错的输入，拦不住灾难回溯。模式是否安全由配置者负责。非法片段不生效，并在日志里点名一次。

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 数据与隐私

| 规则 | 内容 |
|---|---|
| 不写盘、不联网 | 判定链没有任何文件系统写入与网络请求；输出内容只有 `console.*` 告警与回给模型的文案。唯一的例外是下面那趟 `ask` 档预演。 |
| 子进程调用（只有这一处） | `ask` 档命中时，按写死的 `BLAST_COMMANDS` 跑一条只读命令，在会话 cwd 里经宿主的 `ctx.shell`，与 bash 工具共用沙箱与凭据擦洗环境。输出收紧后接进审批请求的 `reason` / `displayReason`；任何失败一律退回盲问，命令表不插值任何模型输入。 |
| 读什么 | 会话事件历史里的工具台账；目标与层目录的 `statSync`；预检在读取后附引用面时对目标版本的一次探测与一次引用扫描；内容自证对最近一次成功编辑目标的一次回读；家目录取 `os.homedir()`。 |
| 记什么 | 全部在进程内存里——事实门分片、判定记录、以及卡片读的计数——宿主退出即消失，dsh 数据目录下不留本包的文件。 |
| 出域内容 | 装了 lesson-loop 时，`report` 载荷含 cwd、session id、命中命令原文或目标路径、拒绝文案、`judgeMs`、`judgeLength`，以及（密钥检查命中时的）目标解析形清单。此外每次判定有一条 `judge-cost` pass，只含面名、毫秒、字符数三枚数值，另带会话 id 与 cwd，不含命令原文与目标路径。只有 `judge-cost` 受 `judgeStats` 管；拒绝上报没有独立开关。 |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 开发

```sh
pnpm install
pnpm run check     # check:pre（门禁，只要源码）→ client 构建 → host 构建 → 测试 → check:post（覆盖率、装配）
pnpm run check:ci  # 同一条链去掉末尾 check:post —— CI 跑的就是这条
pnpm test          # vitest，带覆盖率
```

- `test/` 分三层：单元层用手写 `ctx` 桩；集成层用官方 testkit 的真 `ToolRuntime`，经 `ctx.tools.execute` 派发；点对点层用真 agent loop 与会话存储，只有模型是脚本。最后一层存在的原因是直接执行工具不写会话日志，所以「模型自己读过/搜过」只能在那一层成立。
- 覆盖率由 `coverage` 门按 `coverage/coverage-summary.json` 的原始计数要求四项都 100%，所以新增分支必须有能走到它的用例。构建产物不入库，`prepack` 会重建。

## 反馈

欢迎提 issue 和 PR：[https://github.com/JayYuen666/dsh-danger-guard/issues](https://github.com/JayYuen666/dsh-danger-guard/issues)。

插件启动失败时，请附上 dsh 宿主版本、profile 安装形态和浏览器控制台原文。`missed the module table` 这一行尤其有用：它能说明 shared 客户端供应行有没有被物化。

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 许可

MIT。源码在 [github.com/JayYuen666/dsh-danger-guard](https://github.com/JayYuen666/dsh-danger-guard)。

事实门与命令规则是机制层面移植自 ECC（MIT，© Affaan Mustafa）——[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) 记录了上游文件、本包做了哪些改动，以及逐项比对的结果（未搬运上游的代码、词表或文案）。
