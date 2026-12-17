// host.ts：引用取证「可计入的检索工具」名单 +判据规则改为设置项的运行路径接线测试。
//
// 背景：门禁的取证记录下来原先把工具名写死成 grep/glob/zg_search（zg_search 是**另一包**
//   zvec-grep 注册的工具名），第三方提供的检索工具（rg_search / semgrep_scan…）无论怎么
//   搜都不被计入 → 门禁持续以"没检索过"拒绝，拒绝理由与模型可执行的路径彻底脱节。
//   这不是硬依赖（没装 zvec-grep 时那条分支只是永不命中），真正的缺陷是**排他**。
//
// 为什么单独一个文件、且必须经 guard 断言（同 test/host-tier-settings.test.ts 的理由）：
//   applyToolCall/applySearchCall 是模块私有函数，外部唯一可达路径就是 tools.guard 的返回值。
//   tsc 能证明名单"被读了"，证明不了"读了会改变行为"。
//
// 断言设计原则（可判定性）：
//   1) 同一份取证证据 + 只改一个设置值 → 门禁结果必须翻转；
//   2) 拒绝文案点名的工具名必须与生效名单一致（新名字出现、被移除的名字不出现）；
//   3) 默认名单下逐条复现修复前的判定（含 zg_search 的严格相对路径规则）。
import { describe, it, afterAll, beforeAll } from "vitest";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import plugin, { BUILTIN_BASE } from "../host.ts";
import type { Config } from "../host.ts";
import { SETTINGS_READER } from "../lib/settings-schema.ts";
// 名单到判据的映射只有一份来源，在 lib/ref-search-policy.ts。
import {
  DEFAULT_REF_SEARCH_STRICT_TOOLS,
  DEFAULT_REF_SEARCH_TOOLS,
  refSearchPolicyOf,
} from "../lib/ref-search-policy.ts";
import type { RefSearchPolicy } from "../lib/ref-search-policy.ts";
// 会话日志出自官方 SessionEvent 夹具构造器（信封必填位与 ToolCallId/MessageId/SessionSeq
// 的 `brand` 标记都在夹具里补一次）；fx 前缀避开与 makeEvents() 交出的局部 `call` 遮蔽。
import { call as fxCall, result as fxResult } from "./fixtures/events.ts";
// 事件类型与生产代码（host.ts）同源：官方判别联合由 shared 具名 re-export。
import type { SessionEvent } from "@jayyuen66/dsh-plugin-shared/tool";
import { mockProjectionsRegistry } from "./mock-projection.ts";

// ── 轻量宿主替身（同 test/host-tier-settings.test.ts 契约）────────────────────
interface MockCtx {
  inject: (
    deps: readonly string[],
    activate: (child: Record<string, unknown>) => unknown,
  ) => unknown;
  tools: {
    guard: (fn: (exec: Record<string, unknown>) => string | undefined) => () => void;
    /** Native 根枚举直接暴露的工具；PTC 根只暴露 run_code。 */
    getAll?: () => readonly { name: string }[];
    /** 按根条目名精确查询；PTC 程序绑定不会出现在这里。 */
    get?: (name: string) => unknown;
  };
  /** 当前宿主的 settings 面：拦截半只调 describe()（locale 偏好读取接口）。 */
  settings: {
    describe: () => { ns: string; value: unknown; revision: number }[];
  };
  /** cordis 可选服务读法：只给设置条目挂出的值取值接口。 */
  get: (name: string) => unknown;
  guardInstalled: { fn: (exec: Record<string, unknown>) => string | undefined } | null;
  effects: (() => void)[];
  effect: (fn: () => (() => void) | undefined) => void;
  value: Config;
}

