// test/artifact-loads.test.ts —— 产物**真的能被 Node 加载**。
//
// 为什么补这条门禁：本仓此前对产物的检查只有"与最新构建逐字节一致"（`test/host-freshness.ts`）
// 与体积预算（`test/dist-size.test.ts`）—— **两条都不执行产物**，所以"产物是语法上无效的 JS"
// 这一类错它们一条都抓不住。真踩过：rolldown 不认识标准装饰器，会把 `@Remote("stats")`
// **原样吐进 `host.js`**，而 `npm run build` 报**成功** —— 那一段一旦发出去，插件在宿主里
// 直接加载失败，且没有任何本地信号。修法（shared 的 `lib/decorator-lowering.ts`）本身也需要这条门禁后备：
// 它跑 `tsc` 且**不看退出码**（`--noResolve` 下必有 TS2307），所以"产物到底成不成"只能靠真加载。
//
// host 产物直接在 Node 里 import；`client.js` 是浏览器侧的 ModuleLoader 包装（不是 UMD），
// 直接 import 会撞 `window is not defined`（那是**设计如此**，见 README 的导出名单那一节），
// 但也不能只做文本判据——用最小 ModuleLoader 桩捕获注册、按宿主模块表语义执行 factory，
// 才能抓住"包装把代码吞掉""factory 一执行就抛"这一类。两者都在独立进程里跑：语法错与
// 顶层副作用不会污染测试进程。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const requireFromHere = createRequire(import.meta.url);

const pkgDir = path.resolve(import.meta.dirname, "..");

/** 单次加载的上限。产物里若有顶层死循环或永不 resolve 的等待，门禁必须失败，不能挂住 CI。 */
const LOAD_TIMEOUT_MS = 30_000;
/** stderr 上限：够放一条完整报错，同时挡住产物往 stderr 无限输出时吃满内存。 */
const LOAD_MAX_BUFFER = 4 * 1024 * 1024;

/** 在**独立进程**里 import 一个产物（同进程 import 会污染我们的模块表，也测不到解析期的
 *  语法错）。同步子进程：这条门禁没有并发需求，而 async 三种写法都被本仓的 promise 规则夹住
 *  —— 见 oxlint.config.ts 的 syncIoScopes，`execFileSync` 只在这份文件里豁免。
 *  stdio 一律收进返回值，绝不漏进测试日志。 */
