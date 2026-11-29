/**
 * 等价用例（投影的验收内容，danger-guard 侧）：同一个事件数组分别喂
 *   - 旧读法：shared `scanToolEvents`（host.ts 迁移前唯一的取数口），与
 *   - 新读法：投影折叠（test/ledger-fold.ts 沿单元的 `init`/`apply` 驱动，与官方 drive
 *     同一条路）+ 读侧换算（callsOf / resultsOf）。
 * 断言两张台账在判定消费的字段上逐值相等（判定侧因此不必区分两条读法）。夹具的 seq 递增器保证
 * 「事件位 = 数组下标」，那正是官方 `seq = log.length` 连号契约下的同一个值。
 */

import { beforeEach, describe, it } from "vitest";
import assert from "node:assert/strict";
import { scanToolEvents, type SessionEvent } from "@jayyuen66/dsh-plugin-shared/tool";
import {
  LEDGER_KEY,
  asLedger,
  callsOf,
  resultsOf,
  toolLedgerProjection,
} from "../lib/tool-ledger.ts";
import type { LedgerCallRow, LedgerResultRow, ToolLedger } from "../lib/tool-ledger.ts";
import { foldLedger, INIT_PLACEHOLDER } from "./ledger-fold.ts";
import { badEvent, call, ptcCall, ptcSettle, unrelated, result } from "./fixtures/events.ts";

/** 单张台账的行数上限。写数字而不是引常量：下面那组窗口用例的价值就是把 2000 这档闸门
 *  钉住（超一行即作废、刚好一行不作废），lib 侧改窗口必须让这些用例一起红。 */
const LEDGER_WINDOW = 2000;

/** 一行缺 callId 的结算行（results 侧坏水位/行序用例的原料）。 */
const resultRowAt = (seq: number): LedgerResultRow => ({
  callId: null,
  isError: false,
  seq,
});

/** 一行缺 callId 的调用行（坏水位/行序用例的原料；seq 是唯一的可变位）。 */
const callRowAt = (seq: number): LedgerCallRow => ({
  name: "read",
  callId: null,
  arguments: {},
  badArguments: false,
  seq,
});

// 事件先攒进本模块的数组，再由用例一次喂两条读法（seq 递增与 `brand` 标记都由夹具补）。
const collected: SessionEvent[] = [];

/** 与 fixtures/events.ts 的 seq 归零同一条纪律：残留事件会和新事件撞事件位，
 *  把一处失败放大成连环红。每个顶层 describe 各挂一次（钩子不能直接挂在文件根上）。 */
const resetCollected = (): void => {
  collected.length = 0;
};

/** JSON 往返：持久缓存那一层的真实路径。 */
function jsonRoundTrip(value: unknown): unknown {
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- 判据要的正是 JSON 语义：undefined 键在 stringify 时整枚消失
  return JSON.parse(JSON.stringify(value));
}

/** `read` 调用的**原始 arguments JSON 串**（官方 `tool/call.arguments` 是模型产出的字符串，
 *  不是对象）：十处日志夹具共用同一枚目标文件，散着写改一处就漏。期望值一侧写的是
 *  对象形状（`{ file_path: "/a/b.ts" }`），两者不互引 ⇒ 断言不是同值复读。 */
const READ_ARGUMENTS_JSON = '{"file_path":"/a/b.ts"}';

function pendingEvents(): SessionEvent[] {
  return collected.splice(0);
}
function push(...evs: SessionEvent[]): void {
  collected.push(...evs);
}

/** 两侧对照：折叠台账必须与全量扫描一字不差。交回折叠出来的可信台账，用例再各自钉
 *  「这一串事件本该折出哪几行」——两条读法同源（都走 shared `toolEventRowsOf`），只比
 *  两侧同值证明不了字段读对了，所以每条用例都另写一份字面期望值。 */
