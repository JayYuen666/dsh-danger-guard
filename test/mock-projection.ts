// 测试替身：把夹具会话的 `events` 读法折成投影 handle 交回，模拟官方 sessionProjections 的
// handle 协议（`stateOf(session)` + `dispose()`）。生产代码不读取夹具字段，只走注册表契约。
import { scanToolEvents } from "@jayyuen66/dsh-plugin-shared/tool";
import type { SessionEvent } from "@jayyuen66/dsh-plugin-shared/tool";
import type { ToolLedger } from "../lib/tool-ledger.ts";

function fixtureEventsOf(session: unknown): readonly SessionEvent[] | undefined {
  const reader =
    typeof session === "object" && session !== null && "events" in session
      ? (session as { events?: unknown }).events
      : undefined;
  const value: unknown =
    typeof reader === "function" ? Reflect.apply(reader, session, []) : undefined;
  return Array.isArray(value) ? (value as SessionEvent[]) : undefined;
}

function ledgerOfEvents(events: readonly SessionEvent[]): ToolLedger {
  const { calls, results } = scanToolEvents(events);
  return {
    calls: calls.map((call) => ({
      name: call.name,
      callId: call.callId ?? null,
      arguments: call.arguments,
      badArguments: call.badArguments,
      seq: call.seq,
    })),
    results: results.map((result) => ({
      callId: result.callId,
      isError: result.isError,
      seq: result.seq,
    })),
    length: events.length,
    dropped: false,
  };
}

export function mockProjectionsRegistry(): {
  register: () => {
    stateOf: (session: unknown) => unknown;
    dispose: () => Promise<void>;
  };
} {
  return {
    register: () => ({
      stateOf: (session: unknown): unknown => {
        const events = fixtureEventsOf(session);
        return events === undefined ? undefined : ledgerOfEvents(events);
      },
      dispose: () => Promise.resolve(),
    }),
  };
}
