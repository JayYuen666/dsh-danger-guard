// test/platform/posix/self-write-proof-perms.test.ts —— POSIX 权限成因的读失败。
//
// 从 test/self-write-proof.test.ts 拆出的单条用例：chmod 000 之后「文件还在但读不动」
// 只在 POSIX 且非 root 时成立——win32 的 chmod 只翻只读位，root 无视权限位，两处都会把
// 「读失败 ⇒ false」这条断言变成恒真。平台条件只由 vitest.config.ts 的 test.exclude 表达。
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { selfWritesStillPresent } from "../../../lib/self-write-proof.ts";

const dirs: string[] = [];

/** 建一个临时目录，测试结束统一删除。 */
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dsh-self-proof-"));
  dirs.push(dir);
  return dir;
}

describe("selfWritesStillPresent：POSIX 权限剥除后的读失败", () => {
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("普通文件但读不动（权限被剥）⇒ false，读异常不外冒", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "locked.txt");
    await writeFile(file, "before needle after\n");
    await chmod(file, 0o000);
    try {
      expect(selfWritesStillPresent(file, "needle")).toBe(false);
    } finally {
      // 恢复读位：留给下一次跑的清理方一个可读的文件，而不是 000 的残留。
      await chmod(file, 0o600);
    }
  });
});
