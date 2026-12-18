/**
 * 投影读路径（danger-guard 侧）：取证台账只从 `ctx.sessionProjections` 上注册单元的同步
 * 水位读取得（lib/tool-ledger.ts）；已弃用的同步日志读取不再作为回退。
 *
 * 本块钉三件事：
 *   ① 注册表缺席（没装 dsh-session-projection 的 profile）⇒ 从不注册、取证不可判定，
 *      不读取任何会话事件；
 *   ② 注册表在位 ⇒ 判定只读投影，一次会话事件读取都不发生；
 *   ③ 投影交出不可采信的状态（key 未落地 / 坏形状 / 台账被窗口或跳号作废）⇒ 证据不可判定，
 *      按交互确认降级，而不是拿半份台账当证据或翻历史日志。
 */

import { describe, it } from "vitest";
import assert from "node:assert/strict";
import path from "node:path";
import plugin, { BUILTIN_BASE } from "../host.ts";
import type { Config } from "../host.ts";
import { SETTINGS_READER } from "../lib/settings-schema.ts";
import { MESSAGES } from "../lib/messages.ts";
import { asLedger, toolLedgerProjection } from "../lib/tool-ledger.ts";
import { mountLedgerReader } from "../lib/projection-reader.ts";
import type { LedgerReadFace, ProjectionsRegistry } from "../lib/projection-reader.ts";
// 替身台账：沿单元自己的 init/apply 折（test/ledger-fold.ts），与官方 drive 同一条路。
import { foldLedger } from "./ledger-fold.ts";
import type { SessionEvent } from "@jayyuen66/dsh-plugin-shared/tool";
import { call as fxCall, result as fxResult } from "./fixtures/events.ts";

/** 夹具 cwd：按平台根拼（写死 `/w/proj` 在 Windows 上没有盘符）。 */
const FIXTURE_CWD = path.resolve(path.parse(process.cwd()).root, "w", "proj");

/** `ctx.sessionProjections` 替身：register 收下单元；stateOf 按用例交给它的 fold 现算。
 *  fold 由用例显式给出（而不是自己去读 session），"投影路径从不碰 events"才是可断言的。 */
interface MockProjections {
  registered: unknown[];
  /** `handle.stateOf` 收到的会话。 */
  handleReads: unknown[];
  /** 这一次注册被释放的次数（卸载判据）。 */
  released: number;
  fold: { value: ((session: unknown) => unknown) | undefined };
  /** 注册结果：reject = 异步拒绝（宿主才可能发生的那一档）。 */
  outcome: { value: "ok" | "reject" };
}

interface MockCtx {
  tools: { guard: (fn: (exec: Record<string, unknown>) => string | undefined) => () => void };
  settings: { describe: () => { ns: string; value: unknown; revision: number }[] };
  get: (name: string) => unknown;
  effect: (fn: () => (() => void) | undefined, label?: string) => void;
  inject?: (deps: string[], activate: (child: { sessionProjections: unknown }) => unknown) => void;
  /** 每条注入回调的返回值。宿主靠它做子 fiber 的 setup 屏障，所以这一位必须是 thenable。 */
  injectionResults: unknown[];
  value: Config;
  guardInstalled: { fn: (exec: Record<string, unknown>) => string | undefined } | null;
  effects: (() => void)[];
  /** 与 `effects` 同下标的 effect 标签（定位特定一条收尾用，不靠挂载顺序猜）。 */
  effectLabels: (string | undefined)[];
  projections: MockProjections;
  /** 是否把投影注册表放进宿主服务表（false = 模拟没装 dsh-session-projection 的 profile）。 */
  provide: { value: boolean };
}

