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
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-658EFF?style=flat-square" alt="English" /></a>
</p>

**一个 [dsh](https://github.com/deepseek-ai/deepseek-harness) 的前置守卫：危险 shell 命令与凭据路径编辑在下发之前就被物理拒绝，而模型拿到的是理由加一条真能走通的出路。**

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 它做什么

- **它在下发前拦截，不是建议。** 判定挂在 `ctx.tools.guard` 的同步谓词上：返回字符串即拒绝该次调用，宿主把理由变成这次调用的错误结果。模型读到的是为什么被拒、改成什么写法。
- **三条防线：**
  - **危险 shell 命令**（`lib/danger-rules.ts` 的 `bashVerdictOf`），包含持久终端 bundle 的 `terminal_send`——它在同一面按命令判定。具体族见下方「规则拦什么」。
  - **编辑 / 写 / `apply_patch` 工具上的凭据与密钥路径**（`secretPathDeny`）：单目标编辑器按参数键形识别，`apply_patch` 走官方补丁解析器，不看工具名。目标超出可判定上限时按 `opaqueTarget` 拒绝——判不了不等于安全。原生读取与 MCP 读取不被这条写闸硬拒，它们的密钥目标走 `secretRead` 这一行。
  - **首次编辑事实门**（`lib/fact-gate.ts`）：没成功读过目标、或缺少当前风险档要求的证据，编辑会被拒，并附上一份点名缺项的行动清单。`apply_patch` 按每个操作目标逐枚过门；空补丁、官方解析器不接受的补丁、或目标数超过 128 时整条拒绝，且不受 `factGateEnabled` 影响。
- **预检提前交出引用面。** `tools/post-execute` 上，只读检视（`read` / `view` / `str_replace_editor view`）的引用上下文随这次读取的结果一起交给模型，于是模型在下一次编辑之前就看得见谁引用了目标。写类调用不由预检代读：盲改拿到事实门的行动清单，模型必须自己读目标。零命中的引用结论只有在扫描未被截断、且走过的每个文件都真的读过时才算数。
- **它不提供额外接口面。** 不注册模型工具、不加 CLI 子命令、没有自己的 HTTP 端点（只有给卡片供数的 `dangerGuardStats` 命名空间）、不写磁盘、不联网。可选注入（`lessonLoop`、`sessionProjections`、`fs`、`workingDirectory`）存在时就用，没有时照样拦截并走回退路径。
- **每个拒绝都自带出路。** 判定结果带一枚结构化的 `Fix`，点名越界的旗标或目标，模型读到的是「改这几个词就能过」。
- **`ask` 命中时跑一趟只读爆炸半径预演**：命令表写死，不插值任何模型输入；输出接进审批请求的 `reason` 与 `displayReason`。空输出不能证明原操作不会改动任何东西。探针失败时退回盲问。
- **同一会话、同一规则键、同一命令原文不重复上报**（`AskDeduper`）：不再进教训总线，也不重算预演，但判定与弹卡保持原样。

### 判定是怎么做出来的

- 只判 `bash` 与 `pwsh` 的命令串、`terminal_send` 的 `text`，以及注册为 `mcp__<server>__<tool>` 且参数带 `command` / `cmd` 的 MCP 工具；非字符串输入放行。
- 按 `;`、`&&`、`||`、`|`、换行、`&`、`(`、`)`、反引号分段，引号内不切段。断段、切词、结构视图与引号闭合检查共用同一台 POSIX 状态机。
- 包装词（`sudo`、`su`、`ssh`、`env`、`time`、`nice`、`stdbuf`、`timeout`、`taskset`、`watch`、`setsid`、`doas`、`pkexec`、`nohup`、`exec`、`command`、`xargs`、`parallel`，全套在 `lib/prefix-tables.ts`；前导 `VAR=x` 同算）、bin 路径前缀、引号与反斜杠续行都不是逃逸口。引号包裹的旗标或命令头是生效写法：`git commit "--no-verify"` 确实跳过钩子，`"rm" -rf ~` 与不加引号同判。
- **认不准就放行**，唯一例外是看不见的执行面：取不出可靠文本的嵌套 `-c` / `eval` 体、超过下钻上限、或超出可判定长度的命令，判 `nestedShellUnconfirmed`；解释器在执行代码串或从 stdin 读代码（`python3.14 -c`、`python -`、`node -e`、`perl -e`、`php -r`…），判 `interpreterCode`。两者都要用户显式确认，或改写成单层、引号闭合的形态。`interpreterCode` 在工作区档也不让给沙箱：代码串能发起网络或进程副作用，而沙箱只保护写入。
- **严重度择优**：同一串里既有 `ask` 段又有 `deny` 段时，整串按 `deny` 处理；扫描持续到拿到 `deny` 为止。

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 安装

```sh
dsh plugin --profile web add @jayyuen66/dsh-danger-guard
```

卸载：`dsh plugin --profile web remove @jayyuen66/dsh-danger-guard`。包在公共 npm 上，安装不需要凭据，也不需要配作用域源。

- **要求 Node.js `^24.22.3 || >=26.13.1`，宿主 `dsh` 满足 `^0.2.3-alpha.3`。** 宿主范围由 `engines.dsh` 单独决定；窗口内的预发布版本也算（`0.2.4-rc.1` 满足；`0.2.2` 及更早，以及 `0.3.0` 连同它的预发布，不满足）。被拒的宿主需要 `dsh plugin --profile <p> allow-version <pkg>@<ver> --dsh-version <exact> --accept-risk`。支持窗口是滚动的：本包在发布时把窗口内的每个已发布宿主版本逐版取证，窗口滚动后重新取证，不把这一句里的版本号当长期承诺。
- **`dependencies` 里不放任何 `@deepseek-ai/*`**（约定由 `test/publish-manifest.test.ts` 钉住）：宿主代码只经宿主自己的副本消费，消费方 profile 不会物化出第二份。
- **包形态：** 按值导入的宿主包经 peer 保持外部化；产物刻意压缩；不随包发 TypeScript 声明，因为宿主按包名载入 `host.js`、`settings.js` 与 `client.js`；`locale/` 与 `docs/` 随包发出，供插件页使用。
- 构建产物不入库，`prepack` 会重建。

### shared 的版本下限

如果你的 profile 用 pnpm `overrides` 把 `@jayyuen66/dsh-plugin-shared` 钉在某个版本，那个值必须不低于本包声明的那一版。钉得更低会装到一份缺少运行期所导入名字的产物，宿主起来时报 `N entries did not activate` 与 `does not provide an export named ...`——包装得上、永远不生效，而各仓单仓 CI 看不见这一类。`0.2.3-alpha.3` 起，`mergeBundlePlugins` 把 bundle 的 `dsh-plugin-shared` 供应行绑到 **profile 层序中第一个插入该行且声明该依赖的 bundle**；它不保证是本包自己的那份副本，安装顺序与层序会改变供应方。profile 的 `overrides` 仍然压得过它，上面的下限结论不变。

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 确认它真的在工作

1. **已装载**：插件页出现「danger-guard 危险拦截」卡片，且 `dsh --profile web --dump-config` 出现本包的层。`--dump-config` 会重写该 profile 的根装配文件，所以分别读取 stdout 与 stderr；未匹配的 patch 目标只出现在 stderr。层行可能是 `# == <层>`，也可能是 `# == <层>, patched by <路径>`。
2. **有拦截**：让 agent 跑 `git commit --no-verify`，这次调用必须失败并给出 `Error: <理由>` 与一条出路。`noVerify` 四档全拒，所以「行为毫无变化」意味着闸门没装。
3. **设置**：打开卡片改一个值，`保存` 由 disabled 转 enabled，写入回 200。非本机 loopback 页面上控件禁用并显示只读状态。
4. **读数**：打开卡片（或手动「刷新」）会走一次 `dangerGuardStats` 命名空间的 Remote 调用；按需拉取，不订阅。

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 在 dsh 里启用

- 组合包形态：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，由 `dsh plugin add/remove` 维护装配层。
- 补丁带隔舱那两行——`- id: danger-guard`（拦截半，没有 `Config`，name 指向包本体）与 `- id: danger-guard-settings`（设置半，严格 schema，name 指向 `./settings`）——另加一条 `dsh-plugin-shared` 供应行（必须保持开启；停用后卡片失去 shared 组件供应）。设置卡组件以 `@jayyuen66/dsh-plugin-shared/client` 外置；宿主模块表提供 `react`、`zod` 与这条供应。
- 卡片只由拦截那一行带出：宿主只对裸包名条目扫 `dsh.client`，所以设置行写成子路径是有意的。卡片只在 web 平台装载。
- **作用域：** guard 注册在挂载它的那个作用域。本 bundle 的行插在 profile 根，所以 guard 是 global、覆盖所有 agent 链。单实例锁是进程级的，第二个 scoped 挂载会让路——保持一份，挂在 profile 根。
- 部署默认值写在设置那一行的 `config:` 上；优先级是设置卡运行时值 > 行 config > 内置底座（`BUILTIN_BASE`）。行里的显式 `undefined` 不覆盖底座；非法数值（如 `maxDenies: 0`）回落内置默认。拦截那一行根本不收 `config` 参数。
- 装载失败的方向是保守的：严格 schema 只挂设置行，所以一行被改坏的用户配置只让那个条目失败；拦截条目回落内置底座并告警一次。缺 `tools` 服务意味着条目从未激活，启动诊断会点名它。
- dshmarket 热挂同一份 `host.js` 时，第二份会让路并留下一条控制台说明；拦截与统计由在册的那一份提供。锁随在册那一份的 fiber 卸载释放。

## <img src="https://api.iconify.design/lucide/ban.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 规则拦什么

| 族 | 拦 | 放行与出路 |
|---|---|---|
| git 钩子绕过 | `commit` / `push` / `merge` / `cherry-pick` / `rebase` / `am` 上的 `--no-verify` 及其无歧义缩写；`commit` / `am` 的短形式 `-n`；`git -c core.hooksPath=` 与 `git config core.hooksPath <dir>`。git 参数按角色走查：短簇逐字母展开、带值选项的取值不当旗标看、`--` 之后一律 pathspec、`-c` 的取值才是被查的那一段 | `git push -n`（dry-run）、`git cherry-pick -n`、`git rebase -n`、`git config --get` / `--unset` / `--list core.hooksPath`，以及提交信息里出现的该字样 |
| 灾难性 `rm` | 按命令词轨分别判定。POSIX/cmd 轨要求递归与强制同时成立，唯一例外是短旗标簇里的大写 `-R`，单独即灾难级。`Remove-Item` / `ri` 轨（以及 Windows 下的 `rm` / `del` / `rd` 别名）对灾难目标只要求任意 `-Recurse` 形态。计入的目标：`/`、`~` 与 `~/…`、家目录字面路径、`$HOME` 与 `${HOME…}`、`.` / `..` / `../…`、系统与用户目录树、绝对 glob 与花括号展开，路径先做词法归一。`find` / `xargs` 的投影复用本规则，带谓词/范围的 `find` 删除另判 `findDelete`（ask） | 项目内相对清理（`rm -rf node_modules`、`./dist`）；POSIX 轨上只有 `-f`（`rm -f ~`）或只有小写 `-r`（`rm -r ~`）；`Remove-Item -Recurse ./build`；`/var` 与 `/tmp`（有意不列）；`/usrx` 这类不同段 |
| 下载即执行 | `curl` / `wget` / `fetch` 之后接 shell 或脚本解释器，包括经 `sudo`、带路径前缀的解释器、`xargs` 或 `parallel`，以及反序的过程替换（`sh <(curl …)`）。Python / Node / Perl / Ruby / PHP / Lua / osascript 都算，因为它们把 stdin 当代码执行。双引号内的 `$( )` 同样算执行面。PowerShell 的 `iwr` / `irm` 接 `pwsh` / `iex` 同判 | `curl -O`、`curl … \| jq .name`、`cat x \| grep foo`、无下载来源的 `ls \| sh`、`source ./setup.sh`，以及引号内的字面 `\|` |
| 长驻 dev server | 单独出现的 `vite` / `next` / `nuxt` / `watchexec`、`webpack serve` / `--watch`、`cargo watch`、`npm` / `pnpm` / `yarn` / `bun run dev` / `watch` / `serve` / `start`、一切 `dev` 词根脚本名，以及经 `npx` / `bunx` / `exec` / `dlx` 起的长驻包。只做检测：四个预设都把这一族交给宿主的协作式超时 | `npm test`、`npm run build`、`vite build`、`next build`、`webpack --config prod.js`、`cargo run` / `check` / `test`、`vitest run`，以及一次性子命令（`vite optimize`、`next lint`、`nuxt prepare`） |
| 密钥路径编辑 | `.ssh` / `.gnupg` / `.aws` / `.kube` / `.docker` 目录内任何文件（含相对形态）；`id_rsa` / `id_ed25519` / `id_ecdsa` 主名及其拷贝后缀；`.pem` / `.key` / `.p12` / `.pfx` / `.keystore` / `.jks` 结尾；`.env` 及其变体；`.envrc` / `.npmrc` / `.pypirc` / `.netrc` / `.pgpass` / `.git-credentials`；`credentials.json`、`service-account*.json`、`token.json`；`secret(s).yaml` / `yml` / `json`；`.git/config`。目标先做词法归一，宿主给了会话 cwd 时相对目标按 cwd 解析 | `.env.example` / `.sample` / `.template` / `.defaults`、`api.key.ts`、`main.pem.tsx`、`.gitignore`、`mysecrets.yaml`、`secrets.yaml.bak`、`myid_rsa` |
| 密钥删除族（`secretDelete`） | rm 家族删除命中上面那批密钥/凭据路径或 `.git` 元数据；可能展开到密钥面的 glob 目标也计入；`xargs rm` 的 source tokens；`find` 的起始路径、`-name` / `-path` 取值、`-delete`、`-exec rm`，以及包在 `sh -c` 里的删除命令；花括号按 shell 语义展开后逐项判 | 处置按下方预设表；不让路给沙箱。`.env.example` 与非密钥相对路径放行 |
| 密钥读取族（`secretRead`） | `cat` / `head` / `tail` / `less` / `more` / `bat` / `strings` / `xxd` / `od` / `base64`，以及 pattern-first 的 `grep` / `rg` / `sed` / `awk` 读取密钥路径；含 `-e` / `-f` / `--regexp=` / `--expression=` 的附着写法与 `xargs` source；`find` 的起始路径 / `-name` 取值与 `-exec cat`；花括号展开同删除族 | 处置按下方预设表；不让路给沙箱。非密钥文件、`grep .env README.md` 放行 |
| 原生 / MCP 读取工具（`secretRead`） | `read`、`read_image`、`str_replace_editor` 的 `view`，以及 MCP 读工具末段（`read_file`、`read_text_file`、`get_file_contents`、`view_file`、`read_multiple_files`），目标取 `file_path` / `path` / `paths` / `file_paths`（含对象项）并命中密钥路径表；与写闸共用宿主 realpath 解析形和 `extraSecretPatterns` | 处置按下方预设表。带写载荷的 `read` 不属于本行，仍由写闸硬拒 |
| GitHub 远端破坏族（`ghDestroy`） | `gh repo delete` / `archive` / `rename` / `transfer`；`gh release`（含 `delete-asset`）、`gh project`、`gh codespace`、`gh run`、`gh cache`、`gh secret`、`gh variable`、`gh label`、`gh issue`、`gh gist` 各自的 `delete`；`gh pr merge --admin`；`gh api -X DELETE` / `--method DELETE`；以及可见的 `gh api graphql` mutation | `gh repo view` / `gh pr view` / `gh release view` 这类只读查询与 GraphQL query 放行。本地沙箱不管网络 |
| git 破坏族（全部 `ask`） | `reset --hard`（含 `--har` 这类无歧义缩写）、`checkout -- <path>` / `checkout .` / `checkout -f` / `checkout <rev> <path>`、`restore <path>`、`clean -f*`、`stash drop` / `clear`、`branch -D` / `--delete --force`、`push -f` / `--force` / `--force-with-lease` / `+refspec`。`--staged` 单用不判（只动索引）。短旗标取值按子命令解析 | 每一条都有正当用法。硬拒「危险但有时正确」的操作会逼模型找绕路写法——`git reset --hard` 被拒后它可能直接 `rm` 掉那些文件。所以这一族是问，不是拒 |
| 基础设施破坏族（全部 `ask`） | `terraform destroy` / `apply -destroy` / `apply -auto-approve`、`docker … prune`、`docker compose down -v/--volumes`、`kubectl delete`，以及迁移族（`manage.py migrate`、`prisma migrate`、`rails db:migrate`、`alembic upgrade`、`flyway migrate`、`typeorm migration:run`、`knex migrate:latest`…） | `plan -destroy`（只打印）、`apply -destroy=false`、不带 `-auto-approve` 的 `apply`（terraform 自己会问）、`kubectl --dry-run=client` / `server`（只有这两个取值；`none` 会执行）、`docker compose down` 不带 `-v`、只读动作（`prisma migrate status`、`flyway info`）与按工具分表的干跑旗标（`manage.py --plan` / `--sql`、`alembic --sql`）。迁移族另接受 `uv run` / `poetry run` / `pnpm exec` / `python -m` 等启动器前缀，同时在文档里搜这串不会假命中 |

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 设置项

设置项在 **danger-guard** 卡片上，卡片就是它们的文档：每个可见字段按用途分组，并随宿主语言给出一行提示。默认值、范围与改动效果都在卡片上；本文不再维护一份会漂移的字段表。

命名空间是 `danger-guard-settings`；内置默认值是 `BUILTIN_BASE`。通过卡片写入的值在下一次判定时重新读取，所以改动无需重启宿主。

`preflightEnabled` 是唯一没有卡片控件的字段。它即时生效，但设置条目以 `auto: false` 注册表单，只能在设置行的 `config:` 中修改。关闭它只移除读取结果附带的引用上下文，不减少事实门要求的证据。

**本包对危险命令与灾难目标没有白名单。** `extra*` 词表与 `refSearchTools` 放宽的是检测或证据来源，不是权限。误拦时按拒绝文案给出的出路处理：临时关闭 `enabled`（或只关 `factGateEnabled`）、使用 `maxDenies` 配额放行、按提示改写命令；事实门误拦时，把实际在用的检索工具名加进 `refSearchTools`。

## <img src="https://api.iconify.design/lucide/layers.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 四个权限预设各拦什么

宿主的预设把沙箱模式与审批策略捆在一起，而官方沙箱只管文件效应：网络与进程不在它的词汇表里，最紧的那一档也只是拒写、读一律放行。本插件补的正是这两处，而写类判据在沙箱管得住时让给它。

| 规则族 | 仅可查看 | 工作区内修改 | 完全权限 | 自动审查 |
|---|---|---|---|---|
| `noVerify`（git 钩子绕过） | deny | deny | **deny** | **deny** |
| `rmrf`（包住可写根 / 家目录 / 根） | allow¹ | deny | allow | **deny** |
| `rmrf`（沙箱完全覆盖这次目标） | allow | allow | allow | allow |
| `findDelete`（带谓词/范围的 `find` 删除） | deny | ask | allow | allow |
| 密钥删除族（`secretDelete`） | deny | ask | allow | allow |
| 密钥读取族（`secretRead`） | ask | ask | allow | allow |
| `pipeShell`（下载即执行） | ask | **deny** | allow | **deny** |
| `devServer`（长驻服务） | allow² | allow² | allow² | allow² |
| `interpreterCode`（解释器代码串/stdin） | ask | ask | allow | allow |
| `nestedShellUnconfirmed`（认不准） | ask | allow | allow | allow |
| GitHub 远端破坏族（`ghDestroy`） | ask | ask | allow | allow |
| git 破坏族 | ask | ask | allow | allow |
| 基础设施破坏族 | ask | ask | allow | allow |

¹ 只读档拒一切写，所以不存在部分删除；每个目标都被完全覆盖，整族让给宿主，宿主会给出官方拒绝标记与 `sandbox_permissions` 升级路径。
² 宿主自带的协作式超时与 `promoteOnTimeout` 已经管住长驻命令，这条规则不再提供安全属性，故整条让给宿主。

- **完全权限 = 不做任何拦截，但仅限「问不了」的那一支，且有一处例外。** 官方预设把这一档绑死 `approval: never`：命中只进设置卡的统计，模型侧一个字都不改；例外是 `noVerify`，它仍然拒绝，因为绕 git 钩子与沙箱无关。`danger-full-access + ask`（自定义组合，或没装预设服务时的默认）还能问，那一支沿用工作区档的处置，唯一例外是 `nestedShellUnconfirmed`：工作区档的 allow 依赖常驻沙箱仍会拦住写入，而这一档没有沙箱，必须回 `ask`。
- **自动审查留三条确定性硬拦**（`rmrf`、`pipeShell` 与 `noVerify`）。reviewer 是一个 LLM，它的 allow 不等于用户批准，而这一档沙箱什么都不拦；其余全部交给 reviewer，避免同一动作问两次。
- **能不能问决定 `ask` 能不能落地。** `approval: never` 在任何应答者之前就确定性返回 `rejected`，所以本该 `ask` 的规则在这一档统一处理成 `deny`，并附一段「这档问不了」的说明。
- **读不到沙箱模式时**（没有可约束的执行器，或服务形状不符）走一条保守列：写类判据照拦，「认不准」照问。它刻意不复用工作区档那一列，因为那一列依赖沙箱会拦住一部分。

### 与沙箱的让路，以及为什么只有 `rmrf` 有

- 让路只在四件事同时成立时发生：执行器自报在拦、它自报的默认模式本身也在拦、解析出的模式不是完全权限、且双向包含性都不成立——目标既不能包住可写根，也不能落在可写根之内。
- 包含性判定读的可写根表由四部分组成：工作区根、执行器显式授予的每个额外可写根、`/tmp` 与平台临时目录。Windows 上宿主只把额外目录授权给文件工具、不给沙箱进程，所以这张表在那里不含额外根。根表里只要有一枚读不出来，整份表就按不可信处理、完全不让路；宿主不报这一位时按「没有额外授予」处理。
- `~`、`/`、`.`、`..` 一律不让路：`workspace-write` 允许改工作区内的文件，所以 `rm -rf ~` 会先删光工作区内容、再在边界外被拒。沙箱是路径白名单，不提供原子性。`rm -rf /etc/foo`、`rm -rf ~/Downloads` 这类才让。
- `secretPath` 完全不开让路：本地与沙箱两套文件系统后端是互斥装配，按本仓纪律不猜。误拦只是让用户去终端改，漏拦是凭据外泄且难以发现。

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 已知边界

按类登记，每类各钉一条现状用例。

- **`cmd` 当段头判不到。** `cmd.exe /c rd /s /q C:\Windows` 仍会逃逸。PowerShell 家族已覆盖：`pwsh` / `powershell` 的 `-c` / `-Command` 体按 join 语义取出、逐段判；点了 `-File` / `-EncodedCommand` 而没有取体旗标时升格为需确认。
- **干跑修饰不进判据。** `Remove-Item -WhatIf -Recurse ~` 照拦。
- **词尾没有分隔符的 `~user` 不收。** `rm -rf ~root` 取决于本机账号表；带分隔符的 `~user/…` 已收。
- **PATH 上的解释器跑代码串一律需确认。** `python3 -c "print(1)"` 与 `python -` 都是良性的，也仍要确认。
- **MCP 命令工具按 shell 文本判，但背后没有 bash 沙箱。** 写侧规则不会让位给常驻沙箱。`bash` 调用显式带非空 `sandbox_permissions` 时同样让不进去；`0.2.3-alpha.3` 起，等值或更弱的请求是宿主的 no-op，只有 `read-only` / `workspace-write` 里的等值请求仍算被沙箱罩着，更弱请求、完全权限下的等值与读不到的档位一律不让。`code` 刻意不认。
- **MCP 文件工具按名字末段进事实门。** 写类末段为 `write_file`、`edit_file`、`create_file`、`replace_in_file`、`patch_file`、`apply_patch`、`str_replace`、`write_text_file`、`append_file`、`replace_text`、`insert_text`、`delete_text_range` 或 `apply_diff`；读证据末段为 `read_file`、`read_text_file`、`get_file_contents`、`view_file` 或 `read_multiple_files`。`move_file` / `rename_file` / `delete_file` 不猜。
- **`bash` 重定向写入不在事实门覆盖面。** `printf > f`、`tee`、`cat >`、`sed -i` 绕过「先取证」这条。
- **`terminal_send` 按 shell 文本判，不按终端状态判。** 命令拆成多次发送时可以绕过词法判定；`submit: false` 不豁免。
- **少数 `ask` 档形态是盲问。** 只给一个参数的 `git checkout <path>` 与切分支在词法上不可分，`git push --force` 不解析目标分支。
- **MSYS/Cygwin 挂载形态不折算。** 真实 Windows 宿主上 `rm -rf /c/Windows/System32` 需要一张挂载表。
- **内容自证上限为 1 MiB。** 超过这个大小就把结论记为「不知」，不在同步的工具调用主路径上整份读入，于是这次改动按外部改动处理：下一次编辑之前需要一次成功的 read。

### 扩展模式由配置者自负

`extraSecretPatterns` 的片段在加载期逐条用 `new RegExp(pattern, "u")` 校验，匹配时用 `iu` 标志编译；长度上限只拦明显写错的输入，拦不住灾难回溯。一条病态模式可以让同步判定在工具调用主路径上长时间不返回；模式是否安全由配置者负责。非法片段不生效，并在日志里点名一次；校验与编译按清单内容记录，判定链复用记好的那一套。

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 数据与隐私

| 规则 | 内容 |
|---|---|
| 不写盘、不联网 | 判定链没有任何文件系统写入与网络请求；输出内容只有 `console.*` 告警与回给模型的文案。唯一的例外是下面那趟 `ask` 档预演 |
| 子进程调用（只有这一处） | `ask` 档命中时，按写死的 `BLAST_COMMANDS` 跑一条只读命令，在会话 cwd 里经宿主的 `ctx.shell`，与 bash 工具共用沙箱与凭据擦洗环境。输出收紧后接进审批请求的 `reason` / `displayReason`。任何失败一律退回盲问；命令表不插值任何模型输入 |
| 读什么 | 会话事件历史里的工具台账；目标与层目录的 `statSync`；预检在读取后附引用面时对目标版本的一次探测与一次引用扫描；内容自证对最近一次成功编辑目标的一次回读；家目录取 `os.homedir()` |
| 记什么 | 全部在进程内存里——事实门分片、判定记录、以及卡片读的计数——宿主退出即消失，dsh 数据目录下不留本包的文件 |
| 出域内容：`judge-cost` 可关，拒绝上报没有独立开关 | 装了 lesson-loop 时，`report` 载荷含 cwd、session id、命中命令原文或目标路径、拒绝文案、`judgeMs`、`judgeLength`，以及（密钥检查命中时的）目标解析形清单。此外每次判定有一条 `judge-cost` pass，只含面名、毫秒、字符数三枚数值，另带会话 id 与 cwd，不含命令原文与目标路径。只有 `judge-cost` 受 `judgeStats` 管 |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 开发

```sh
pnpm install
pnpm run check     # typecheck → lint → client 构建 → host 构建 → 测试 → 格式
pnpm test          # vitest，带覆盖率
```

- `test/` 分三层：单元层用手写 `ctx` 桩；集成层用官方 testkit 的真 `ToolRuntime`，经 `ctx.tools.execute` 派发；点对点层用真 agent loop 与会话存储，只有模型是脚本。最后一层存在的原因是直接执行工具不写会话日志，所以「模型自己读过/搜过」只能在那一层成立。
- 覆盖率四项阈值都是 100%，新增分支必须有能走到它的用例。

## 反馈

欢迎提 issue 和 PR：[https://github.com/JayYuen666/dsh-danger-guard/issues](https://github.com/JayYuen666/dsh-danger-guard/issues)。

插件启动失败时，请附上 dsh 宿主版本、profile 安装形态和浏览器控制台原文。`missed the module table` 这一行尤其有用：它能说明 shared 客户端供应行有没有被物化。

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 许可

MIT。源码在 [github.com/JayYuen666/dsh-danger-guard](https://github.com/JayYuen666/dsh-danger-guard)。

事实门与命令规则是机制层面移植自 ECC（MIT，© Affaan Mustafa）——[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) 记录了上游文件、本包做了哪些改动，以及逐项比对的结果（未搬运上游的代码、词表或文案）。