function loadArtifact(file: string): { code: number; stderr: string } {
  const url = pathToFileURL(path.join(pkgDir, file)).href;
  try {
    execFileSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(url)})`],
      {
        cwd: pkgDir,
        stdio: ["ignore", "ignore", "pipe"],
        timeout: LOAD_TIMEOUT_MS,
        maxBuffer: LOAD_MAX_BUFFER,
      },
    );
    return { code: 0, stderr: "" };
  } catch (error: unknown) {
    // 失败原因可能只在 status/signal/message 里（spawn 失败、被信号杀死时 stderr 为空）；
    // 丢掉它们会得到一条「host.js 加载失败：」后面什么都没有的断言。
    const failure = error as {
      status?: unknown;
      signal?: unknown;
      stderr?: unknown;
      message?: unknown;
    };
    const stderr = typeof failure.stderr === "string" ? failure.stderr : String(error);
    const status = typeof failure.status === "number" ? failure.status : 1;
    const signal =
      typeof failure.signal === "string" ? `\nterminated by signal ${failure.signal}` : "";
    return { code: status, stderr: `${stderr}${signal}`.trim() };
  }
}

/** shared 的浏览器客户端产物：`exports["./client"]` 的 default 目标。
 *  不能用 `require.resolve("@jayyuen66/dsh-plugin-shared/client")`：Node 条件会落到
 *  `dist/client-entry.js`（服务端面），导出表与浏览器那份不是同一个东西。 */
function sharedClientArtifact(): { name: string; file: string } {
  const manifestPath = requireFromHere.resolve("@jayyuen66/dsh-plugin-shared/package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    name?: unknown;
    exports?: Record<string, unknown>;
  };
  const { name } = manifest;
  assert.ok(typeof name === "string" && name.length > 0, "shared package.json 缺少 name");
  const clientExport = manifest.exports?.["./client"];
  let target: unknown;
  if (typeof clientExport === "string") {
    target = clientExport;
  } else if (
    typeof clientExport === "object" &&
    clientExport !== null &&
    "default" in clientExport
  ) {
    target = clientExport.default;
  } else {
    target = undefined;
  }
  assert.ok(typeof target === "string", 'shared 的 exports["./client"] 没有 default 目标');
  const file = path.join(path.dirname(manifestPath), target);
  assert.ok(existsSync(file), `shared 的浏览器产物不存在：${file}（先构建 shared 或安装发布版）`);
  return { name, file };
}

/** 一次 client.js 执行的结果（stdout 是子进程写回的 JSON）。 */
interface ClientExecution {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly pkgName: string;
  readonly sharedName: string;
}

/** 在独立进程里按宿主模块表语义执行 client.js：捕获 `__ModuleLoader__.load` 的注册，
 *  再以 `factory(require)` 执行入口。`require` 先查已注册的包（`<pkg>/client` 归一成包名），
 *  未注册的交给 Node（react / zod / react-dom）。 */
function executeClientBundle(): ClientExecution {
  const clientPath = path.join(pkgDir, "client.js");
  assert.ok(existsSync(clientPath), `client.js 不存在：${clientPath}（先跑 npm run build:client）`);
  const manifest = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as {
    name?: unknown;
  };
  const pkgName = manifest.name;
  assert.ok(typeof pkgName === "string" && pkgName.length > 0, "本包 package.json 缺少 name");
  const shared = sharedClientArtifact();
  const script = `