function createMockCtx(
  options: {
    provideProjections?: boolean;
    outcome?: "ok" | "reject";
    /** 直接指定 register 交回什么（用来喂"第三种形状"）。 */
    rawResult?: unknown;
  } = {},
): MockCtx {
  const projections: MockProjections = {
    registered: [],
    handleReads: [],
    released: 0,
    fold: { value: undefined },
    outcome: { value: options.outcome ?? "ok" },
  };
  const registry = {
    register(definition: unknown): unknown {
      projections.registered.push(definition);
      if (projections.outcome.value === "reject") {
        return Promise.reject(new Error("projection register rejected"));
      }
      if (Object.hasOwn(options, "rawResult")) {
        return options.rawResult;
      }
      return Promise.resolve({
        stateOf: (session: unknown): unknown => {
          projections.handleReads.push(session);
          return projections.fold.value?.(session);
        },
        dispose: (): void => {
          projections.released += 1;
        },
      });
    },
  };
  const ctx: MockCtx = {
    value: { ...BUILTIN_BASE, enabled: true, factGateEnabled: true },
    guardInstalled: null,
    effects: [],
    effectLabels: [],
    injectionResults: [],
    projections,
    provide: { value: options.provideProjections ?? true },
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
    settings: { describe: () => [] },
    get: (name: string): unknown =>
      name === SETTINGS_READER ? { read: (): Config => ctx.value } : undefined,
    effect(fn: () => (() => void) | undefined, label?: string) {
      const disposer = fn();
      if (typeof disposer === "function") {
        ctx.effects.push(disposer);
        ctx.effectLabels.push(label);
      }
    },
    inject(deps, activate) {
      // cordis 语义：依赖到位才激活回调，缺席时整条路径不运行。
      if (deps.includes("sessionProjections") && ctx.provide.value) {
        ctx.injectionResults.push(activate({ sessionProjections: registry }));
      }
    },
  };
  return ctx;
}

function applyPlugin(ctx: MockCtx): void {
  plugin.apply(ctx as never);
}

/** 注册结果在 `await` 之后才发布读口（新旧两版的原始返回值都是函数，判别只能发生在 await
 *  之后），所以测试要等一拍再判定；不等就等于在测「还没挂上」那一态。 */
const settle = (): Promise<undefined> => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  setImmediate(() => {
    resolve(undefined);
  });
  return promise;
};

/** 一次被守的 edit 调用：session 的 events 带计数，用来钉"有没有走回退扫描"。 */
function guardExec(id: string, log: readonly SessionEvent[], scans: { value: number }): unknown {
  return {
    name: "edit",
    arguments: { file_path: path.join(FIXTURE_CWD, "src", "cfg.ts") },
    agent: {
      session: {
        id,
        header: { cwd: FIXTURE_CWD },
        events: () => {
          scans.value += 1;
          return log;
        },
      },
    },
  };
}

/** 取证齐备的日志：read 目标 + 项目级 grep 命中，均成功回填。 */
function evidenceLog(): SessionEvent[] {
  return [
    fxCall("r1", "read", JSON.stringify({ file_path: path.join(FIXTURE_CWD, "src", "cfg.ts") })),
    fxResult("r1"),
    fxCall("g1", "grep", JSON.stringify({ path: FIXTURE_CWD, pattern: "cfg.ts" })),
    fxResult("g1"),
  ];
}

/** 把 fold 装成"按这份日志折叠出的可信台账"（等价于真注册表增量折完之后的当前态）。 */
function foldOf(log: readonly SessionEvent[]): (session: unknown) => unknown {
  return () => foldLedger(log);
}

function denyOf(ctx: MockCtx, exec: unknown): string | undefined {
  const fn = ctx.guardInstalled?.fn;
  // 守卫没装上时可选链会恒回 undefined——那恰好等于「放行」，比较类断言会在空洞里通过。
  assert.ok(fn !== undefined, "guard 未安装：这条用例的结论没有测到判定链");
  return fn(exec as never);
}

const INDETERMINATE = MESSAGES.zh.indeterminate;
const NO_FIXTURE_SCAN = "投影主路径不触碰夹具读法";
const HANDLE_READ = "读数走 handle.stateOf";