function assertSameLedger(): ToolLedger {
  const evs = pendingEvents();
  const scanned = scanToolEvents(evs);
  const state = foldLedger(evs);
  const usable = asLedger(state);
  assert.ok(usable !== undefined, "本用例的日志是完整折叠的，不该作废");
  assert.deepEqual(callsOf(usable), scanned.calls);
  // 结果侧只比本包保留的三位：shared 记录随宿主能力增加的诊断字段（失败身份等）
  // 不进投影状态（理由见 `ResultLedgerRow`），拿整条记录比会把「没消费」误判成漂移。
  assert.deepEqual(
    resultsOf(usable),
    scanned.results.map(({ callId, isError, seq }) => ({ callId, isError, seq })),
  );
  assert.equal(usable.length, evs.length, "logSeq 基准 = 全量扫描的 evs.length");
  return usable;
}

describe("投影台账 ≡ scanToolEvents", () => {
  beforeEach(resetCollected);

  it("空日志：两张表都空，logSeq 为 0", () => {
    const state = foldLedger([]);
    // 初态按字面写：这条钉的就是"空日志折出来长什么样"，拿实现算出来的值比即同义反复。
    assert.deepEqual(state, { calls: [], results: [], length: 0, dropped: false });
    assert.deepEqual(callsOf(state), []);
    assert.deepEqual(resultsOf(state), []);
  });

  it("read → result 成功配对", () => {
    push(call("c1", "read", READ_ARGUMENTS_JSON), result("c1"));
    const ledger = assertSameLedger();
    // 一行调用 + 一行结算，且 `seq` 就是事件位（0 与 1）。
    assert.deepEqual(ledger.calls, [
      {
        name: "read",
        callId: "c1",
        arguments: { file_path: "/a/b.ts" },
        badArguments: false,
        seq: 0,
      },
    ]);
    assert.deepEqual(ledger.results, [{ callId: "c1", isError: false, seq: 1 }]);
  });

  it("edit 成功后又有第二次 read（新鲜度形态）", () => {
    push(
      call("c1", "read", READ_ARGUMENTS_JSON),
      result("c1"),
      call("c2", "edit", '{"file_path":"/a/b.ts","old_text":"x","new_text":"y"}'),
      result("c2"),
      call("c3", "read", READ_ARGUMENTS_JSON),
      result("c3"),
    );
    const ledger = assertSameLedger();
    // 三行调用按事件位（0/2/4）留名，edit 那行带着 old_text/new_text（新鲜度判据要读它），
    // 三行结算各自挂在自己的事件位上（1/3/5）。
    assert.deepEqual(
      ledger.calls.map((row) => [row.callId, row.seq]),
      [
        ["c1", 0],
        ["c2", 2],
        ["c3", 4],
      ],
    );
    assert.deepEqual(ledger.calls[1]?.arguments, {
      file_path: "/a/b.ts",
      old_text: "x",
      new_text: "y",
    });
    assert.deepEqual(
      ledger.results.map((row) => [row.callId, row.seq]),
      [
        ["c1", 1],
        ["c2", 3],
        ["c3", 5],
      ],
    );
  });

  it("检索三形态（pattern 规则与 strict-relative 规则的 args 形状都进表）", () => {
    push(
      call("g1", "grep", '{"pattern":"b","path":"/a","include":"*.ts"}'),
      result("g1"),
      call("z1", "zg_search", '{"query":"b","root":"/a"}'),
      result("z1", true),
    );
    const ledger = assertSameLedger();
    // 两种规则的 args 形状各自原样进表（判据在 host 侧现读，台账不改写参数）。
    assert.deepEqual(ledger.calls, [
      {
        name: "grep",
        callId: "g1",
        arguments: { pattern: "b", path: "/a", include: "*.ts" },
        badArguments: false,
        seq: 0,
      },
      {
        name: "zg_search",
        callId: "z1",
        arguments: { query: "b", root: "/a" },
        badArguments: false,
        seq: 2,
      },
    ]);
    // 成败位同表留存：zg_search 那次是失败回填。
    assert.deepEqual(ledger.results, [
      { callId: "g1", isError: false, seq: 1 },
      { callId: "z1", isError: true, seq: 3 },
    ]);
  });

  it("失败的结果位（isError 两侧同读）", () => {
    push(call("c1", "read", READ_ARGUMENTS_JSON), result("c1", true));
    const ledger = assertSameLedger();
    // 失败不塌成"没有结果"：那一行仍在表里，且 isError 为真。
    assert.deepEqual(ledger.results, [{ callId: "c1", isError: true, seq: 1 }]);
    assert.deepEqual(ledger.calls, [
      {
        name: "read",
        callId: "c1",
        arguments: { file_path: "/a/b.ts" },
        badArguments: false,
        seq: 0,
      },
    ]);
  });

  it("子调用：PTC 的 start 记调用、dispatch 记成败", () => {
    push(
      ptcCall("s1", "read", { file_path: "/a/b.ts" }),
      ptcSettle("s1", "read", false),
      ptcCall("s2", "edit", { file_path: "/a/c.ts", new_text: "n" }),
      ptcSettle("s2", "edit", true),
    );
    const ledger = assertSameLedger();
    // 子调用的串联键是 subCallId（s1/s2），PTC 的 arguments 已是归一化对象 ⇒ badArguments 假。
    assert.deepEqual(ledger.calls, [
      {
        name: "read",
        callId: "s1",
        arguments: { file_path: "/a/b.ts" },
        badArguments: false,
        seq: 0,
      },
      {
        name: "edit",
        callId: "s2",
        arguments: { file_path: "/a/c.ts", new_text: "n" },
        badArguments: false,
        seq: 2,
      },
    ]);
    assert.deepEqual(ledger.results, [
      { callId: "s1", isError: false, seq: 1 },
      { callId: "s2", isError: true, seq: 3 },
    ]);
  });

  it("非工具事件与 str_replace_editor 混排（不进表的行也不占位丢序）", () => {
    push(
      unrelated(),
      call("c1", "read", READ_ARGUMENTS_JSON),
      unrelated(),
      call("c2", "str_replace_editor", '{"command":"view","path":"/a/b.ts"}'),
      result("c2"),
      unrelated(),
      result("c1"),
    );
    const ledger = assertSameLedger();
    // 三条 turn/start 只推长度、不出行；两张表都按事件位记序（乱序结算同形保留）。
    assert.deepEqual(ledger.calls, [
      {
        name: "read",
        callId: "c1",
        arguments: { file_path: "/a/b.ts" },
        badArguments: false,
        seq: 1,
      },
      {
        name: "str_replace_editor",
        callId: "c2",
        arguments: { command: "view", path: "/a/b.ts" },
        badArguments: false,
        seq: 3,
      },
    ]);
    assert.deepEqual(ledger.results, [
      { callId: "c2", isError: false, seq: 4 },
      { callId: "c1", isError: false, seq: 6 },
    ]);
    assert.equal(ledger.length, 7, "非记账事件照样占一位");
  });

  it("坏事件一律跳过；缺 name 的调用不出行，两侧读法仍逐字同值", () => {
    push(
      // 缺 name 的调用：name 是分桶键，官方又拦不住这种事件
      // （validateSessionEventData 自述不校验完整载荷），所以它必须在某处被滤掉。
      badEvent({ type: "tool/call", data: { arguments: "{}" } }),
      // name 是空串：同样算不可用（与缺字段同形）
      badEvent({ type: "tool/call", data: { name: "", callId: "c0" } }),
      // data 非对象
      badEvent({ type: "tool/call", data: "nope" }),
      // 未知事件类型
      badEvent({ type: "whatever", data: {} }),
      // arguments 非法 JSON：badArguments 为真
      call("c9", "read", "{not json"),
      // result 缺 message
      badEvent({ type: "tool/result", data: {} }),
    );
    // 这条**走 assertSameLedger**：shared 在读侧滤掉缺 name 的调用，本表写侧过同一道判据，
    // 两边都滤 ⇒ 折叠台账与全量扫描在这一类坏事件上仍然逐字同值（这才是要钉的不变式：
    // 判定侧不必区分两条读法）。0.1.2 之前 shared 不过滤、两侧会差两行，那时只能钉
    // 「折叠台账逐字相同」；shared 下限已钉在带这份过滤的版本上，装到更旧的版本时这条会直接红。
    // assertSameLedger 内的 `assert.ok` 已经钉住"完整折叠不该作废"——缺 name 的行若把
    // 整份台账判成作废，就是写侧 name 判据失守。
    const usable = assertSameLedger();
    // 只有一条 tool/call 出行：缺 name / 空 name / data 非对象 / 未知类型四条都整条丢弃，
    // 坏 JSON 参数仍出行（内容不可信但工具名可信，新鲜度判据仍要用它），badArguments 为真。
    assert.deepEqual(usable.calls, [
      { name: "read", callId: "c9", arguments: {}, badArguments: true, seq: 4 },
    ]);
    // 缺 message 的 result 现在整条不出行：没有配对键的结算无法归属，留成 null/成功行
    // 会被下游当成“已结算”（shared 读侧已改为丢弃；本表写侧也不写坏行）。
    assert.deepEqual(usable.results, []);
    // 被滤掉的事件照样占事件位：length 走的是 logSeq 基准，不能因为不出行就少走一位——
    // 否则宿主的"日志有没有长过台账"判断会整体偏移一位。
    assert.equal(usable.length, 6, "滤掉出行 ≠ 滤掉事件位");
    // 判定的实际输入（callsOf）与两条读法同形状，且这里只有那一行可读。
    assert.deepEqual(callsOf(usable), usable.calls);
  });

  it("无 callId 的极旧契约调用（扫描器记 callId=undefined，host 侧造 nc:<seq> 键）", () => {
    push(
      badEvent({ type: "tool/call", data: { name: "read", arguments: READ_ARGUMENTS_JSON } }),
      badEvent({ type: "tool/result", data: { message: { source: {}, content: [] } } }),
    );
    const ledger = assertSameLedger();
    // 状态把"没有 callId"写成 null（JSON 往返友好），读回 shared 记录时还原成 undefined，
    // 由调用方按 seq 造保守键——两头都钉住，免得某侧悄悄把 null 当真实串联键。
    assert.deepEqual(ledger.calls, [
      {
        name: "read",
        callId: null,
        arguments: { file_path: "/a/b.ts" },
        badArguments: false,
        seq: 0,
      },
    ]);
    assert.equal(callsOf(ledger)[0]?.callId, undefined, "读回侧交回 undefined 而不是 null/空串");
    // 结算的 source 没有 callId：没有配对键，整条不出行（不能写 null 冒充“已结算”）。
    assert.deepEqual(ledger.results, []);
  });

  it("长日志（1000 次读 + 结算）逐项同解", () => {
    const evs: SessionEvent[] = [];
    for (let index = 0; index < 1000; index += 1) {
      const id = `c${String(index)}`;
      evs.push(call(id, "read", `{"file_path":"/a/f${String(index)}.ts"}`), result(id));
    }
    push(...evs);
    const ledger = assertSameLedger();
    // 2000 行事件折成 1000 + 1000 行台账，仍在窗口内（不作废），且首末行的事件位对齐。
    assert.equal(ledger.dropped, false);
    assert.equal(ledger.calls.length, 1000);
    assert.equal(ledger.results.length, 1000);
    assert.deepEqual(ledger.calls[0], {
      name: "read",
      callId: "c0",
      arguments: { file_path: "/a/f0.ts" },
      badArguments: false,
      seq: 0,
    });
    assert.deepEqual(ledger.results.at(-1), { callId: "c999", isError: false, seq: 1999 });
  });
});

