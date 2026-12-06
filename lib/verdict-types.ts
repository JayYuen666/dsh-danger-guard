// lib/verdict-types.ts —— 判定结论的类型面（从 danger-rules 拆出）。
//
// 为什么单列：`container-rules` / `find-xargs` / `gh-rules` 只产出判定结论，而 danger-rules
// 又要 import 它们的规则函数。类型定义留在一起就形成「值边 + 类型边」的多文件环——门禁按
// 模块图判环，`import type` 也在图里。把结论类型放在这枚零依赖模块，环从两头同时断掉；
// danger-rules 仍 re-export 这两个名字，外部导入面不变。

import type { Fix } from "./fix.ts";

/**
 * 命中规则的标识 = lib/messages.ts 文案表的键（宿主按键取当前语言的拒绝理由，
 * 写清楚替代方案，模型可直接改写命令）。
 * `nestedShellUnconfirmed` 与其余**已确认危险**的键**性质**不同：后者 = 已确认命中危险模式
 * （改命令即可），本条 = 看不见里面那条命令（既不是危险也不是安全，只能找人拍板）。
 * 宿主据此把教训上报分成两种签名（危险形态 vs 认不准先确认），不再比对文案字符串。
 */
export type BashDenialKey =
  | "noVerify"
  | "rmrf"
  | "findDelete"
  /** 删除目标是凭据面（`.env`/`.ssh`/私钥…）或 git 元数据（`.git`）：沙箱只按路径放行，
   *  不区分"这是密钥"与"这是普通文件"，所以由插件补。 */
  | "secretDelete"
  /** 直接读取凭据面（`cat ~/.ssh/id_rsa`、`grep KEY .env`）：沙箱允许读，插件补语义。 */
  | "secretRead"
  /** `gh repo delete` / `gh release delete` / `gh pr merge --admin` / `gh api -X DELETE`：
   *  远端破坏，沙箱的网络 vocabulary 之外。 */
  | "ghDestroy"
  /** 段头是非 shell 的解释器、且它在执行**代码串**（`python3.14 -c` / `node -e` / `python -`
   *  从 stdin 读）。语言层的动作不在命令词法面上，沙箱也管不到它跑起来之后做什么；
   *  与 `nestedShellUnconfirmed` 分开：后者是"壳的体看不见"，前者是"看得见壳、看不见壳里的语言"。
   *  分开的原因是处置不同：`nestedShellUnconfirmed` 在工作区档可以让路给沙箱，而代码串
   *  可以发起网络/进程副作用，不能按"沙箱仍在保护写入"放行。 */
  | "interpreterCode"
  | "pipeShell"
  | "devServer"
  | "nestedShellUnconfirmed"
  // ── git 破坏族（A1）───────────────────────────────────────────────────────────
  // 与沙箱**零重叠**：这些操作要么动工作区**之内**的文件（沙箱恰恰允许），
  // 要么动远端（网络不在沙箱的 vocabulary 之内）。所以它们全是我们的判据，不让路。
  // 全部落 `ask` 档：官方自带的 `Blast Radius` 示例 mod 对同一批命令的处置也是
  // "量出爆炸半径 → 给用户看 → 用户拍板"，而不是一律拒。
  /** `git reset --hard`：丢弃工作区与索引的未提交改动。 */
  | "gitResetHard"
  /** `git checkout -- <path>` / `git checkout .`：丢弃这些路径的工作区改动。 */
  | "gitCheckoutDiscard"
  /** `git restore <path>`（非 `--staged` 单用）：丢弃工作区改动。 */
  | "gitRestoreDiscard"
  /** `git clean -f*`（无 `-n`）：删除未跟踪文件；带 `-x` 连 gitignore 的一起删。 */
  | "gitCleanForce"
  /** `git stash drop` / `git stash clear`：丢掉 stash 条目（找不回）。 */
  | "gitStashDrop"
  /** `git branch -D`：强删分支（未合并的提交会被挂空）。 */
  | "gitBranchDelete"
  /** `git push -f` / `--force` / `--force-with-lease`：重写远端历史。 */
  | "gitForcePush"
  // ── 基础设施破坏族（A2）───────────────────────────────────────────────────────
  // 与沙箱同样**零重叠**：它们动的是远端系统与本地之外的进程世界，而沙箱只管本机进程的
  // 文件效应（官方原话 "Network and process visibility are outside this vocabulary"）。
  // 全部落 `ask` 档：每一条都有正当用法（删开发环境、清 docker 缓存、发布迁移）。
  /** `terraform destroy`：删掉 state 里的全部资源。 */
  | "tfDestroy"
  /** `terraform apply -auto-approve`：跳过 terraform 自己的交互确认。 */
  | "tfAutoApprove"
  /** `docker * prune`：删未使用的镜像/容器/卷/网络（`-a` 扩到"没在跑的"）。 */
  | "dockerPrune"
  /** `docker compose down -v/--volumes`：连 Compose 文件声明的命名卷一起删，数据不可撤销。 */
  | "composeDownVolumes"
  /** `kubectl delete`：删集群对象（`--dry-run` 除外）。 */
  | "kubectlDelete"
  /** 数据库迁移命令（`manage.py migrate` / `prisma migrate` / `rails db:migrate` …）：改 schema。 */
  | "dbMigrate";

/** 密钥/凭据面的判定结论：`secretPath` = 命中凭据形态；
 *  `opaqueTarget` = 目标长到没法判（超出 MAX_JUDGED_PATH_LENGTH），与 bash 侧
 *  `nestedShellUnconfirmed` 同一个道理——看不见就不静默放行。 */
export type EditDenialKey = "secretPath" | "opaqueTarget";

/**
 * 一条拒绝交回宿主的东西：规则键 + 可选的出路（见 `lib/fix.ts` 的 `Fix`）。
 *
 * 为什么 `fix` 是**结构化**的而不是一段中英 prose：本模块是语言无关的（只回规则键，
 * 文案唯一来源在 `lib/messages.ts`）。把话写进 lib 就等于给同一件事开第两份语言文案。
 * 形状本身定义在那枚零依赖的 `lib/fix.ts` 里（收在那里的理由见该文件头）。
 */
export interface BashVerdict {
  key: BashDenialKey;
  /** 出口**省略键**而非写 `{ fix: undefined }`：本仓开了 exactOptionalPropertyTypes，
   *  两者语义不同，而下游要么整段渲染要么不碰，不必在每一处都判缺席。 */
  fix?: Fix;
}