/** 不可判定态的首拒给行动清单，重试同一目标才转交互确认；两次都不得读取已弃用的会话事件。 */
function retryIndeterminateOf(
  ctx: MockCtx,
  makeExec: () => unknown,
  scans: { value: number },
): string {
  const first = denyOf(ctx, makeExec());
  assert.ok(typeof first === "string" && first !== INDETERMINATE, "首拒先给行动清单");
  const second = denyOf(ctx, makeExec());
  assert.equal(second, INDETERMINATE, "重试后转交互式确认");
  assert.equal(scans.value, 0, "已弃用的会话事件读取一次都不发生");
  return second;
}

describe("w5 投影注册与降级", () => {
  it("注册表在位 → 注册本包单元（同一个对象引用）", () => {
    const ctx = createMockCtx();
    applyPlugin(ctx);
    assert.equal(ctx.projections.registered.length, 1);
    assert.equal(ctx.projections.registered[0], toolLedgerProjection, "注册的必须是那个单元本身");
  });

  it("注册表缺席 → 从不注册，取证不可判定且不读取会话事件夹具", () => {
    const ctx = createMockCtx({ provideProjections: false });
    applyPlugin(ctx);
    assert.deepEqual(ctx.projections.registered, []);
    const scans = { value: 0 };
    retryIndeterminateOf(ctx, () => guardExec("s1", evidenceLog(), scans), scans);
    assert.equal(ctx.projections.handleReads.length, 0, "读口从未装上 ⇒ 从不走 handle.stateOf");
  });
});

describe("w5 投影路径（唯一事件台账来源）", () => {
  it("取证齐备：放行且一次都不读会话事件夹具", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    const scans = { value: 0 };
    const projected = denyOf(ctx, guardExec("s-proj", log, scans));
    assert.equal(projected, undefined, "可信台账齐备 ⇒ 放行");
    assert.equal(scans.value, 0, NO_FIXTURE_SCAN);
    assert.equal(ctx.projections.handleReads.length, 1, HANDLE_READ);
  });

  it("零证据：可信空台账拒（缺项清单），且不读会话事件夹具", async () => {
    const log: SessionEvent[] = [];
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    const scans = { value: 0 };
    const projected = denyOf(ctx, guardExec("s-zero", log, scans));
    assert.ok(typeof projected === "string", "零证据必拒");
    assert.notEqual(projected, INDETERMINATE, "可信空台账不是不可判定");
    assert.equal(scans.value, 0);
  });

  it("会话状态被投影读回来（stateOf 收到的是本调用的那个 session 面）", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    const exec = guardExec("s-key", log, { value: 0 }) as { agent: { session: unknown } };
    denyOf(ctx, exec);
    assert.equal(ctx.projections.handleReads.at(-1), exec.agent.session);
  });
});

/** 不可采信侧的共同断言：证据不可判定（交交互确认）、不读任何会话事件夹具。 */
async function assertIndeterminate(
  makeState: ((log: readonly SessionEvent[]) => unknown) | undefined,
): Promise<{ projected: string | undefined; scans: { value: number } }> {
  const log = evidenceLog();
  const ctx = createMockCtx();
  applyPlugin(ctx);
  ctx.projections.fold.value = makeState === undefined ? undefined : () => makeState(log);
  await settle();
  const scans = { value: 0 };
  const projected = retryIndeterminateOf(ctx, () => guardExec("s-proj", log, scans), scans);
  return { projected, scans };
}

describe("w5 不可采信的状态一律证据不可判定", () => {
  it("stateOf 交回 undefined（key 未落地）⇒ 不可判定", async () => {
    assert.equal(asLedger(undefined), undefined, "注册表没这一项 ⇒ 没有可信台账");
    await assertIndeterminate(undefined);
  });

  it("回填形状不符（宿主漂移/坏缓存）⇒ 不可判定", async () => {
    assert.equal(asLedger({ calls: "nope" }), undefined, "坏形状不可采信");
    assert.deepEqual(asLedger(foldLedger([]))?.calls, [], "空台账才是可信的零证据");
    await assertIndeterminate(() => ({ calls: "nope" }));
  });

  it("台账被窗口或跳号作废（dropped）⇒ 不可判定", async () => {
    const trusted = asLedger(foldLedger(evidenceLog()));
    assert.notEqual(trusted, undefined, "未作废的台账本来可信（本用例的对照组）");
    assert.equal(
      asLedger({ ...foldLedger([]), dropped: true }),
      undefined,
      "dropped ⇒ 不作废的读法不适用",
    );
    await assertIndeterminate((log) => ({ ...foldLedger(log), dropped: true }));
  });

  it("可信台账不会被上述门挡掉（自检）", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    const scans = { value: 0 };
    denyOf(ctx, guardExec("s-ok", log, scans));
    assert.equal(scans.value, 0);
    assert.notEqual(asLedger(foldLedger(log)), undefined);
  });
});