describe("采信门：什么时候不作废", () => {
  beforeEach(resetCollected);

  it("事件位跳号（折叠起点不在日志开头）⇒ 作废，读侧交回 undefined", () => {
    const gap = badEvent({
      type: "tool/call",
      data: { name: "read", arguments: "{}" },
      seq: 9,
    });
    const state = foldLedger([gap]);
    assert.equal(state.dropped, true);
    assert.equal(asLedger(state), undefined, "宁可不给答案，也不给一份缺前缀的台账");
    // 回退路径对同一串事件仍给出完整台账（"退回更保守读法"的具体含义）
    assert.equal(scanToolEvents([gap]).calls.length, 1);
  });

  it("作废是粘性的：后续事件只跟长度，不再维护表", () => {
    const gap = badEvent({
      type: "tool/call",
      data: { name: "read", arguments: "{}" },
      seq: 9,
    });
    // gap 之后夹具继续从 1 计数：跳号一旦发生，后面再干净的事件也不恢复台账
    const state = foldLedger([gap, call("c1", "read", READ_ARGUMENTS_JSON), result("c1")]);
    assert.equal(state.dropped, true);
    assert.deepEqual(state.calls, []);
    assert.equal(state.length, 10, "长度停在跳号那一位的后一格");
  });

  it(`台账超过窗口（${String(LEDGER_WINDOW)} 行）⇒ 作废而不是裁半给人看`, () => {
    const evs: SessionEvent[] = [];
    for (let index = 0; index <= LEDGER_WINDOW; index += 1) {
      evs.push(call(`k${String(index)}`, "read", READ_ARGUMENTS_JSON));
    }
    const state = foldLedger(evs);
    assert.equal(state.dropped, true);
    assert.deepEqual(state.calls, []);
    assert.equal(asLedger(state), undefined);
  });

  it("刚好等于窗口长度不作废（边界在窗口内仍采信）", () => {
    const calls: SessionEvent[] = [];
    for (let index = 0; index < LEDGER_WINDOW; index += 1) {
      calls.push(call(`k${String(index)}`, "read", READ_ARGUMENTS_JSON));
    }
    const state = foldLedger(calls);
    assert.equal(state.dropped, false);
    assert.equal(state.calls.length, LEDGER_WINDOW);
    // results 那半边同判据：各自独立封顶，都不越窗就不作废
    const settled = [...calls];
    for (let index = 0; index < LEDGER_WINDOW; index += 1) {
      settled.push(result(`k${String(index)}`));
    }
    const both = foldLedger(settled);
    assert.equal(both.dropped, false);
    assert.equal(both.results.length, LEDGER_WINDOW);
  });

  it("results 单表越窗同样作废", () => {
    const evs: SessionEvent[] = [];
    for (let index = 0; index <= LEDGER_WINDOW; index += 1) {
      evs.push(result(`r${String(index)}`));
    }
    assert.equal(foldLedger(evs).dropped, true);
  });
});

