// test/dist-size.test.ts —— 产物体积闸门。
//
// 为什么要有：`pnpm run check` 的顺序是 build 在 test 之前，所以这道门读到的是**当轮刚产出**
// 的产物，不是上一次遗留的。它挡的是「有人在构建切面里塞进大对象字面量或整段查表」这类回退——
// 它们不会让任何现有用例变红（体积不是行为），所以必须有一道单独的尺子。
//
// 预算怎么定的：以最近一次实测值为基线，按当轮增量的性质加余量一档——只加判据与文案时留百分之几，
// 预期的大改才留两位数；翻倍一定会顶穿。真需要突破时改这些常量并写明理由。
//
// 三枚运行期产物开 `minify: true`（裁决见下）。
//
// ⚠ 更正一条曾写在**这里**的错误结论（它的影响是让本包白白多背了几百 KB）：此前记的是
// "压缩后 `from "@jayyuen66/dsh-plugin-shared/tool"` 与 `from "@deepseek-ai/schemastery"`
// 两个说明符双双消失，于是两道外部化门禁会变成总是通过"。**实测否证**：那时看到的是
// `from"x"`（minify 去掉了空格）与 `from "x"` 的差异 ——说明符一直在，依赖照样外部化。
// 真正会被 minify 打瞎的是**带标识符的文本判据**（内联体的函数名会被 mangle，实测故意不外部化
// dsh-brand 时产物里 `brandNumber` 一次都查不到），所以那两道门禁已改成**结构性判据**：
// 看构建报告交回的 `inlinedModules` 清单里有没有依赖表的包（test/build-host.test.ts）。产物可读性不再是
// 一条门禁（谁也不会去读装载器吃的文件），体积与"依赖没被内联"各由一道真门禁盯着。
import { describe, it } from "vitest";
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const pkgDir = path.resolve(import.meta.dirname, "..");

/** 拦截半产物体积预算：实测 126,645 B → 取 128,000 B（约 1% 余量）。本次加余量来自
 *  apply_patch 的多目标解析与逐目标事实门（含 shared 解析器接线），属正常演进。
 *  余量按当轮增量的性质定：判据本体与守卫一类的改动只留百分之几，预期的大改才留两位数；
 *  翻倍一定会顶穿。逐轮「加了什么、实测多少」不写在这里——那是 CHANGELOG 与提交历史的
 *  对象，抄进测试文件只会变成一份无法校验、还会错号的流水账。
 *  顶穿时的处置：改这条常量并写明理由；先怀疑是不是某个切面塞进了大查表或字面量。
 *  2026-11 新增 find/xargs、MCP 文件工具与结构化拒绝，实测 130,631 B；取 132,000 B
 *  （约 1.4% 余量），仍按"判据本体只留百分之几"的规则。
 *  补齐 find/xargs 包装词、shell 体、xargs 密钥面与 secret 读取的选项附着后，实测
 *  133,680 B；取 135,000 B（约 1% 余量），理由同上。
 *  补 gh 新命令、版本化 Python / `interpreterCode`、Compose 删卷与 terraform destroy 别名后，
 *  实测 136,294 B；取 137,000 B（约 0.5% 余量）。这一轮是四族判据同时扩面，
 *  不是某个切面塞进大查表；再涨应先拆规则模块，而不是继续抬这条线。
 *  补 MCP 文件工具会话台账、`find -exec`/xargs 命令自带目标结算、shell 体密钥下钻后，
 *  实测 141,279 B；取 143,000 B（约 1% 余量）。本轮增量是三条独立判定链，
 *  不是大查表；`find-xargs` 已是拆分后的模块，继续拆会改变装配面，暂不按拆模块处理。
 *  把 shared 的 `/tool` 在宿主构建期内联后实测 144,694 B；取 146,000 B（约 0.9% 余量）。
 *  这一轮不是新增判据，而是运行期不再经 shared 的 barrel 加载工具面；继续涨应先拆规则模块。
 *  把 `/tool` 改为构建期拆成 `internal/tool/<module>` 的 external 子路径后实测 141,244 B；
 *  取 142,000 B（约 0.5% 余量）。这一轮把整条 shared 模块图从宿主产物里移出，
 *  单插件的裸导入桩仍按真实用到的模块计费，因此不再沿用内联态的 146,000 B 预算。
 *  原生/MCP 读取面接入 `secretRead` 四档表后实测 142,912 B；取 145,000 B（约 1.5% 余量）。
 *  这一轮新增的是一条读取闸接线（目标提取复用既有键形解析）与两语提示，不是大查表；
 *  继续涨应先拆读取闸/规则模块，而不是继续抬这条线。
 */
const HOST_BUDGET_BYTES = 145_000;
/** 设置半产物体积预算：实测 5,022 B → 取 5,100 B（约 1.5% 余量）。与拦截半分属两个 bulkhead
 *  条目、各自记录下来；余量规则与顶穿时的处置见上面拦截半那条说明。
 *  构建器补上 native `treeshake.moduleSideEffects` 后，tree shaking 只剩副作用的
 *  `internal/tool/placeholder` 导入被删掉，实测 5,003 B；预算仍留 5,100 B。 */
const SETTINGS_BUDGET_BYTES = 5100;
/** 客户端半产物体积预算：shared 客户端行改为 external 后实测 21,488 B，取 22,200 B
 *  （浏览器侧加载，按平台计账）。shared card-ui 的字节不再计入本产物，改由宿主一次装载；
 *  本次增量来自判定统计空态的两语下一步说明（空态必须回答为什么空、接下来做什么）；
 *  余量规则见拦截半那条。 */
const CLIENT_BUDGET_BYTES = 22_200;

/** 产物文件名与预算的对照。
 *  ⚠ 新增一个运行期入口（再拆一枚 bulkhead 产物）时，这里要同时加一行：闸门只量它列出的
 *  文件，构建脚本产出什么它不认得——漏加不会有任何用例变红。 */
const BUDGETS: readonly (readonly [string, number])[] = [
  ["host.js", HOST_BUDGET_BYTES],
  ["settings.js", SETTINGS_BUDGET_BYTES],
  ["client.js", CLIENT_BUDGET_BYTES],
];

describe("产物体积", () => {
  // 用 it.each 而不是手写循环：三条预算断言形状完全相同，手写循环会多一层缩进，且新增一条
  // 预算时容易忘了把它塞进某个数组的某个分支里。
  it.each(BUDGETS)("%s 不超过 %s 字节预算", (file, budget) => {
    const artifactPath = path.join(pkgDir, file);
    // 产物不在与体积超预算是两件事：前者是「没构建/改名/没 prepack」，处置是去构建；
    // 后者才是体积回退。让它在这里分岔，读日志的人不必先去猜 ENOENT 是哪一种。
    assert.ok(
      existsSync(artifactPath),
      `${file} 不在盘上：先跑 npm run build（产物由构建生成，不在版本库里）`,
    );
    const bytes = readFileSync(artifactPath).byteLength;
    assert.ok(
      bytes <= budget,
      `${file} 实测 ${bytes.toLocaleString("en-US")} B，超出预算 ` +
        `${budget.toLocaleString("en-US")} B：多半是某个切面塞进了大查表或字面量。` +
        `确属正常演进就改 test/dist-size.test.ts 里对应的预算常量，并写明理由。`,
    );
  });
});