function createMockCtx(): MockCtx {
  const ctx: MockCtx = {
    guardInstalled: null,
    inject(deps, activate) {
      if (deps.includes("sessionProjections")) {
        activate({ sessionProjections: mockProjectionsRegistry() });
      }
    },
    effects: [],
    // 内置默认底座（名单默认值 = lib/ref-search-policy.ts 唯一来源常量），用例再逐项覆写名单。
    value: { ...BUILTIN_BASE },
    tools: {
      guard(fn) {
        // 生产 guard 现在可能交回 `{ reason, info }`；存量用例断言的是模型看到的文案，
        // 这里统一折回 `reason`。结构化身份的断言只在 host.test 的 raw 口上做。
        ctx.guardInstalled = {
          fn: (exec) => {
            const result = fn(exec);
            return typeof result === "string"
              ? result
              : (result as { reason?: string } | undefined)?.reason;
          },
        };
        return () => {
          ctx.guardInstalled = null;
        };
      },
    },
    settings: {
      // 本文件的用例都测中文（默认语言），故 locale 条目一律"不在组合里"→ 无描述符。
      describe: () => [],
    },
    get: (name: string): unknown =>
      name === SETTINGS_READER ? { read: (): Config => ctx.value } : undefined,
    effect(fn) {
      const disposer = fn();
      if (typeof disposer === "function") {
        ctx.effects.push(disposer);
      }
    },
  };
  return ctx;
}

const applyPlugin = (ctx: MockCtx): void => {
  plugin.apply(ctx as never);
};

/**
 * 把值写成**不合 Config 型**的形状（严格 schema 会先拒这些值，所以正常通道写不进来；
 *  这里要证的仍是"运行路径自己收敛"）。经 Object.assign 走 unknown 通道：用例照旧断言，
 *  但不靠 `as never` 把 Config 的类型关掉。
 */
function poke(config: Config, field: keyof Config, dirty: unknown): void {
  Object.assign(config, { [field]: dirty });
}

// ── 临时真实目录（projectRootOf 认 package.json；不建 test/docs 层）────────────
// 两位路径都由下面 `beforeAll` 落地：模块级的"赋值式初始化"（`let x = ""`）正是
// `require-hook` 判的 setup 形态，不带初始化的声明才是在说「值只从钩子来」。
let root: string;
let target: string;

/** 两种规则的名字：多处断言共用，避免同一字面量反复出现。 */
const PATTERN = "pattern";
const STRICT_RELATIVE = "strict-relative";

/** 目标文件名：既是落地的源文件名，也是各检索日志里指向它的 pattern/query。
 *  字面量散在十条用例里改一处就漏（`no-duplicate-string` 点的就是这种漂移）。 */
const TARGET_BASENAME = "policy-mod.ts";
/** 目标所在目录（mkdir 与严格规则的相对路径共用同一来源，改名不会只漏一处）。 */
const SRC_DIR = "src";
/** 严格规则的 POSIX 相对路径（不能用 path.join：Windows 上会带反斜杠）。 */
const TARGET_REL = `${SRC_DIR}/${TARGET_BASENAME}`;

/** 一次 edit 调用：会话带 cwd（相对路径与"目标相对路径"判据都要它才成立）。 */
const fire = (
  ctx: MockCtx,
  sessionId: string,
  log: readonly SessionEvent[],
  args: Record<string, unknown> = {},
  file: string = target,
): string | undefined =>
  ctx.guardInstalled!.fn({
    name: "edit",
    arguments: { file_path: file, ...args },
    agent: { session: { id: sessionId, header: { cwd: root }, events: () => log } },
  });

/** 事件构造器：callId 串联 tool/call → tool/result（缺 result 不算证据）。
 *  形状出自官方夹具，本器只管 danger-guard 要的 callId 配对；arguments 官方是模型
 *  产出的原始 JSON 串，故统一 stringify。 */
function makeEvents(): {
  call: (name: string, args: Record<string, unknown>) => SessionEvent;
  ok: () => SessionEvent;
} {
  let seq = 0;
  return {
    call(name, args) {
      const callId = `c${seq}`;
      seq += 1;
      return fxCall(callId, name, JSON.stringify(args));
    },
    ok() {
      return fxResult(`c${seq - 1}`);
    },
  };
}