describe("stateOf 回填与单元形状", () => {
  beforeEach(resetCollected);

  it("json 往返后的状态仍被采信（持久缓存那条路）", () => {
    push(call("c1", "read", READ_ARGUMENTS_JSON), result("c1"));
    const state = foldLedger(pendingEvents());
    // 持久缓存那一层按 JSON 写到磁盘，这条用例钉的就是那条路。
    // oxlint-disable-next-line unicorn/prefer-structured-clone -- 判据要的正是 JSON 语义：undefined 键在 stringify 时整枚消失、structuredClone 会留着它 ⇒ 换成后者即测不到那一位，用例失去对象
    const restored = asLedger(JSON.parse(JSON.stringify(state)));
    assert.ok(restored !== undefined, "状态里没有 undefined 键可被 stringify 丢掉");
    assert.deepEqual(callsOf(restored), callsOf(state));
    assert.deepEqual(resultsOf(restored), resultsOf(state));
  });

  it("旧缓存的 result callId:null 在读侧丢弃（新行不再写 null，旧坏行也不能交给判定）", () => {
    const legacy: ToolLedger = {
      calls: [],
      results: [resultRowAt(0)],
      length: 1,
      dropped: false,
    };
    assert.deepEqual(resultsOf(legacy), []);
  });

  it("callId 为 null 的行经 JSON 往返仍是 null（哨兵位不会在 stringify 时整枚消失）", () => {
    const state = {
      calls: [callRowAt(0)],
      results: [],
      length: 1,
      dropped: false,
    };
    const restored = asLedger(jsonRoundTrip(state));
    assert.ok(restored !== undefined, "带 null callId 的行仍被采信");
    assert.equal(callsOf(restored)[0]?.callId, undefined, "读侧按记录契约把 null 折成 undefined");
  });

  it("坏回填值一律 undefined", () => {
    for (const bad of [
      undefined,
      null,
      "x",
      7,
      {},
      { calls: "no", results: [], length: 0, dropped: false },
    ]) {
      assert.equal(asLedger(bad), undefined);
    }
  });

  it("结构不变量：行序必须按 seq 严格升序、length 必须大于最大行内 seq（坏水位不得被采信）", () => {
    // host 把 length 当 logSeq 新鲜度基准、把"更靠后的行即更新的证据"当隐含前提——
    // 这两条被坏缓存破坏时判定会基于错位的水位，且不会退回全量扫描。
    const disordered = {
      calls: [callRowAt(1), callRowAt(0)],
      results: [],
      length: 2,
      dropped: false,
    };
    assert.equal(asLedger(disordered), undefined, "行序倒挂 ⇒ 不采信");
    const duplicate = {
      calls: [callRowAt(0), callRowAt(0)],
      results: [],
      length: 1,
      dropped: false,
    };
    assert.equal(asLedger(duplicate), undefined, "重复 seq 同样不采信");
    const shortLength = {
      calls: [callRowAt(0)],
      results: [],
      length: 1,
      dropped: false,
    };
    const staleLength = {
      calls: [callRowAt(3)],
      results: [],
      length: 3,
      dropped: false,
    };
    assert.equal(asLedger(staleLength), undefined, "length 不大于行内 seq ⇒ 水位错位，不采信");
    assert.ok(asLedger(shortLength) !== undefined, "合法形状（length > seq）仍采信");
    // results 一侧的三条同判据：行序、重复 seq、只由 results 越水位。
    assert.equal(
      asLedger({ calls: [], results: [resultRowAt(1), resultRowAt(0)], length: 2, dropped: false }),
      undefined,
      "results 行序倒挂 ⇒ 不采信",
    );
    assert.equal(
      asLedger({ calls: [], results: [resultRowAt(0), resultRowAt(0)], length: 1, dropped: false }),
      undefined,
      "results 重复 seq ⇒ 不采信",
    );
    assert.equal(
      asLedger({ calls: [], results: [resultRowAt(3)], length: 3, dropped: false }),
      undefined,
      "只有 results 越水位 ⇒ 不采信",
    );
    assert.ok(
      asLedger({ calls: [], results: [resultRowAt(2)], length: 3, dropped: false }) !== undefined,
      "results 的合法水位仍采信",
    );
  });

  it("重发送幂等：seq 已折过的同一事件再投一遍，行不重复追加（不提前撞窗口作废）", () => {
    const first = call("c1", "read", READ_ARGUMENTS_JSON);
    const settled = result("c1");
    const state = foldLedger([first, settled]);
    const replayed = toolLedgerProjection.apply(state, first);
    assert.deepEqual(replayed.calls, state.calls, "重放不追加第二份拷贝");
    assert.equal(replayed.length, state.length, "长度也不前移");
    // `tool/result` 的重放走同一分支：结算行同样不得重复追加。
    const replayedResult = toolLedgerProjection.apply(replayed, settled);
    assert.deepEqual(replayedResult.results, state.results, "结算行重放不追加");
    assert.equal(replayedResult.length, state.length, "结算行重放长度也不前移");
    // 重放后的状态仍过得了采信门（schema 的行序不变量不被重放破坏）。
    assert.ok(asLedger(replayedResult) !== undefined);
  });

  it("asLedger 按对象身份记忆化：同一份状态重复读取交回同一份解析结果", () => {
    // 守卫热路径上一趟判定会读多次水位/证据；投影态不可变，按身份缓存不改变语义。
    const value = {
      calls: [{ name: "read", callId: null, arguments: {}, badArguments: false, seq: 0 }],
      results: [],
      length: 1,
      dropped: false,
    };
    const first = asLedger(value);
    assert.ok(first !== undefined);
    assert.equal(asLedger(value), first, "同一对象同一结果（不做第二遍 safeParse）");
    assert.equal(asLedger("still-not-an-object"), undefined, "非对象输入照旧直接判");
  });

  it("行里的可选位在状态中是 null（不是缺席）", () => {
    push(badEvent({ type: "tool/call", data: { name: "read", arguments: "{}" } }));
    const state = foldLedger(pendingEvents());
    assert.equal(state.calls[0]?.callId, null);
    assert.equal(callsOf(state)[0]?.callId, undefined, "读回 shared 记录时还原成 undefined");
  });

  it("持久行的 name 为 null 或缺失 ⇒ 判为不可采信，回退全量扫描", () => {
    // 升级兼容：老用户磁盘上躺着 name: null 的行。判据交给 zod（name 现在必填串），
    // 整份台账作废、读侧交回 undefined，host 回退全量扫描 = 迁移前的行为——宁可多扫一次，
    // 也不能让一份形状对不上的旧表参与新鲜度判定。
    assert.equal(
      asLedger({
        calls: [{ name: null, callId: null, arguments: {}, badArguments: false, seq: 0 }],
        results: [],
        length: 1,
        dropped: false,
      }),
      undefined,
      "旧的 null 形状不得被当成可信台账",
    );
    // 缺席（键干脆没有）同样判不过：JSON 往返丢键与写 null 是两种坏法，都得被拦住。
    const missingKey = {
      calls: [{ callId: null, arguments: {}, badArguments: false, seq: 0 }],
      results: [],
      length: 1,
      dropped: false,
    };
    assert.equal(asLedger(missingKey), undefined);
    // 非字符串的 name（数字/对象）同样判不过——类型上被绕过时 zod 才是最后一道闸。
    for (const name of [7, {}, [], true]) {
      assert.equal(
        asLedger({
          calls: [{ name, callId: null, arguments: {}, badArguments: false, seq: 0 }],
          results: [],
          length: 1,
          dropped: false,
        }),
        undefined,
        `name=${JSON.stringify(name)} 不得被采信`,
      );
    }
  });

  it("注册键、stateVersion 与 host-only 形状", () => {
    assert.equal(toolLedgerProjection.key, LEDGER_KEY);
    assert.equal(
      toolLedgerProjection.stateVersion,
      2,
      "name 去 null 哨兵 = 状态字段变了，官方要求递增",
    );
    assert.equal("wire" in toolLedgerProjection, false, "host-only：不进客户端快照");
    const first = call("c1", "read", "{}");
    const stepped = toolLedgerProjection.apply(
      toolLedgerProjection.init(INIT_PLACEHOLDER, INIT_PLACEHOLDER),
      first,
    );
    // 期望值按字面写：折一条 read 调用之后该是哪一行、长度停在哪一格。与 lib 里那份
    // fold 同源比对不算证据——两个口一起错也不会红，所以这里
    // 直接钉形状本身（test/ledger-fold.ts 的等价用例逐条覆盖其余事件形态）。
    assert.deepEqual(stepped, {
      calls: [{ name: "read", callId: "c1", arguments: {}, badArguments: false, seq: 0 }],
      results: [],
      length: 1,
      dropped: false,
    });
  });
});
