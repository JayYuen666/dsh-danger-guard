// lib/projection-reader.ts —— 会话投影的 handle 挂载：等待注册结果、发布读口、卸载释放。
//
// 官方 `sessionProjections.register` 在 0.3 线返回可等待的 handle（`stateOf(session)` +
// `dispose()`）；注册表级双参 `stateOf(session, key)` 已标记弃用，不再作为兼容读口。
// 注册可能异步失败，所以必须先等 ready 再发布读口；失败时按"没有可信台账"交证据不可判定。

import { asLedger, toolLedgerProjection } from "./tool-ledger.ts";
import { isProjectionHandle } from "@jayyuen66/dsh-plugin-shared/tool";

/**
 * `ctx.sessionProjections` 的本包读取接口。`stateOf` 的第一参按 `unknown` 收（官方钉名义类
 * `Session`，替身会话永远满足不了）；`register` 的返回域按 `unknown` 收，形状在 await 后判别。
 */
export interface ProjectionsRegistry {
  register: (definition: typeof toolLedgerProjection) => unknown;
}

/** 挂载这一段要的外部动作：发布/撤下读口，以及注册一条随插件卸载的收尾。 */
export interface LedgerReadFace {
  /** 传 `undefined` 表示撤下读口（卸载时的第一步）。 */
  readonly publish: (reader: ((session: unknown) => unknown) | undefined) => void;
  /** 注册一条随插件卸载的收尾；收尾可以异步（handle 的释放是异步的）。 */
  readonly effect: (factory: () => () => void) => unknown;
}

/**
 * 注册投影并把可信读口发布出去。
 *
 * 发布时机：**注册成功之后**。宿主的注册可能异步失败，那时先发布出去的读者会永远读到
 * `undefined`，闸门却以为自己有台账；注册失败与注册表缺席同档——证据不可判定，交交互确认。
 *
 * 卸载顺序：先撤对外读口、再释放这次注册。handle 释放后仍可读，留着它等于让
 * 已卸载的插件继续参与判定。
 *
 * @param registry 宿主注入的投影注册表
 * @param face 发布读口与挂卸载收尾的两个动作
 */
export async function mountLedgerReader(
  registry: ProjectionsRegistry,
  face: LedgerReadFace,
): Promise<void> {
  let ready: unknown;
  try {
    const pending = registry.register(toolLedgerProjection);
    ready = isProjectionHandle(pending) ? pending : await pending;
  } catch (error) {
    console.warn(
      `[danger-guard] sessionProjections register failed, evidence unavailable: ${String(error)}`,
    );
    return;
  }
  if (!isProjectionHandle(ready)) {
    console.warn(
      "[danger-guard] sessionProjections.register returned a non-handle value, evidence unavailable",
    );
    return;
  }
  const handle = ready;
  const read = (session: unknown): unknown => handle.stateOf(session);
  const release = (): void => {
    void (async () => {
      try {
        await handle.dispose();
      } catch (error) {
        // gates-allow: 释放失败只记 warn；卸载链路不能因一次 dispose 抛错中断
        console.warn(`[danger-guard] sessionProjections dispose failed: ${String(error)}`);
      }
    })();
  };
  // 读口本身也要兜底：宿主 `stateOf` 抛错时交回"没有可信台账" ⇒ 证据不可判定，
  // 而不是把异常冒进同步判定链。
  face.publish((session) => {
    try {
      return asLedger(read(session));
    } catch (error) {
      console.warn(
        `[danger-guard] sessionProjections stateOf threw, evidence unavailable: ${String(error)}`,
      );
      return asLedger(undefined);
    }
  });
  try {
    face.effect(() => {
      // 一次性闸门：宿主重复调用 disposer 时不能二次撤口/二次释放。
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        try {
          face.publish(undefined);
        } finally {
          release();
        }
      };
    });
  } catch (error) {
    // 卸载收尾没挂上：读口已经发布，必须自己撤下并释放，否则插件卸载后仍参与判定。
    face.publish(undefined);
    release();
    // gates-allow: 注册失败已撤下读口并释放，只记 warn；不能把异常抛给装载器
    console.warn(
      `[danger-guard] sessionProjections effect registration failed, reader withdrawn: ${String(error)}`,
    );
  }
}