describe("w5 注册与卸载", () => {
  it("等待后按 handle 读，不再走已弃用的注册表 stateOf", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    const scans = { value: 0 };
    const projected = denyOf(ctx, guardExec("s-handle", log, scans));
    assert.equal(projected, undefined, "取证齐备 ⇒ 放行");
    assert.equal(scans.value, 0, "handle 读口可用时不该回退扫描");
    assert.equal(ctx.projections.handleReads.length, 1, HANDLE_READ);
  });

  it("交回**可调用**的 handle 仍按新协议读（分流看形状，不看可调用性，#123）", async () => {
    const log = evidenceLog();
    const handleReads: unknown[] = [];
    const fold: { value: ((session: unknown) => unknown) | undefined } = { value: undefined };
    // 宿主今天交回的 handle 是对象，旧协议那份是函数；这里喂一份「函数 + 两个方法」的合成值，
    // 钉住分流只按形状判。判据反过来（先 isDisposer，或 handle 判据要求非函数）时，这份值会
    // 被当 disposer，读口落到注册表上已弃用的 stateOf(session, key)。
    const callableHandle = Object.assign(
      (): never => {
        throw new TypeError("旧协议的 disposer 不该被调用");
      },
      {
        stateOf: (session: unknown): unknown => {
          handleReads.push(session);
          return fold.value?.(session);
        },
        dispose: (): void => undefined,
      },
    );
    const ctx = createMockCtx({ rawResult: callableHandle });
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    fold.value = ctx.projections.fold.value;
    await settle();
    const scans = { value: 0 };
    const projected = denyOf(ctx, guardExec("s-callable", log, scans));
    assert.equal(projected, undefined, "取证齐备 ⇒ 放行");
    assert.equal(scans.value, 0, "handle 读口可用时不该回退扫描");
    assert.equal(handleReads.length, 1, HANDLE_READ);
  });

  it("注册拒绝 ⇒ 不发布读口，取证不可判定", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx({ outcome: "reject" });
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    const scans = { value: 0 };
    retryIndeterminateOf(ctx, () => guardExec("s-reject", log, scans), scans);
    assert.equal(ctx.projections.handleReads.length, 0, "失效的读口一条都不许发布");
  });

  // 三种形状各挡一格：不是对象、缺 stateOf、缺 dispose。判据是"一份失效读口都不许发布"，
  // 而不是"抛没抛"——静默发布出去的读者比抛错更难查。
  it.each([
    ["不是对象", 42],
    ["缺 stateOf", {}],
    ["缺 dispose", { stateOf: (): number => 0 }],
  ] as const)("注册交回第三种形状（%s）⇒ 不发布读口，取证不可判定", async (_label, raw) => {
    const ctx = createMockCtx({ rawResult: raw });
    applyPlugin(ctx);
    await settle();
    const scans = { value: 0 };
    retryIndeterminateOf(ctx, () => guardExec("s-weird", evidenceLog(), scans), scans);
    assert.equal(ctx.projections.handleReads.length, 0, "不该走 handle");
  });

  it("卸载先撤对外读口再释放；释放后不再参与判定", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = foldOf(log);
    await settle();
    denyOf(ctx, guardExec("s-pre", log, { value: 0 }));
    assert.equal(ctx.projections.handleReads.length, 1, "卸载前走 handle");
    // 只撤这一条读取接口的 effect：整包卸载会把 guard 一起摘掉，那样"回到扫描"就无从观察。
    // 按标签定位，不靠"最后一个 effect 恰好是它"——新增一条 effect 就会撤错对象。
    const readFaceIndex = ctx.effectLabels.indexOf("danger-guard: tool-ledger reader");
    assert.ok(readFaceIndex !== -1, "读面必须挂了一条带标签的 effect 才有卸载可言");
    const disposeReadFace = ctx.effects[readFaceIndex];
    assert.ok(disposeReadFace !== undefined);
    disposeReadFace();
    assert.equal(ctx.projections.released, 1, "这一次注册被释放");
    const after = { value: 0 };
    retryIndeterminateOf(ctx, () => guardExec("s-post", log, after), after);
    assert.equal(ctx.projections.handleReads.length, 1, "卸载后不再走投影读口");
  });

  it("注入回调把注册交回成 thenable：读口随回调兑现就位，不是后台挂上", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    const [setup] = ctx.injectionResults;
    assert.equal(
      typeof (setup as { then?: unknown } | undefined)?.then,
      "function",
      "回调必须把这次注册交回给宿主——cordis 按子 fiber 的 setup 屏障等待它",
    );
    ctx.projections.fold.value = foldOf(log);
    // 兑现之前注册还在飞：这一格钉的是「读口不是提前发布的」，也是 `void` 写法回潮时唯一的红点。
    const early = { value: 0 };
    retryIndeterminateOf(ctx, () => guardExec("s-early", log, early), early);
    assert.equal(ctx.projections.handleReads.length, 0, "注册未兑现前不许走投影读口");
    await setup;
    const late = { value: 0 };
    denyOf(ctx, guardExec("s-late", log, late));
    assert.equal(ctx.projections.handleReads.length, 1, "兑现后走投影读口");
    assert.equal(late.value, 0, "兑现后不再扫全量日志");
  });

  it("读口内部抛错 ⇒ 交回无台账并取证不可判定，异常不冒进判定链", async () => {
    const log = evidenceLog();
    const ctx = createMockCtx();
    applyPlugin(ctx);
    ctx.projections.fold.value = () => {
      throw new Error("stateOf boom");
    };
    await settle();
    const scans = { value: 0 };
    const verdict = retryIndeterminateOf(ctx, () => guardExec("s-throw", log, scans), scans);
    assert.equal(verdict, INDETERMINATE);
  });

  it("卸载 disposer 幂等，释放拒绝不逃出卸载链路", async () => {
    let disposed = 0;
    const ctx = createMockCtx({
      rawResult: {
        stateOf: (): unknown => undefined,
        dispose: (): Promise<void> => {
          disposed += 1;
          return Promise.reject(new Error("dispose boom"));
        },
      },
    });
    applyPlugin(ctx);
    await settle();
    const readFaceIndex = ctx.effectLabels.indexOf("danger-guard: tool-ledger reader");
    assert.ok(readFaceIndex !== -1, "读面必须挂了一条带标签的 effect");
    const disposeReadFace = ctx.effects[readFaceIndex];
    assert.ok(disposeReadFace !== undefined);
    disposeReadFace();
    disposeReadFace();
    await settle();
    assert.equal(disposed, 1, "重复调用不能二次释放");
  });

  it("卸载收尾注册失败 ⇒ 撤下读口并释放", async () => {
    let released = 0;
    let reader: ((session: unknown) => unknown) | undefined;
    const registry: ProjectionsRegistry = {
      register: () =>
        Promise.resolve({
          stateOf: (): unknown => undefined,
          dispose: (): void => {
            released += 1;
          },
        }),
    };
    const face: LedgerReadFace = {
      publish: (value) => {
        reader = value;
      },
      effect: () => {
        throw new Error("effect boom");
      },
    };
    await mountLedgerReader(registry, face);
    assert.equal(reader, undefined, "收尾没挂上时读口必须撤下");
    assert.equal(released, 1, "读口已发布时，收尾注册失败也要释放注册");
  });
});
