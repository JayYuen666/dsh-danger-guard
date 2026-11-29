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

// 公共配置（test.include / environment / testTimeout / provider / exclude / reporter /
// reportsDirectory / 四项 100% 阈值）在 shared/config/vitest.base.ts 唯一来源；这里只留本包差异。
// ⚠ `test` 块是**浅合并**（base 里 `{ ...baseTest, ...test }` 整块展开）：本包的 setupFiles
// 会整体替换公共层同名键。约束随之而来——公共层若将来新增 setupFiles（全局 mock、env 注入），
// 必须同步把那份名单并进这里，不能指望自动追加。
const base = definePackageConfig({
  coverageInclude: ["host.ts", "settings-host.ts", "lib/**/*.ts"],
  coverage: {
    // 共享层默认排除表是**整块替换**的（工厂里的 spread 是浅合并），所以这里要连它一起抄；
    // 末尾两枚是**只有类型**的零依赖叶子模块（没有任何可执行语句），v8 的 include 会把它们
    // 列成 0%，而它们本来就不该有运行期覆盖。
    exclude: [
      "test/**",
      "node_modules/**",
      "**/test/**",
      "**/node_modules/**",
      "build-client*",
      "client.js",
      "agents/**",
      "scripts/**",
      "**/*.d.ts",
      "**/*.d.mts",
      "lib/fix.ts",
      "lib/stats-shape.ts",
    ],
  },
  test: {
    setupFiles: ["test/setup-logs.ts"],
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
