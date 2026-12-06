// test/host-freshness.ts —— host 侧产物一致性指纹门禁（各消费者包共用，复制式分发，同 client-freshness.ts）。
// 本包副本形态：只提供**证据**（磁盘 host 产物 vs 当期内存构建产物 + 包名与包根），用例注册留在
// test/build-host.test.ts 的 describe 里。共享夹具一旦自行 it()，它就变成用例文件，
// vitest 的结构类规则（require-hook / consistent-test-it / valid-title）全部落到夹具上。
//
// 背景：host.ts / lib/*.ts 改后忘跑 node build-host.mjs，dsh 载入的仍是旧 host.js。client 侧
// 早就有这道门（test/client-freshness.ts），host 侧此前一份门禁都没有，于是真实漏过一次：
// danger-guard/host.js 的生成时间早于 host.ts 的下一次改动——产物已过期，而没有任何门会报出来。
// settings.js 由同一份 builder 的另一条导出产出，同样没人看管，所以它进的是同一道门。
// mtime 断言在 git clone / touch 下不稳定，故用**内容指纹**：内存构建（build-host.mjs 的纯函数
// 导出，不写到磁盘）vs 磁盘产物逐字节比对。源任何变更未重建 → 字节必差 → 红。
//
// 用法（各包 test/build-host.test.ts 的指纹用例里）：
//   const evidence = await hostFreshnessEvidence(import.meta.url)
//   —— 自动定位 ../host.js 与 ../build-host.mjs 的 buildHost()。第二个参数指名「另一条导出 +
//   另一个产物文件」：danger-guard 的设置半走 builder: buildSettings、artifact: settings.js，
//   两个产物各自比字节。导出名不在门禁这侧统一，因为改 builder 的导出名单比写清选项代价大。
//
// 形态自适应：构建函数返回字符串 → 单文件逐字节；返回「写到磁盘路径 → 正文」的 Map（shared 的多
// 入口 dist 产物，它压根不产 host.js，门禁不替它硬造一个）→ 两侧都折成按路径排序的
// 「相对路径 + 正文摘要」清单再比。摘要只当字节身份（同摘要即同字节），换来红时是十来行、
// 每行点名一个产物的 diff，而不是几十 KB 正文并排。
//
// 注意：构建函数必须是确定性构建（同输入同输出）。各消费者包的 build-host.mjs 实测同一进程内双跑
// 逐字节一致（rolldown 的 [hash] 是内容哈希，不含时间戳/随机数），逐字节相等成立；若未来构建
// 引入非确定性，改为规范哈希比较并在 build-host.mjs 里输出 canonical 形态。

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** build-host.mjs 的导出返回形状：单文件正文，或「写到磁盘绝对路径 → 正文」的产物清单。 */
type BuiltArtifacts = string | Map<string, string>;

/** 指纹门禁的两份产物 + 包名与包根（消息里标身份与修复命令，两侧同源）。 */
export interface HostFreshnessEvidence {
  readonly pkgName: string;
  readonly pkgDir: string;
  readonly onDisk: string;
  readonly built: string;
}

/** 门禁认哪条导出、比哪个产物（缺省 buildHost() 与包根 host.js）。 */
export interface HostFreshnessOptions {
  /** build-host.mjs 里的具名导出（danger-guard 的设置半是 buildSettings）。 */
  readonly builder?: string;
  /** 包根下的产物文件（danger-guard 的设置半是 settings.js）。 */
  readonly artifact?: string;
}

const DEFAULT_BUILDER = "buildHost";
const DEFAULT_ARTIFACT = "host.js";

/** 磁盘上没有这份产物时**印在比对文本里**的占位：让门禁红在比对里，而不是红在 ENOENT 的栈里。
 *  注意它只出现在清单/证据文本里，不参与身份判定——缺失由 `readText` 交回 undefined 表达。 */
const ABSENT = "[产物缺失：运行 node build-host.mjs]";

/**
 * 读一份文本产物；只有「文件不存在」交回 undefined，其余读失败带路径原样抛。
 *
 * 为什么不用 existsSync 先判：那是典型 TOCTOU 窗口，而且它只挡「不存在」——目录（EISDIR）、
 * 权限（EACCES）都会以原始栈冒泡，与本文件「红在比对里，而不是红在 ENOENT 的栈里」的意图相反。
 * @param file - 绝对路径
 * @returns 正文，或 undefined（文件不存在）
 */
function readText(file: string): string | undefined {
  let text: string | undefined;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") {
      throw new Error(`读不到产物 ${file}`, { cause: error });
    }
  }
  return text;
}

/**
 * 一份正文的字节身份。
 * @param text - 产物正文
 * @returns sha256 十六进制
 */
function digestOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * 取包名：正则从 package.json 抠，不为此把整张依赖表拉进类型上（同 client 侧夹具的取法）。
 * @param pkgDir - 包根绝对路径
 * @returns package.json 的 name，抠不到时为 unknown
 */
