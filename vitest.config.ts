import path from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";
import { parseAst } from "rolldown/parseAst";
import { definePackageConfig } from "@jayyuen66/dsh-plugin-shared/config/vitest.base";
import { viteDecorators } from "@jayyuen66/dsh-plugin-shared/lib/decorator-lowering";

// 装饰器降级要一枚 tsc（同 build-host.mjs）。入口在本仓解析后注入。
const tscEntry = path.join(
  path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

/** 装饰器门槛用的解析器：注入本仓的 rolldown parseAst（shared 不声明 rolldown 依赖）。 */
const parseSource = (code: string, id: string): ReturnType<typeof parseAst> =>
  parseAst(code, { lang: "ts" }, id);

/** POSIX 权限语义（chmod 000 后读不动）只在非 win32、非 root 时成立。 */
const POSIX_PERMISSION_SUITE = process.platform !== "win32" && process.getuid?.() !== 0;

// 公共配置（test.include / environment / testTimeout / provider / exclude / reporter /
// reportsDirectory）在 shared/config/vitest.base.ts 唯一来源；四项 100% 由 gates 的 coverage 门判。这里只留本包差异。
// ⚠ `test` 块是**浅合并**（base 里 `{ ...baseTest, ...test }` 整块展开）：本包的 setupFiles
// 会整体替换公共层同名键。约束随之而来——公共层若将来新增 setupFiles（全局 mock、env 注入），
// 必须同步把那份名单并进这里，不能指望自动追加。
const sharedConfig: unknown = createRequire(import.meta.url)(
  "@jayyuen66/dsh-plugin-shared/config/vitest.base",
);
const rawExcludes: unknown =
  typeof sharedConfig === "object" && sharedConfig !== null
    ? Reflect.get(sharedConfig, "COVERAGE_EXCLUDES")
    : undefined;
const COVERAGE_EXCLUDES: readonly string[] | undefined =
  Array.isArray(rawExcludes) &&
  rawExcludes.every((item): item is string => typeof item === "string")
    ? rawExcludes
    : undefined;

const base = definePackageConfig({
  coverageInclude: ["host.ts", "settings-host.ts", "lib/**/*.ts"],
  // 公共排除表从 shared 取：
  // `lib/fix.ts` / `lib/stats-shape.ts` 是纯类型模块，仍保留在目标集里（0/0 合法）；
  // 若从报告里排掉，门禁会按“缺少目标源码”判 no-evidence，而不是当成免检。
  ...(COVERAGE_EXCLUDES === undefined ? {} : { coverage: { exclude: [...COVERAGE_EXCLUDES] } }),
  test: {
    setupFiles: ["test/setup-logs.ts"],
    // 平台条件只在配置层表达：win32 的 chmod 只翻只读位（读权限仍在），root 无视权限位，
    // 两处都会让「读失败 ⇒ false」的断言失真，所以那类用例整目录不收集。
    ...(POSIX_PERMISSION_SUITE ? {} : { exclude: ["test/platform/posix/**"] }),
  },
});

// ⚠ 装饰器预转换必须**合并**进去而不是当成 `definePackageConfig` 的一个入参：那个工厂只读
// `coverageInclude` 与 `test` 两个键，多传的顶层键会被**静默丢掉**（实测：传进去之后测试
// 依旧报 `SyntaxError: Invalid or unexpected token`）。
//
// 为什么非有它不可：官方 Typert Remote 只能用标准装饰器声明，而流水线的解析器（oxc）不降级它 ——
// 少了这一步，测试**连文件都加载不了**。为什么是 spawn `tsc` 而不是进程内转换（本仓 TS 7 的
// JS 面上没有转换 API）：理由全在 shared/lib/decorator-lowering.ts 的文件头。
export default defineConfig({
  ...base,
  plugins: [...(base.plugins ?? []), viteDecorators({ tscEntry, parseAst: parseSource })],
});
