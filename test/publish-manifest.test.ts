// test/publish-manifest.test.ts —— 发布形态门禁：入口必须**与发布器无关**地可解析。
//
// 为什么值得一条测试：构建与单测都在源码上跑绿，而真实故障发生在装出去之后。两类坑都在装出去的
// 产物上。其一是入口指向没随包发出去的文件；其二是入口覆盖写在 `publishConfig` 里——
// pnpm 发布时把它合并到顶层，npm 不合并（npm 会打印
// "Unknown publishConfig config main/exports" 并忽略），同一个仓库换个发布器就发出一个
// import 必失败的包。这里不模仿任何发布器的实现，而是把不变式钉成断言：**顶层入口自己就
// 完整可解析，且 publishConfig 不再承载入口字段**，于是两套发布器语义的差恒为空。
//
// 第二组门禁扫注释：日期与轮次编号写下时有用，读的人只会困惑，且没有任何读者能从中重建
// 当时的上下文。只扫注释行与文档；夹具里的日期（modifiedAfter 之类的边界值）是数据，
// 角色文档里的日期是内容，两者都不在禁止名单内。
//
// **本机绝对路径**同样在禁止名单内，这条是实测逼出来的：`lib/danger-rules.ts` 里一句
// 「`~someone/x` 展开成 `/Users/<user>/x`」的举例（原文用的是作者本机账号名），会被打包器
// 原样搬进随包发布的 `host.js`，于是本机用户名出现在公共 tarball 里。正则要求路径段以字母
// 数字开头，所以上面这个占位写法不命中——本仓注释里的 `<home>`、`<posix home>` 同属这个约定。
import { existsSync, readdirSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pkgDir = path.join(import.meta.dirname, "..");

/**
 * 只在注释与文档里禁的指涉。
 *
 * 「轮次编号」刻意不进门禁。本仓的 `本轮` / `第 N 轮` 绝大多数指的是**会话轮次**这个产品概念
 * （`第一轮消息不支持 fork`、gate 的「下一轮重新计数」），而不是写下这段注释时的工作轮次。
 * 两种含义在中文里同形，机器分不开；要禁只能靠逐条人工判断，那不是门禁能做到的事。
 */
const FORBIDDEN_IN_COMMENTS: readonly RegExp[] = [
  /\b(?:19|20)\d{2}-\d{2}-\d{2}\b/u,
  // 绝对路径才禁：前一位不是词字符或点号，避免把合法的相对模块说明符`./home/…` 判成本机路径。
  /(?<![\w.])\/(?:Users|home|root|mnt)\/[\w.-]+/u,
  /\b[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][\w.-]+/u,
];

/** `publishConfig` 里唯一允许出现的字段：可见性与源，都不是入口。 */
const ALLOWED_PUBLISH_CONFIG = new Set(["access", "registry"]);

/** 遍历时跳过的目录：依赖、产物、以及本门禁刻刻意不管的目录。 */
const SKIP_DIRS = new Set([
  "node_modules",
  "coverage",
  "_env",
  "dist",
  ".git",
  // 夹具里的日期与轮次编号是数据，不是注释噪音。
  "test",
  "tests",
  "__tests__",
  // 角色文档库：那里的日期是内容（例如下一份威胁报告的时间线）。
  "agents",
]);

/** package.json 里与入口有关的形状；其余字段本门禁不关心。 */
interface Manifest {
  readonly version?: string;
  readonly main?: string;
  readonly types?: string;
  readonly exports?: Record<string, unknown>;
  readonly files?: readonly string[];
  readonly publishConfig?: Record<string, unknown>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

/** 一条 `files` 模式的两种形态。 */
type PatternShape =
  /** 目录或后缀模式：列该目录（可递归）下以 `extension` 结尾的文件。 */
  | { readonly kind: "glob"; readonly dir: string; readonly extension: string }
  /** 精确文件名：带点号又无通配的条目是**文件名**（`host.js`），不是后缀过滤。 */
  | { readonly kind: "exact"; readonly file: string };

/**
 * 把 `files` 的一条模式归类。本仓实际用到的只有三种写法：裸文件名、目录名、`dir/*.ext`。
 *
 * 「精确文件名」这一档不能和后缀过滤混为一谈：把 `host.js` 当成 `.js` 后缀过滤，于是
 * `files` 里列的每个构建产物都匹配不上任何条目——`files` 覆盖这道断言的集合会空掉，门禁
 * 自己先失效。实测报出来是「main 指向 host.js，但它不在 files 覆盖范围内」。
 *
 * @param entry - `files` 数组里的一项
 * @returns 该模式要列的目录与后缀过滤，或一个精确文件名
 */
function shapeOf(entry: string): PatternShape {
  const dot = entry.lastIndexOf(".");
  const star = entry.indexOf("*");
  if (star !== -1) {
    return {
      kind: "glob",
      dir: entry.slice(0, star).replace(/\/$/u, ""),
      extension: entry.slice(dot),
    };
  }
  if (!entry.includes(".")) {
    return { kind: "glob", dir: entry, extension: "" };
  }
  return { kind: "exact", file: entry };
}

/**
 * 按 `files` 模式列出包内确实存在的文件（相对包根、`/` 分隔）。
 *
 * @param shape - 见 {@link shapeOf}
 * @returns 命中的文件清单
 */
async function expand(shape: PatternShape): Promise<string[]> {
  if (shape.kind === "exact") {
    return existsSync(path.join(pkgDir, shape.file)) ? [shape.file] : [];
  }
  const names = await readdir(path.join(pkgDir, shape.dir), { recursive: shape.dir !== "." });
  return names
    .map((name) => name.split(path.sep).join("/"))
    .filter((name) => shape.extension === "" || name.endsWith(shape.extension))
    .map((name) => path.posix.join(shape.dir, name));
}

/**
 * 递归收集一条 `exports` 值里的具体目标文件。通配条目（值含 `*`）没有可验证的固定文件。
 *
 * @param value - `exports` 里某一键的值（字符串或条件对象）
 * @returns 该条目要求存在的包内路径
 */
function filesOf(value: unknown): string[] {
  if (typeof value === "string") {
    return value.includes("*") ? [] : [value];
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap((nested) => filesOf(nested));
  }
  return [];
}

/** 入口目标的相对形态（去掉 `./` 前缀）。 */
function asRelative(target: string): string {
  return target.replace(/^\.\//u, "");
}

/** `exports` 里的通配目标（值含 `*` 的字符串）：label 是说明符，pattern 去掉 `./`。 */
function wildcardTargetsOf(manifest: Manifest): readonly { label: string; pattern: string }[] {
  const collect = (value: unknown): string[] => {
    if (typeof value === "string") {
      return value.includes("*") ? [value] : [];
    }
    if (typeof value === "object" && value !== null) {
      return Object.values(value as Record<string, unknown>).flatMap((nested) => collect(nested));
    }
    return [];
  };
  return Object.entries(manifest.exports ?? {}).flatMap(([label, value]) =>
    collect(value).map((pattern) => ({ label, pattern: asRelative(pattern) })),
  );
}

/** 展开只含一枚 `*` 的包内模式（本包的 `locale/*.json` 这一形）。 */
async function expandWildcard(pattern: string): Promise<string[]> {
  const star = pattern.indexOf("*");
  if (star === -1 || pattern.includes("*", star + 1)) {
    throw new TypeError(`不支持的 exports 通配模式（只认一枚 *）：${pattern}`);
  }
  const dir = path.posix.dirname(pattern);
  const suffix = pattern.slice(star + 1);
  const names = await readdir(path.join(pkgDir, dir));
  return names.filter((name) => name.endsWith(suffix)).map((name) => path.posix.join(dir, name));
}

/**
 * manifest 里全部需要落地的入口文件：main、types 与每个 exports 具体目标。
 *
 * @param manifest - 解析后的 package.json
 * @returns 目标清单，每项带来源标签以便失败时点名
 */
function entryFiles(manifest: Manifest): readonly { label: string; file: string }[] {
  const flat = Object.entries(manifest.exports ?? {}).flatMap(([specifier, value]) =>
    filesOf(value).map((file) => ({ label: specifier, file })),
  );
  const scalars = [
    ...(typeof manifest.main === "string" ? [{ label: "main", file: manifest.main }] : []),
    ...(typeof manifest.types === "string" ? [{ label: "types", file: manifest.types }] : []),
  ];
  return [...scalars, ...flat];
}

/**
 * 发布器**无条件**附带的文件：不受 `files` 约束，且确实随 tarball 发布。
 *
 * 这份清单是实测出来的，不是按惯例推的。探针包（`files: ["a.js"]` + 同目录放 README.md /
 * README.zh-CN.md / LICENSE / NOTICE / CHANGELOG.md）经 `npm pack` 的实际结果只有四项：
 * `package.json`、`README*`、`LICENSE`。**`CHANGELOG.md` 不在其中，`NOTICE` 也不在。**
 * 两条推论：想让 CHANGELOG 随包发布必须自己写进 `files`；`NOTICE` 类文件同理。
 *
 * 把没被无条件附带的文件列进本清单，会让「入口都在 files 覆盖内」这道断言的集合**虚高**
 * ——门禁比 npm 的真实语义更宽松，于是门禁自己先失效：未列入 `files` 的 `CHANGELOG.md`
 * 被算进集合，而 `tar tzf` 确认它并不随包发布。
 */
const ALWAYS_SHIPPED = ["package.json", "README.md", "README.zh-CN.md", "LICENSE"];

/**
 * 第三方归属声明：上游 ECC 的机制来源记录在案，随包分发。
 *
 * 这条断言盯的是**它必须在 `files` 里**——npm 不会自动附带 NOTICE 类文件（见
 * {@link ALWAYS_SHIPPED} 的实测），漏了就等于没随包分发。
 */
const THIRD_PARTY_NOTICES = "THIRD_PARTY_NOTICES.md";

/**
 * 读 manifest 与它应当发出去的文件清单。
 *
 * @returns manifest 本体与 `files` 展开后的集合（含发布器无条件附带的件）
 */
async function readSurface(): Promise<{ manifest: Manifest; shipped: Set<string> }> {
  // type-escape: JSON.parse 回的是 any，manifest 形状由发布契约定义，读进来先经 unknown 收成 Manifest 再逐项断言
  const manifest = JSON.parse(
    await readFile(path.join(pkgDir, "package.json"), "utf8"),
  ) as unknown as Manifest;
  const groups = await Promise.all((manifest.files ?? []).map((entry) => expand(shapeOf(entry))));
  const attached = ALWAYS_SHIPPED.filter((name) => existsSync(path.join(pkgDir, name)));
  return { manifest, shipped: new Set([...groups.flat(), ...attached]) };
}

/**
 * 递归收集该纳入注释门禁的源文件与文档（相对包根、`/` 分隔）。
 *
 * @param dir - 当前目录的绝对路径
 * @param prefix - 相对包根的前缀
 * @returns 命中的文件清单
 */
async function collectSources(dir: string, prefix: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  // 每个条目一个 promise 再一起等：顺序无关，而顺序相关的写法（循环里 await）在这里既
  // 慢又没有对应的正确性理由——收集的是文件名集合，先返回谁都一样。
  const groups = await Promise.all(
    entries.map(async (entry) => {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) {
          return [];
        }
        const nested = await collectSources(path.join(dir, entry.name), `${prefix}${entry.name}/`);
        return nested;
      }
      if (/\.(?:ts|tsx|mjs|yml|md)$/u.test(entry.name)) {
        return [`${prefix}${entry.name}`];
      }
      return [];
    }),
  );
  return groups.flat();
}

/**
 * 取一段文本里属于注释或文档的行。文档（`.md`）整体算；代码只取注释行，免得把字符串
 * 字面量里的数据（日期夹具、示例路径）误判成注释噪音。
 *
 * @param file - 相对包根的文件名，用于决定判定规则
 * @param text - 文件全文
 * @returns 参与门禁的行
 */
/** 字符串内的一步：转义对与闭合引号各自一步，内容一律抹成空格。 */
function stepQuoted(
  text: string,
  i: number,
  quote: string,
): { text: string; next: number; quote: string } {
  const ch = text[i] ?? "";
  if (ch === "\\") {
    return { text: "  ", next: i + 2, quote };
  }
  return { text: ch === "\n" ? "\n" : " ", next: i + 1, quote: ch === quote ? "" : quote };
}

/** 把字符串与模板字面量内容换成空格（保留换行），供注释提取使用。 */
function blankStrings(text: string): string {
  let out = "";
  let quote = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    if (quote !== "") {
      const { text: masked, next, quote: nextQuote } = stepQuoted(text, i, quote);
      out += masked;
      i = next;
      quote = nextQuote;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += " ";
      i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/** 提取行注释与块注释（输入里的字符串内容已抹空）。 */
function commentsOf(code: string): string[] {
  const comments: string[] = [];
  // 先摘出块注释：注释正文保留给日期/路径判据，原位置抹成空格以免影响行注释定位。
  const withoutBlocks = code.replaceAll(/\/\*[\s\S]*?\*\//gu, (match) => {
    comments.push(...match.split("\n").map((line) => line.replaceAll(/^\/\*+|\*+\/$/gu, "")));
    return match.replaceAll(/[^\n]/gu, " ");
  });
  for (const line of withoutBlocks.split("\n")) {
    const at = line.indexOf("//");
    if (at !== -1) {
      comments.push(line.slice(at));
    }
  }
  return comments.filter((comment) => comment.trim() !== "");
}

function commentLines(file: string, text: string): string[] {
  if (file.endsWith(".md")) {
    return text.split("\n");
  }
  if (/\.ya?ml$/u.test(file)) {
    return text.split("\n").filter((line) => /^\s*#/u.test(line));
  }
  return commentsOf(blankStrings(text));
}

describe("发布形态", () => {
  it("files 覆盖全部入口目标（换个发布器也不会发出悬空入口）", async () => {
    const { manifest, shipped } = await readSurface();
    const targets = entryFiles(manifest);

    expect(targets.length, "入口面不该是空的").toBeGreaterThan(0);

    for (const target of targets) {
      expect(
        shipped.has(asRelative(target.file)),
        `${target.label} 指向 ${target.file}，但它不在 files 覆盖范围内`,
      ).toBe(true);
    }
  });

  it("通配 exports 的每个实际命中文件都在发布名单里", async () => {
    // `./locale/*.json` 这类目标没有单个固定文件；新增一份 locale 却忘了写进 files 时，
    // 消费方 import 该文件会解析失败，而入口只查具体目标的断言看不到它。
    const { manifest, shipped } = await readSurface();
    const expanded = await Promise.all(
      wildcardTargetsOf(manifest).map(async ({ label, pattern }) => ({
        label,
        matches: await expandWildcard(pattern),
      })),
    );
    for (const { label, matches } of expanded) {
      expect(matches.length, `${label} 的通配没有命中任何文件`).toBeGreaterThan(0);

      for (const file of matches) {
        expect(shipped.has(file), `${label} 命中 ${file}，但它不在 files 覆盖范围内`).toBe(true);
      }
    }
  });

  it("入口一律指向构建产物，源码目录不参与发布", async () => {
    const { manifest } = await readSurface();
    for (const target of entryFiles(manifest)) {
      expect(target.file, `${target.label} 不该指源码`).not.toMatch(/\.tsx?$/u);
    }
  });

  it("publishConfig 只留可见性与源，不留入口覆盖", async () => {
    const { manifest } = await readSurface();
    for (const key of Object.keys(manifest.publishConfig ?? {})) {
      expect(ALLOWED_PUBLISH_CONFIG.has(key), `publishConfig.${key} 会被 npm 忽略`).toBe(true);
    }
  });

  it(`第三方归属声明随包发出（${THIRD_PARTY_NOTICES}）`, async () => {
    const { shipped } = await readSurface();

    expect(
      shipped.has(THIRD_PARTY_NOTICES),
      `${THIRD_PARTY_NOTICES} 必须列进 files：npm 不会自动附带它，漏了就等于没随包分发上游声明`,
    ).toBe(true);
  });

  it("包根的每一份 .md 都在发布名单里（npm 只自动附带 README* 与 LICENSE）", async () => {
    // 一次性封住这一类陷阱，而不是每加一份文档就补一条断言。踩过的两次：
    // `THIRD_PARTY_NOTICES.md` 与 `CHANGELOG.md` 都不在 npm 的无条件附带清单里（见
    // {@link ALWAYS_SHIPPED} 的实测），忘了写进 `files` 就静默不随包分发——npm 页面看不出
    // 任何异常，只有真正去找那份文件的人才会发现它不在。
    const { shipped } = await readSurface();
    // SECURITY.md 是仓库治理文件（GitHub 从仓库根读取），刻意不随包发布——npm 也不自动
    // 附带它，进 tarball 只会多一份冗余；哪天要随包发，写进 files 即可回到这条判据。
    const docs = readdirSync(pkgDir)
      .filter((name) => name.endsWith(".md") && name !== "SECURITY.md")
      .toSorted();

    expect(docs.length, "包根至少该有一份 .md").toBeGreaterThan(0);

    for (const doc of docs) {
      expect(shipped.has(doc), `${doc} 不在发布面：写进 files，或确认它本就不该随包发`).toBe(true);
    }
  });
});

/** 宿主 dsh 家族的包名前缀（本组三条判据都要按它筛，收常量）。 */
const DSH_PREFIX = "@deepseek-ai/dsh-";

describe("宿主依赖的版本形状（升级防线）", () => {
  it("@deepseek-ai/* 一律不进 dependencies：装出去会在宿主进程里物化第二份", async () => {
    // 钉的是「装出去就并出第二份宿主代码」这一类坑，别把它当风格偏好，更别把它「恢复」回去。
    // 本插件装进消费方 profile 的 pnpm 配置是 `nodeLinker: hoisted` 且 `autoInstallPeers: false`，所以
    // `dependencies` 里每一枚 @deepseek-ai/* 都会被落成**真实目录**，与宿主进程已经加载的那份
    // 并存在一起。这条契约当初钉住的具体失效落在宿主 0.2.2 线上：那时的 `@deepseek-ai/dsh-tools`
    // 用一枚普通 Symbol（不是 Symbol.for）作工具运行期调度键（TOOL_RUNTIME_SCHEDULER），符号身份
    // 按模块实例计算，profile 副本接不上宿主的调度槽，原生工具调用逐次失败——构建、类型检查与
    // 本包测试在此之前全部照绿，判据只能落在 manifest 面上。该调度键已随宿主的重构移除
    // （0.2.3 线源码已无此符号），契约保留的理由不变：本包只经宿主自己那一份消费宿主代码。
    // 本包的运行期值导入不止两枚：host.js 导入 dsh-brand、dsh-llm、dsh-typert-protocol 与
    // schemastery，settings.js 导入 schemastery；它们都落 peer 就够了：说明符由宿主那一份解析，
    // peer 与 dev 都不进 profile。
    const { manifest } = await readSurface();
    const leaked = Object.keys(manifest.dependencies ?? {}).filter((name) =>
      name.startsWith("@deepseek-ai/"),
    );

    expect(leaked, "这些宿主包会随本包装进 profile，物化出第二份实例").toStrictEqual([]);
  });

  it("devDependencies 里的 dsh-* 家族一律精确钉，不留任何范围算子", async () => {
    // registry 上的 dist-tag 是实测出来的陷阱：`latest` 可能指向远早于宿主 ABI 的版本。
    // 精确钉是让「不带版本地装成远古版本」这件事不发生的最小条件；一旦放宽成 `^`/`~`，
    // 宿主某天发新 minor 就会自动跟上去，而插件与宿主 ABI 耦合，那等于让本包在没有测试的
    // 情况下换掉编译用的宿主类型声明。
    // 只判 dev这一侧 段：它才是本包真正装下来的那一份。peer 记的是「运行期由宿主提供」，
    // 装什么版本由宿主决定，判据在下面那条。
    const { manifest } = await readSurface();
    // 过滤出违规项再一次性断言，而不是在循环里按条件 expect：失败时 diff 直接列出
    // 「哪个包钉成了什么」，比逐条抛错更好读。
    const ranged = Object.entries(manifest.devDependencies ?? {}).filter(
      ([name, range]) =>
        name.startsWith(DSH_PREFIX) && !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(range),
    );

    expect(ranged, "这些 dsh-* 开发依赖没有精确钉住版本").toStrictEqual([]);
  });

  it("devDependencies 里的 dsh-* 全部同版本（不许装出第二份宿主类型）", async () => {
    // 宿主类型被这些包以 type-only 方式消费；同一次安装里出现两枚 dsh-session 的拷贝，
    // nominal 类型（类型品牌、投影状态）会开始互相不认，而那不报编译错、只报运行期
    // 「认不出这个 callId」。同版本是让这件事不发生的最小条件。
    const { manifest } = await readSurface();
    const dshDev = Object.entries(manifest.devDependencies ?? {}).filter(([name]) =>
      name.startsWith(DSH_PREFIX),
    );

    expect(dshDev.length, "至少要钉住一枚 dsh-* 开发依赖，否则这条是空转").toBeGreaterThan(0);

    const baseline = dshDev[0]?.[1];
    const drifted = dshDev.filter(([, range]) => range !== baseline);

    expect(drifted, `这些 dsh-* 与 ${baseline} 不同版本`).toStrictEqual([]);
  });

  it("schemastery 的 peer 写支持窗口，devDependency 仍是精确基线", async () => {
    // schemastery 是宿主 fork：peer 钉精确值等于要求宿主的版本号完全相等，宿主升级即冲突。
    // devDependencies 服务本地类型检查与构建，仍按开发基线精确钉。
    const { manifest } = await readSurface();

    expect(manifest.peerDependencies?.["@deepseek-ai/schemastery"]).toMatch(/^\^/u);
    expect(manifest.devDependencies?.["@deepseek-ai/schemastery"]).toMatch(/^\d+\.\d+\.\d+/u);
  });

  it("peerDependencies 里的 dsh 家族写支持窗口范围，与裸 dsh 逐条同一条", async () => {
    // peer 由宿主拿自己安装的那版去满足：钉成精确版本等于要求两者版本号完全相等，而滚动支持
    // 窗口本来就含三个版本。宿主侧只在 manifest 没有 engines.dsh 时才读 peer（app-boot 的
    // plugin-compatibility 里 engines.dsh 存在即独判），所以这一位是发布元数据的含义问题。
    const { manifest } = await readSurface();
    const bare = manifest.peerDependencies?.["@deepseek-ai/dsh"] ?? "";

    expect(bare, "裸 dsh 的 peer 缺失：支持窗口就失去基准了").toMatch(/^\^/u);

    const offPolicy = Object.entries(manifest.peerDependencies ?? {}).filter(
      ([name, range]) => name.startsWith(DSH_PREFIX) && range !== bare,
    );

    expect(offPolicy, "这些 dsh-* peer 与裸 dsh 不是同一条范围").toStrictEqual([]);
  });
});

describe("注释与文档没有内部指涉", () => {
  it("源码与文档的注释里没有日期", async () => {
    const collected = await collectSources(pkgDir, "");
    const sources = collected.toSorted();

    expect(sources.length, "至少要扫到源码文件").toBeGreaterThan(0);

    const texts = await Promise.all(
      sources.map(async (file) => ({
        file,
        text: await readFile(path.join(pkgDir, file), "utf8"),
      })),
    );
    for (const entry of texts) {
      for (const line of commentLines(entry.file, entry.text)) {
        for (const pattern of FORBIDDEN_IN_COMMENTS) {
          expect(
            pattern.test(line),
            `${entry.file} 的注释命中内部指涉 ${pattern}：${line.trim().slice(0, 80)}`,
          ).toBe(false);
        }
      }
    }
  });
});

describe("版本与变更记录", () => {
  it("变更记录顶部版本与 package.json 的 version 一致", async () => {
    // 只抬 version 不写条目时，发出去的新版本没有变更记录，而其余门禁全绿。
    const { manifest } = await readSurface();
    if (manifest.version === undefined) {
      throw new Error("package.json 没有 version");
    }
    const changelog = await readFile(path.join(pkgDir, "CHANGELOG.md"), "utf8");
    const top = /^## (?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/mu.exec(changelog)?.groups?.[
      "version"
    ];
    if (top === undefined) {
      throw new Error("CHANGELOG.md 里没有任何版本标题");
    }

    expect(top, "CHANGELOG 顶部版本必须与 package.json 的 version 一致").toBe(manifest.version);
  });
});
