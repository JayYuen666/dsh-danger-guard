// lib/read-gate.ts —— 原生/MCP 读取面的密钥读取闸：目标命中 `secretRead` 后，按**同一张
// 四档表**决定 allow / ask / deny，而不是让写类的密钥闸替读取面做无条件的硬拒。
//
// 为什么单列：读取面与编辑面共享 `isSecretPath` 的词表，但处置不同——编辑面「碰凭据路径」
// 本身就是写风险，任何档都拒；读取面在完全权限档按用户选择放行、在可询问档问一次、
// 在问不了的档才降级成拒。把这段放在 host 的 `secretJudgeOf` 里会让「写闸」与「读闸」
// 两套语义纠缠，且 host.ts 的行数预算已经见底。
//
// 目标提取留在调用方（`readToolTargetsOf`）：本模块不猜工具名，只对已经确认是读取面的
// 目标清单判。读取面之外的调用不会走到这里。

import { isSecretPath } from "./danger-rules.ts";
import type { EditDangerOptions } from "./danger-rules.ts";
import { targetAskRequestOf } from "./confirm.ts";
import type { AskRequest } from "./confirm.ts";
import { decideRule } from "./mode-policy.ts";
import type { PolicyFacts, RuleVerdict } from "./mode-policy.ts";
import { policyDenyText } from "./policy-deny.ts";
import type { DangerGuardMessages } from "./messages.ts";

/** 一次读取面密钥判定的结果：`allow` 不返回本结构，只有 ask / deny 需要文案与目标。 */
export interface ReadSecretDecision {
  /** 四档表给出的实际处置；本结构只会携带 ask / deny 两档。 */
  readonly verdict: Exclude<RuleVerdict, "allow">;
  /** 命中的目标（上报签名与审批请求的 `command` 位共用它）。 */
  readonly target: string;
  /** 回给模型的完整拒绝理由；ask 档宿主用 `ask.reason`，这里不重复使用。 */
  readonly reason: string;
  /** ask 档的审批请求；deny 档为 `undefined`。 */
  readonly ask: AskRequest | undefined;
}

/**
 * 在读取目标清单里找第一枚凭据路径，并按 `secretRead` 的四档表求处置。
 *
 * `allow` 档（完全权限且问不了、或自动审查）交回 `undefined`：调用方据此继续让读取执行。
 * 命中但判定为 `allow` 不产生审批/拒绝文案，也不在这里记统计——那是调用方的事。
 *
 * @param targets 已由 `readToolTargetsOf` 提取的读取目标（相对形按 `opts.cwd` 归一）。
 * @param facts 当前会话的档位事实（模式 / 能否询问 / 是否自动审查）。
 * @param messages 当次语言的文案表。
 * @param opts 与写类密钥闸同一份词表配置（额外模式、cwd、宿主解析形）。
 * @returns ask / deny 的完整决定；无凭据目标或 allow 档为 `undefined`。
 */
export function readSecretDecisionOf(
  targets: readonly string[],
  facts: PolicyFacts,
  messages: DangerGuardMessages,
  opts?: EditDangerOptions,
): ReadSecretDecision | undefined {
  let target: string | undefined;
  for (const candidate of targets) {
    if (isSecretPath(candidate, opts)) {
      target = candidate;
      break;
    }
  }
  let decision: ReadSecretDecision | undefined;
  if (target !== undefined) {
    const verdict = decideRule(facts, "secretRead");
    if (verdict !== "allow") {
      decision = {
        verdict,
        target,
        reason: policyDenyText({ key: "secretRead", fix: undefined, facts, messages }),
        ask:
          verdict === "ask" ? targetAskRequestOf("secretRead", target, facts, messages) : undefined,
      };
    }
  }
  return decision;
}