/** 只有成功 read 的日志：mid 档必缺引用探查 → 用来观察"什么动作才计入引用取证"。 */
function readLog(file: string = target): SessionEvent[] {
  const { call, ok } = makeEvents();
  return [call("read", { file_path: file }), ok()];
}

/** read + 一次成功检索的日志（同一 makeEvents 实例，callId 不撞车）。 */
function searchLog(tool: string, args: Record<string, unknown>): SessionEvent[] {
  const { call, ok } = makeEvents();
  return [call("read", { file_path: target }), ok(), call(tool, args), ok()];
}

/** mid 档改动：>small(200) 且 <big(2000)、不含签名关键字 → 要求 read + 引用探查。 */
const MID_ARGS = {
  old_string: "const value = 1\n".repeat(20),
  new_string: "const value = 2\n".repeat(20),
};
/** low 档改动：≤small(200) 且不触签名 → 只要 read（用于隔离"空名单只关引用面"）。 */
const SMALL_ARGS = { old_string: "const value = 1", new_string: "const value = 2" };

describe("引用取证的可计入检索工具名单与判据规则", () => {
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "dg-refsearch-"));
    await mkdir(path.join(root, SRC_DIR), { recursive: true });
    await writeFile(path.join(root, "package.json"), "{}");
    target = path.join(root, SRC_DIR, TARGET_BASENAME);
    await writeFile(target, "const value = 1\n");
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => null);
  });

  describe("默认名单逐条复现修复前的判定", () => {
    it("默认名单：BUILTIN_BASE 等于内置单源常量（防三处漂移）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      // 当前宿主没有 register 的 base：底座就是拦截半读不到设置值时回落的 BUILTIN_BASE，
      // 它与 ConfigSchema 的 .default(...) 同源（lib/settings-schema.ts）。
      assert.deepEqual(BUILTIN_BASE.refSearchTools, [...DEFAULT_REF_SEARCH_TOOLS]);
      assert.deepEqual(BUILTIN_BASE.refSearchStrictTools, [...DEFAULT_REF_SEARCH_STRICT_TOOLS]);
      assert.deepEqual([...DEFAULT_REF_SEARCH_TOOLS], ["grep", "glob", "zg_search"], "今天的集合");
      assert.deepEqual([...DEFAULT_REF_SEARCH_STRICT_TOOLS], ["zg_search"], "今天的严格分支");
    });

    it("grep 与 glob 的项目级检索各计入一次引用取证（pattern/include 规则）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      // 两个键名各喂一次：签名读的是 `sigOf(pattern, include)`，只钉 pattern 时
      // 实现改成"只读 pattern"也不会红 —— 而 include 正是 glob 惯用的那一个。
      for (const tool of ["grep", "glob"]) {
        for (const key of ["pattern", "include"]) {
          const log = searchLog(tool, { path: root, [key]: TARGET_BASENAME });
          assert.equal(
            fire(ctx, `default-${tool}-${key}`, log, MID_ARGS),
            undefined,
            `${tool} 的 ${key} 规则都要计入引用取证`,
          );
        }
      }
    });

    it("zg_search 仍走严格规则：query/fts/vector + root 作用域，取错字段或无关词都不算", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      const byName = searchLog("zg_search", { query: [TARGET_BASENAME], root });
      assert.equal(
        fire(ctx, "default-zg-hit", byName, MID_ARGS),
        undefined,
        "query 数组含文件名即计入",
      );
      const byRelative = searchLog("zg_search", { fts: TARGET_REL, root });
      assert.equal(
        fire(ctx, "default-zg-rel", byRelative, MID_ARGS),
        undefined,
        "query 含目标相对路径片段同样计入",
      );
      const unrelated = searchLog("zg_search", { query: "unrelated", root });
      assert.ok(
        fire(ctx, "default-zg-miss", unrelated, MID_ARGS) !== undefined,
        "无关词不得顶包（修复前防 index.ts 撞名的判据不能丢）",
      );
      const patternOnly = searchLog("zg_search", { root, pattern: TARGET_BASENAME });
      assert.ok(
        fire(ctx, "default-zg-pattern-blind", patternOnly, MID_ARGS) !== undefined,
        "严格规则不读 pattern/include：签名取错字段就不算取证",
      );
      // 标题承诺的三位里 fts 与 query 已有用例，vector 以前没有：它和 fts 同槽
      // （`sigOf(fts, vector)`），只读 fts 的实现当时不会红 —— 语义检索那条腿就此失联。
      const byVector = searchLog("zg_search", { vector: TARGET_REL, root });
      assert.equal(
        fire(ctx, "default-zg-vector", byVector, MID_ARGS),
        undefined,
        "vector 与 fts 同槽：按语义检索查过也要记录下来",
      );
      const byQueries = searchLog("zg_search", { queries: [TARGET_BASENAME], root });
      assert.equal(
        fire(ctx, "default-zg-queries", byQueries, MID_ARGS),
        undefined,
        "复数写法 queries 与 query 同槽",
      );
      const includeOnly = searchLog("zg_search", { root, include: TARGET_BASENAME });
      assert.ok(
        fire(ctx, "default-zg-include-blind", includeOnly, MID_ARGS) !== undefined,
        "严格规则不读 include：那一位只属于 pattern 规则",
      );
    });

    it("名单之外的第三方检索工具（rg_search）今天不计入 → 仍拒（这就是要修的排他面）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      const log = searchLog("rg_search", { path: root, pattern: TARGET_BASENAME });
      assert.ok(fire(ctx, "default-rg", log, MID_ARGS) !== undefined);
    });
  });

  describe("加入第三方检索工具名后它真的可计入取证", () => {
    it("refSearchTools 增列 rg_search：同一份证据从拒翻转为放行", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      const log = searchLog("rg_search", { path: root, pattern: TARGET_BASENAME });
      assert.ok(fire(ctx, "rg-before", log, MID_ARGS) !== undefined, "默认名单下不认");
      ctx.value.refSearchTools = ["grep", "glob", "rg_search"];
      assert.equal(
        fire(ctx, "rg-after", log, MID_ARGS),
        undefined,
        "列入名单后 pattern/path 规则即生效",
      );
    });

    it("拒绝文案与实际认的工具一致：新名字出现、被移除的名字不再出现", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["grep", "rg_search"];
      ctx.value.refSearchStrictTools = [];
      const denied = fire(ctx, "text-sync", readLog(), MID_ARGS);
      assert.ok(denied !== undefined);
      assert.match(denied, /rg_search/u, "指令点名刚配置的第三方工具");
      assert.match(denied, /grep/u);
      assert.doesNotMatch(denied, /glob|zg_search/u, "已从名单移除的名字不得再出现在指令里");
      assert.match(denied, /path 指向/u, "走 pattern 规则 → 告诉模型起点参数是 path");
    });

    it("规则按工具名映射：同一工具声明为严格规则后 root/query 才算、pattern/path 不算", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["rg_search"];
      ctx.value.refSearchStrictTools = ["rg_search"];
      const byPattern = searchLog("rg_search", { path: root, pattern: TARGET_BASENAME });
      assert.ok(
        fire(ctx, "strict-pattern-blind", byPattern, MID_ARGS) !== undefined,
        "声明为严格规则后不再读 pattern/include",
      );
      const byQuery = searchLog("rg_search", { query: TARGET_BASENAME, root });
      assert.equal(
        fire(ctx, "strict-query-hit", byQuery, MID_ARGS),
        undefined,
        "root + query 命中文件名 → 计入（严格规则随工具名走，不是 zg_search 专属分支）",
      );
    });

    it("写/读类工具名混进检索名单也不夺走 read 证据（读/写分组优先）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["read"];
      assert.equal(
        fire(ctx, "read-precedence", readLog(), SMALL_ARGS),
        undefined,
        "read 仍按读证据记录下来：low 档只需 read 即放行",
      );
      // mid 档才看得出「read 有没有被当成引用凭证」：一次检索形态的 read 调用不能顶替引用面。
      const searchShapedRead = searchLog("read", { path: root, pattern: TARGET_BASENAME });
      assert.ok(
        fire(ctx, "read-mid-precedence", searchShapedRead, MID_ARGS) !== undefined,
        "read 计入检索名单也不产生引用凭证：mid 档仍拒",
      );
    });

    it("混存有效项与非法项时保留有效项（不是整表回落）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      poke(ctx.value, "refSearchTools", ["grep", 1, { nope: true }]);
      assert.equal(
        fire(
          ctx,
          "mixed-grep",
          searchLog("grep", { path: root, pattern: TARGET_BASENAME }),
          MID_ARGS,
        ),
        undefined,
        "有效项 grep 保留并计入",
      );
      assert.ok(
        fire(
          ctx,
          "mixed-glob",
          searchLog("glob", { path: root, pattern: TARGET_BASENAME }),
          MID_ARGS,
        ) !== undefined,
        "名单只剩 grep：glob 不再计入",
      );
    });

    it("拒绝文案按 Native 根的真实注册入口点名：没注册的工具不出现", () => {
      const ctx = createMockCtx();
      // Native 根能枚举全部直接暴露的工具；rg_search 未注册、grep 注册。必须在 apply 之前挂上：
      // 在位探测入口是装配期从 `ctx.tools` 造出来的（见 host.ts 的 toolPresentOf 调用点）。
      ctx.tools.getAll = () => [{ name: "grep" }];
      ctx.tools.get = (name) => (name === "grep" ? { name } : undefined);
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["grep", "rg_search"];
      ctx.value.refSearchStrictTools = [];
      const denied = fire(ctx, "present-filter", readLog(), MID_ARGS);
      assert.ok(denied !== undefined);
      assert.match(denied, /grep/u, "在位的工具照常点名");
      assert.doesNotMatch(denied, /rg_search/u, "未注册的工具不得出现在指令里");
    });

    it("当 PTC 根只枚举 run_code：程序绑定工具按 unknown 保留在拒绝指令中", () => {
      const ctx = createMockCtx();
      ctx.tools.getAll = () => [{ name: "run_code" }];
      ctx.tools.get = (name) => (name === "run_code" ? { name } : undefined);
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["grep", "zg_search"];
      ctx.value.refSearchStrictTools = ["zg_search"];
      const denied = fire(ctx, "ptc-present-unknown", readLog(), MID_ARGS);
      assert.ok(denied !== undefined);
      assert.match(denied, /zg_search/u, "PTC 根无法枚举程序绑定，不得把 zg_search 当成未注册");
    });

    it("工具服务不能枚举根：按 unknown 保留插件检索工具", () => {
      const ctx = createMockCtx();
      ctx.tools.get = () => {
        // 该根没有这个条目。
      };
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["zg_search"];
      ctx.value.refSearchStrictTools = ["zg_search"];
      const denied = fire(ctx, "enum-unavailable", readLog(), MID_ARGS);
      assert.ok(denied !== undefined);
      assert.match(denied, /zg_search/u, "缺少 getAll 时不能据 get 的缺席断定工具未注册");
    });

    it("工具根枚举抛错：按 unknown 保留插件检索工具", () => {
      const ctx = createMockCtx();
      ctx.tools.getAll = () => {
        throw new Error("root unavailable");
      };
      ctx.tools.get = () => {
        // 该根没有这个条目。
      };
      applyPlugin(ctx);
      ctx.value.refSearchTools = ["zg_search"];
      ctx.value.refSearchStrictTools = ["zg_search"];
      const denied = fire(ctx, "enum-throws", readLog(), MID_ARGS);
      assert.ok(denied !== undefined);
      assert.match(denied, /zg_search/u, "枚举失败不能据 get 的缺席断定工具未注册");
    });

    it("非空但一项都不是字符串 → 也回落内置默认名单（不能读成「显式清空」）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      // 与下面「显式空数组」那组的分界：`[]` 是"一个都不要"（收紧），而 [1,{}] 是"配坏了"
      // （回落默认）。把后者读成前者会让名单从默认全量静默缩到零，方向与"配坏了应当回落"相反。
      poke(ctx.value, "refSearchTools", [1, { nope: true }, null]);
      const log = searchLog("glob", { path: root, pattern: TARGET_BASENAME });
      assert.equal(
        fire(ctx, "all-junk", log, MID_ARGS),
        undefined,
        "脏项全被丢弃 ≠ 名单为空：仍按内置默认名单认 glob",
      );
    });

    it("运行时值不合型（值绕过 schema 被写坏）→ 回落内置默认名单，既不会静默收紧也不会静默免检", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      poke(ctx.value, "refSearchTools", "grep");
      poke(ctx.value, "refSearchStrictTools", { nope: true });
      const log = searchLog("glob", { path: root, pattern: TARGET_BASENAME });
      assert.equal(
        fire(ctx, "degraded", log, MID_ARGS),
        undefined,
        "非数组值按未配置处理 → 默认名单仍认 glob",
      );
    });
  });

  describe("名单为空数组时的保守规则", () => {
    // 选择的规则：**显式空数组 = 任何检索都不计入引用取证**（与"字段未配置/值非法"回落默认
    // 严格区分）。理由：本包是安全拦截插件，引用取证只能收紧不能放宽——把空数组当"未设置"
    // 去回落默认，等于让一次笔误的清空悄悄变回全量凭证；按空处理最坏只多拒几轮，且拒绝理由
    // 直说"名单为空"，模型与管理员都看得见该往哪儿补（maxDenies 配额仍是防死锁出口）。
    it("显式空名单：任何检索都不计入引用取证，且指令说明名单为空", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      ctx.value.refSearchTools = [];
      const grepLog = searchLog("grep", { path: root, pattern: TARGET_BASENAME });
      const denied = fire(ctx, "empty-list", grepLog, MID_ARGS);
      assert.ok(denied !== undefined, "空名单下 grep 不再成为凭证");
      assert.match(denied, /refSearchTools/u, "指令说明是名单为空（可行动的修复路径）");
      assert.match(denied, /已确认：read/u, "read 侧判定不受影响：只缺引用一项");
    });

    it("空名单只关引用面：low 档（只要 read）照常放行", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      ctx.value.refSearchTools = [];
      assert.equal(
        fire(ctx, "empty-low", readLog(), SMALL_ARGS),
        undefined,
        "小改属 low 档，不要求引用探查",
      );
    });

    it("空名单 + 配额上限仍是防死锁出口（不会无限拒下去）", () => {
      const ctx = createMockCtx();
      applyPlugin(ctx);
      ctx.value.refSearchTools = [];
      ctx.value.maxDenies = 1;
      // 同一会话（拒绝计数按会话分片）：首拒 → 第 2 次达配额 → 放行 + 警告。
      assert.ok(fire(ctx, "empty-quota", readLog(), MID_ARGS) !== undefined, "首拒");
      assert.equal(
        fire(ctx, "empty-quota", readLog(), MID_ARGS),
        undefined,
        "达 maxDenies → 配额放行（警告由 host 打出）",
      );
    });
  });

  describe("refSearchPolicyOf 的形状契约（映射由名单派生）", () => {
    it("默认策略：两份规则名单与 criteria 映射同序同集", () => {
      const policy: RefSearchPolicy = refSearchPolicyOf(
        DEFAULT_REF_SEARCH_TOOLS,
        DEFAULT_REF_SEARCH_STRICT_TOOLS,
      );
      assert.deepEqual([...policy.patternTools], ["grep", "glob"]);
      assert.deepEqual([...policy.strictTools], ["zg_search"]);
      assert.equal(policy.criteria.get("grep"), PATTERN);
      assert.equal(policy.criteria.get("zg_search"), STRICT_RELATIVE);
      assert.equal(policy.criteria.get("rg_search"), undefined, "名单之外不给规则");
    });

    it("严格名单里的陌生名字不授予凭证（只有 refSearchTools 决定计不计入）", () => {
      const policy = refSearchPolicyOf(["grep"], ["grep", "semgrep_scan"]);
      assert.equal(policy.criteria.size, 1, "semgrep_scan 未列入 refSearchTools → 不给凭证");
      assert.equal(policy.criteria.get("semgrep_scan"), undefined);
      assert.deepEqual([...policy.strictTools], ["grep"], "同时在严格名单里 → 规则随之切换");
      assert.deepEqual([...policy.patternTools], []);
    });

    it("重复项只记一次、空串整条丢弃（两份名单与 criteria 永远同源）", () => {
      const policy = refSearchPolicyOf(["grep", "", "grep", "glob"], ["grep"]);
      assert.deepEqual([...policy.criteria.keys()], ["grep", "glob"], "重复的名字不重复进映射");
      assert.deepEqual([...policy.strictTools], ["grep"]);
      assert.deepEqual([...policy.patternTools], ["glob"], "规则名单与映射同步去重");
      assert.equal(policy.criteria.has(""), false, "空串不是工具名，不进规则表也不进指令");
      // 冻结是运行期防线：记录下来与指令文案共用这份策略，就地 push 会永久改写两处。
      assert.equal(Object.isFrozen(policy.patternTools), true);
      assert.equal(Object.isFrozen(policy.strictTools), true);
      // criteria 不暴露写方法：ReadonlyMap 只是编译期约束，对外交的是只读视图。
      assert.equal(Reflect.get(policy.criteria, "set"), undefined, "criteria 上拿不到 set");
      assert.equal(Reflect.get(policy.criteria, "delete"), undefined, "criteria 上拿不到 delete");
    });

    it("工具名前后空白先归一，再判严格规则与去重", () => {
      const policy = refSearchPolicyOf([" grep ", "grep", "zg_search "], [" zg_search "]);
      assert.deepEqual([...policy.criteria.keys()], ["grep", "zg_search"]);
      assert.deepEqual([...policy.patternTools], ["grep"]);
      assert.deepEqual([...policy.strictTools], ["zg_search"]);
      assert.equal(policy.criteria.get("zg_search"), STRICT_RELATIVE);
      assert.equal(policy.criteria.has(" zg_search "), false);
    });

    it("criteria 只交读取接口：没有 set/delete/clear，冻结也不依赖 Map 的 no-op 行为", () => {
      const policy = refSearchPolicyOf(["grep"], []);
      assert.equal("set" in policy.criteria, false);
      assert.equal("delete" in policy.criteria, false);
      assert.equal("clear" in policy.criteria, false);
      assert.equal(Object.isFrozen(policy.criteria), true);
    });

    it("读取接口保留 Map 的遍历形状：entries / values / forEach", () => {
      const policy = refSearchPolicyOf(["grep", "zg_search"], ["zg_search"]);
      assert.deepEqual(
        [...policy.criteria.entries()],
        [
          ["grep", PATTERN],
          ["zg_search", STRICT_RELATIVE],
        ],
      );
      assert.deepEqual([...policy.criteria.values()], [PATTERN, STRICT_RELATIVE]);
      const seen: [string, string, boolean][] = [];
      const each = policy.criteria.forEach.bind(policy.criteria);
      each((value, key, map) => {
        seen.push([key, value, map === policy.criteria]);
      });
      assert.deepEqual(seen, [
        ["grep", PATTERN, true],
        ["zg_search", STRICT_RELATIVE, true],
      ]);
    });
  });
});