function packageNameOf(pkgDir: string): string {
  const file = path.resolve(pkgDir, "package.json");
  const text = readText(file);
  if (text === undefined) {
    // 包根是靠「用例文件所在目录的上一级」硬推的：夹具被挪到 test/unit/ 这类更深目录时，
    // 这里必须点出那条隐含约定，否则后面只会以 ERR_MODULE_NOT_FOUND 曝出来。
    throw new TypeError(
      `[门禁夹具] 在 ${file} 找不到 package.json：本夹具按「用例文件所在目录的上一级」推包根，` +
        "所以它只能放在 <包根>/test/ 这一层。",
    );
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const name =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { name?: unknown }).name
        : undefined;
    if (typeof name === "string" && name.length > 0) {
      return name;
    }
  } catch {
    // 落到 unknown：包名只用于错误信息，不该让门禁红在 package.json 的语法上。
    return "unknown";
  }
  return "unknown";
}

/**
 * 多产物形态：把清单折成按路径排序的「相对路径 + 正文摘要」文本，两侧共用同一排序。
 * @param pkgDir - 包根绝对路径（相对化是为了清单不绑定装机位置）
 * @param files - 构建函数交回的「写到磁盘绝对路径 → 正文」
 * @param fromDisk - true 时逐个读盘算摘要（缺文件即摘要不同，行里已点名是哪个产物）
 * @returns 可直接与另一侧逐字节相等的清单文本
 */
function manifestOf(pkgDir: string, files: Map<string, string>, fromDisk: boolean): string {
  const rows: string[] = [];
  for (const [file, code] of [...files.entries()].toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const identity = digestOf(fromDisk ? (readText(file) ?? ABSENT) : code);
    rows.push(`${path.relative(pkgDir, file)}\t${identity}`);
  }
  return `${rows.join("\n")}\n`;
}

/**
 * 取指纹门禁证据：磁盘 host 产物与当期内存构建产物（构建只在内存里跑，不写到磁盘）。
 * @param testFileUrl - 调用方用例文件的 import.meta.url
 * @param options - 指认 builder / artifact（缺省 buildHost() vs 包根 host.js）
 * @returns 两份产物文本 + 包名与包根
 */
export async function hostFreshnessEvidence(
  testFileUrl: string,
  options: HostFreshnessOptions = {},
): Promise<HostFreshnessEvidence> {
  const testDir = path.dirname(fileURLToPath(testFileUrl));
  const pkgDir = path.resolve(testDir, "..");
  const builder = options.builder ?? DEFAULT_BUILDER;
  const artifact = options.artifact ?? DEFAULT_ARTIFACT;
  const pkgName = packageNameOf(pkgDir);
  // 动态导入 .mjs 对 TS 为 any，先收窄到调用处再 await（避免 no-unsafe-*）。
  // `import()` 只接受 URL 或相对说明符：喂不带 scheme 的绝对路径在 POSIX 上能跑，在 Windows 上盘符会被
  // 当成 URL scheme 解析并抛 ERR_UNSUPPORTED_ESM_URL_SCHEME。
  const entry = pathToFileURL(path.resolve(pkgDir, "build-host.mjs")).href;
  let mod: Record<string, (() => Promise<BuiltArtifacts>) | undefined>;
  try {
    const loaded: unknown = await import(entry);
    mod = loaded as Record<string, (() => Promise<BuiltArtifacts>) | undefined>;
  } catch (error) {
    throw new TypeError(
      `[${pkgName}] 加载不了 build-host.mjs：门禁夹具要求包根有一份可导入的 build-host.mjs。`,
      { cause: error },
    );
  }
  const build = mod[builder];
  if (typeof build !== "function") {
    throw new TypeError(
      `[${pkgName}] build-host.mjs 没有可调用导出 ${builder}：门禁的 builder 选项必须指它真实导出的名字。`,
    );
  }
  let built: BuiltArtifacts;
  try {
    built = await build();
  } catch (error) {
    throw new TypeError(`[${pkgName}] ${builder}() 抛错`, { cause: error });
  }
  if (typeof built === "string") {
    return { pkgName, pkgDir, onDisk: readText(path.resolve(pkgDir, artifact)) ?? ABSENT, built };
  }
  if (!(built instanceof Map)) {
    // 形状不对必须点名：`build-host.mjs` 里还有 buildHostReport() 这类返回 { code, inlinedModules }
    // 的导出，误传进来会一路走到 manifestOf 的 files.entries() 抛「不是函数」。
    throw new TypeError(
      `[${pkgName}] ${builder}() 的返回形状不对：门禁只认「单文件正文」或「写到磁盘路径 → 正文」的 Map。`,
    );
  }
  if (built.size === 0) {
    throw new TypeError(
      `[${pkgName}] ${builder}() 交回了空产物清单：两侧都会折成同一份空清单，门禁将永远绿（空转型假阴性）。`,
    );
  }
  if (options.artifact !== undefined) {
    throw new TypeError(
      `[${pkgName}] 多产物形态不接受 artifact 选项（${artifact}）：这条分支比的是整份清单，` +
        "指名单个产物会被静默忽略。",
    );
  }
  return {
    pkgName,
    pkgDir,
    onDisk: manifestOf(pkgDir, built, true),
    built: manifestOf(pkgDir, built, false),
  };
}