import { createRequire } from "node:module";
const nodeRequire = createRequire(${JSON.stringify(path.join(pkgDir, "package.json"))});
const registrations = new Map();
globalThis.window = { __ModuleLoader__: { load(def) { registrations.set(def.id, def); } } };
await import(${JSON.stringify(pathToFileURL(clientPath).href)});
await import(${JSON.stringify(pathToFileURL(shared.file).href)});
const sharedName = ${JSON.stringify(shared.name)};
const table = new Map();
const load = (id) => {
  if (table.has(id)) return table.get(id);
  const def = registrations.get(id);
  if (def === undefined) throw new Error("no registration for " + id);
  const exports = def.factory((spec) => {
    const normalized = spec.endsWith("/client") ? spec.slice(0, -7) : spec;
    return registrations.has(normalized) ? load(normalized) : nodeRequire(spec);
  });
  table.set(id, exports);
  return exports;
};
const shared = load(sharedName);
const client = load(${JSON.stringify(pkgName)});
process.stdout.write(JSON.stringify({
  ids: [...registrations.keys()],
  clientKeys: Object.keys(client),
  inject: client.inject,
  applyType: typeof client.apply,
  sharedCardForm: typeof shared.CardForm,
}));
`;
  try {
    const stdout = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: pkgDir,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: LOAD_TIMEOUT_MS,
      maxBuffer: LOAD_MAX_BUFFER,
      encoding: "utf8",
    });
    return { code: 0, stdout, stderr: "", pkgName, sharedName: shared.name };
  } catch (error: unknown) {
    const failure = error as { status?: unknown; stdout?: unknown; stderr?: unknown };
    const stdout = typeof failure.stdout === "string" ? failure.stdout : "";
    const stderr = typeof failure.stderr === "string" ? failure.stderr : String(error);
    const status = typeof failure.status === "number" ? failure.status : 1;
    return { code: status, stdout, stderr: stderr.trim(), pkgName, sharedName: shared.name };
  }
}

describe("产物可加载：两个 host 产物能被 Node 真的 import 进来", () => {
  it("host.js 解析并加载成功（语法错/裸说明符解析失败都会在这里现形）", () => {
    assert.ok(existsSync(path.join(pkgDir, "host.js")), "host.js 不存在：先跑 npm run build");
    const { code, stderr } = loadArtifact("host.js");
    assert.equal(code, 0, `host.js 加载失败：\n${stderr.slice(-1200)}`);
  });

  it("settings.js 解析并加载成功（同上）", () => {
    assert.ok(
      existsSync(path.join(pkgDir, "settings.js")),
      "settings.js 不存在：先跑 npm run build",
    );
    const { code, stderr } = loadArtifact("settings.js");
    assert.equal(code, 0, `settings.js 加载失败：\n${stderr.slice(-1200)}`);
  });

  it("装饰器**没有**原样落进产物（rolldown 不降级标准装饰器，须靠预转换）", () => {
    assert.ok(existsSync(path.join(pkgDir, "host.js")), "host.js 不存在：先跑 npm run build");
    const host = readFileSync(path.join(pkgDir, "host.js"), "utf8");
    // 源码里那个装饰器用法还在（注释里提到过），但**不能**出现在可执行位置：`@Remote("stats")`
    // 的形状一旦出现就是预转换没生效 —— 那是非法 JS，真跑起来由上面那条加载用例当场抛出。
    // 判据不锚行首：产物是 minify 过的单行形态，锚 `^\s*` 会让它只可能以「不在行首」的形状出现，
    // 那种情况下这条反而永远通过。字符串字面量里出现 `@Remote(` 不是本产物已有形态（服务键是
    // `dangerGuardStats` 一类），漏检的代价比误报大，所以按形状判而不是按行位置判。
    assert.doesNotMatch(host, /@Remote\s*\(/u, "装饰器没被预转换：产物是非法 JS");
    // ⚠ 这里**不**再断言 `__esDecorate`：产物开了 minify，那枚标识符会被 mangle（实测 0 次），
    // 断言它会变成恒红/永远通过之间的摇摆。降级到底成没成，唯一可信的证据是真加载（上面两条）
    // 加上源侧的契约用例（test/stats-remote.test.ts 拿 remoteMethods() 对标记）。
    // 剩下这条正向断言只钉一件事：服务类没被 DCE 掉（它的服务键是字符串字面量，mangle 不动）。
    assert.match(host, /dangerGuardStats/u, "服务键不见了：装饰器那一段被摇树摇没了？");
  });
});

describe("client.js 产物能在最小 ModuleLoader 下执行", () => {
  it("按宿主模块表语义注册并执行 factory：id / inject / apply 全对", () => {
    const { code, stdout, stderr, pkgName, sharedName } = executeClientBundle();
    assert.equal(code, 0, `client.js 执行失败：\n${stderr.slice(-1200)}`);
    const result = JSON.parse(stdout) as {
      ids?: unknown;
      clientKeys?: unknown;
      inject?: unknown;
      applyType?: unknown;
      sharedCardForm?: unknown;
    };
    const { ids, clientKeys } = result;
    assert.ok(Array.isArray(ids), "子进程 stdout 缺少 ids");
    assert.ok(
      ids.every((id) => typeof id === "string"),
      "ids 不是字符串数组",
    );
    assert.deepEqual(
      ids.toSorted(),
      [pkgName, sharedName].toSorted(),
      "注册 id 必须恰为包名与 shared 供应行",
    );
    assert.ok(Array.isArray(clientKeys), "子进程 stdout 缺少 clientKeys");
    assert.ok(
      clientKeys.every((key) => typeof key === "string"),
      "clientKeys 不是字符串数组",
    );
    assert.ok(clientKeys.includes("apply"), "client.js 没有导出 apply");
    assert.ok(clientKeys.includes("inject"), "client.js 没有导出 inject");
    assert.deepEqual(
      result.inject,
      ["slots", "configForms", "locale"],
      "inject 清单必须与宿主服务名一致",
    );
    assert.equal(result.applyType, "function", "apply 必须是函数");
    assert.notEqual(
      result.sharedCardForm,
      "undefined",
      "shared 供应行没有提供 CardForm：factory 没有真正接上 shared",
    );
  });
});
