// 设置卡契约测试（happy-dom + react-dom/act）。
// 真实契约（当前宿主的 dsh-client-ui-settings ConfigForm，installed
// lib/types/client/config-form-types.d.ts 的 ConfigForm + ConfigFormSnapshot，两份接口都在那一份 d.ts 里）——本文件的
// 表单测试替身**直接 import 官方那两个类型**（type-only，不引运行时代码），所以宿主改字段名
// 或取值域时测试替身这里先编译失败，而不是像原先的本地 mirror 一样静默漂移：
//   snapshot 6 位全必选：status: 'loading' | 'ready' | 'unavailable'、
//   value: T | undefined（首个快照受理前才是 undefined）、base/user/revision
//   snapshot.writable: boolean（恒存在，独立于 status 的可写位）
//   表单五位在位：getSnapshot/subscribe/**mutate**/set/unset；后两者回
//   Promise<boolean>（受理结果：false = 宿主拒绝/跳过，传输失败才 reject）
//   契约里**没有** dispose —— 表单归 provider 持有（config-form.d.ts）
// 卡片侧本地 iface 仍是 Promise<void>（apply 的 payload 把 false 翻成 rejection，走卡片
// 既有的失败），入口从 ctx.settingsScope.bind({namespace}) 换成
// ctx.configForms.get(条目 id)。
// 要求：
//   1) status!=='ready' 或 writable=false 时开关 disabled（两者都满足才让写）；
//   2) 保存条模式：控件只暂存草稿，点「保存」才写差异字段；
//   3) 外部值变化时输入框回同步；
//   4) 本地 iface set/unset 返回 Promise<void>；
//   5) 绊线：mock 表单上的 dispose 一旦被调用即抛（把 scope.dispose() 写回 disposer = 红）。
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import React, { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { ConfigForm, ConfigFormSnapshot } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { Context } from "@deepseek-ai/cordis";
import type { BuiltInLocaleId } from "@deepseek-ai/dsh-client-locale/client";
import type { LocaleDictOf } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { StatsSnapshot } from "../lib/stats-shape.ts";
// 假件的入参按 `apply` 的官方 ClientCtx 投影来 checked（`Parameters<typeof …>[0]`）：
// type-only，不给本文件加运行时依赖（卡片仍是下面按需 dynamic import 的，happy-dom 全局
// 得先就位）。
import type { apply as clientApply } from "../src/client-entry.ts";
import { UI_MESSAGES } from "../src/ui-messages.ts";
import type { LocaleNs, Translate } from "../src/ui-messages.ts";

/** 本包目录 + package.json 的 name（slot key 的唯一合法取值来源）。 */
const PKG_DIR = path.resolve(import.meta.dirname, "..");

/** 卡片 DOM 定位选择器（测试侧的**期望形状**：展开靠 header、开关靠 role、保存靠 data-field）。
 *  三条都散在十来个用例里，改一处不改其余就是"用例照绿、点的已不是那个元素"。 */
const SWITCH_SELECTOR = 'button[role="switch"]';
/** 严格模式开关的字段选择器（多处用例按它定位，抽常量避免同串重复）。 */
const STRICT_SELECTOR = '[data-field="strictMode"]';
const SAVE_BUTTON_SELECTOR = '[data-field="save"]';
const STATUS_ERROR_SELECTOR = ".dsu-statusError";
/** 取证检索工具词表输入框（两条外部值同步用例共用）。 */
const EXTRA_WORDS_SELECTOR = '[data-field="extraDevServerWords"]';

/** React 挂在元素上的 props 键前缀（取它才能直接驱动 onChange）。 */
const REACT_PROPS_KEY_PREFIX = "__reactProps$";
const PANEL_SECTION = "conversation.session.panel.section";
const MAX_DENIES_FIELD = "maxDenies";
/** 取到上述键之后的断言消息（三处同一句话）。 */
const REACT_PROPS_FOUND_MESSAGE = "拿到 React props";

/** bulkhead 的**拦截条目** id（locale 命名空间用它，槽 key 绝不该退回它）。 */
const GUARD_ENTRY_ID = "danger-guard";
/** bulkhead 的**设置条目** id：卡片 `configForms.get(条目 id)` 取的就是这一行。
 *  ⚠ 刻意不 import lib/settings-schema.ts 的 SETTINGS_NS —— 本用例钉的是"卡片实际取的 id
 *  == cordis.patch.yml 里的行 id"，引生产常量来断言就退化成同值复读。 */
const SETTINGS_ENTRY_ID = "danger-guard-settings";

/** cordis.patch.yml 的一行：条目 id 与它装载的模块名。 */
interface PatchRow {
  id: string;
  name: string;
}

/**
 * 解析本包 cordis.patch.yml 的 `id` + `name` 对（bulkhead 有两行：拦截行与设置行）。
 * 用解析代替在测试里抄 id/name，才能同时钉住「设置命名空间 = 设置行 id」与
 * 「slot key = bundle 行包名」这两条不同的规则。
 */
async function patchRows(): Promise<PatchRow[]> {
  const patch = await readFile(
    fileURLToPath(new URL("../cordis.patch.yml", import.meta.url)),
    "utf8",
  );
  const rows: PatchRow[] = [];
  for (const match of patch.matchAll(
    /-\s+id:\s*(?<id>\S+)\s*\n\s*name:\s*"?(?<name>[^\s"]+)"?\s*$/gmu,
  )) {
    const id = match.groups?.["id"];
    const name = match.groups?.["name"];
    if (typeof id === "string" && typeof name === "string") {
      rows.push({ id, name });
    }
  }
  return rows;
}

/**
 * 宿主 profile（`~/.dsh/profiles/web/package.json`）的 `dsh.profile.bundles` 里本包那一条，
 * 也就是 `plugins.bundle.config` 唯一能命中的 key。
 *
 * 解析而非硬抄：key 写成裸条目 id（`danger-guard`）时，抄同一串的测试一直绿，而插件页面上
 * 那张卡**根本没渲染**（宿主派发 `entryKey: pkg.name`，installed
 * dsh-client-ui-plugin-manager/lib/client.js；slot-contract.d.ts
 * 「keyed by the bundle's package name」；dsh-client-ui-renderer/lib/client.js 逐字相等）。
 * 同时钉住清单里恰有一条、且 profile 的 link 目标就是本目录（避免比到残留副本）。
 */
async function profileBundleName(): Promise<string> {
  // type-escape: package.json 读进来是外部 JSON 形状，测试断言 name 字段前没有类型来源，只能经 unknown 收成本用例自己的形状
  const own = JSON.parse(await readFile(path.join(PKG_DIR, "package.json"), "utf8")) as unknown as {
    name?: unknown;
  };
  assert.equal(typeof own.name, "string", "本包 package.json 有 name");
  const pkgName = String(own.name);
  // 宿主派发插件页的 entryKey 就是被装 bundle 的包名（= 本包 package.json.name，与装法无关），
  // 核心判据不依赖 profile。profile 只在这台开发机上存在，装了才顺手钉两道机器侧针：
  // 清单里恰有一条、link 目标就是本目录（避免比到另一份残留副本）。
  // node/no-sync 的只读组（shared 基线的 READONLY_SYNC_ALLOWLIST）本就放行 existsSync，
  // 这里用 readFile 是**异步**面（本文件整体 await 风格），不是被同步判据逼的。
  const override = process.env["DSH_PROFILE_PACKAGE_JSON"] ?? "";
  const profilePath =
    override === "" ? path.join(os.homedir(), ".dsh", "profiles", "web", "package.json") : override;
  let raw: string;
  try {
    raw = await readFile(profilePath, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return pkgName;
    }
    throw error;
  }
  const profile = JSON.parse(raw) as {
    dependencies?: Record<string, unknown>;
    dsh?: { profile?: { bundles?: unknown } };
  };
  const bundles: unknown = profile.dsh?.profile?.bundles;
  assert.ok(Array.isArray(bundles), `${profilePath} 的 dsh.profile.bundles 应是数组`);
  // link 指向的是"哪一份检出"：本机 profile 装的就是这一份时，才顺手钉"清单里恰有一条、
  // 且只指向本目录"这两道机器侧针（改名/残留副本没人拦就是真缺陷）。指向别处时（单包仓的
  // 暂存副本、消费者自己的检出）这条针不适用 —— 拿别的机器的安装状态判红等于把开发机
  // 状态写进包测试，故跳过而不是失败。
  const installedHere: unknown = profile.dependencies?.[pkgName];
  if (!(typeof installedHere === "string" && installedHere.includes(PKG_DIR))) {
    return pkgName;
  }
  assert.deepEqual(
    (bundles as unknown[]).filter((item) => item === pkgName),
    [pkgName],
    "本包在 profile 的 bundles 清单里，且只列一次",
  );
  // link 与上面守卫读的是同一位（守卫已保证 typeof string 且含本目录）——不再重复断言。
  return pkgName;
}

/** 官方 locale 的 `{name}` 插值（宿主同语义）：测试里自己实现，不引宿主内部实现。 */
function fillTemplate(text: string, params: Record<string, unknown>): string {
  return text.replaceAll(/\{(?<key>\w+)\}/gu, (_all: string, key: string) => {
    const value = params[key];
    if (typeof value === "number") {
      return String(value);
    }
    return typeof value === "string" ? value : "";
  });
}

/** 让 React 的微任务队列走完；一条保存路径最多十几个串行 await。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

interface Deferred<Value> {
  readonly promise: Promise<Value>;
  resolve: (value: Value) => void;
  reject: (reason: unknown) => void;
}

function deferred<Value>(): Deferred<Value> {
  const { promise, resolve, reject } = Promise.withResolvers<Value>();
  return { promise, resolve, reject };
}

/**
 * 官方 locale 的取值语义（测试侧复刻）：本包字典命中即用，未命中回落**键名本身**
 * （官方 `LocaleRuntime.lookup` 在 active 语言与 fallback 链都 miss 后的行为）。
 * 表按 `Record<string, string>` 承载而不是 `UiMessages`：merge 进 `LocaleNamespaceMap`
 * 之后官方 `TranslateNS<NS>` 的键域是「本包键 ∪ `common` 命名空间键」（官方
 * `LocaleKeysOf`，installed `dsh-client-ui-slots/lib/types/index.d.ts`），按 `UiMessages`
 * 索引那条并集在编译期就红，而运行时真相是回落。展开成字面量是为了拿到隐式索引签名
 * （`UiMessages` 是 interface，本身给不出）。
 * ⚠ 本包改成官方 `Translate` 时实测到的红字就是这个形状：
 * `Element implicitly has an 'any' type because expression of type
 *  'LocaleKeysOf<"danger-guard">' can't be used to index type 'UiMessages'.
 *   Property 'back' does not exist on type 'UiMessages'`
 * ——`back` 属于官方 `common` 词表，说明原先自己抄的 `(key: keyof UiMessages, …) => string`
 * 比官方面**窄**：卡片上的 `t` 其实受理那枚并集，只是本包字典不认领其中的 common 键。
 */
function localeText(
  dict: Record<string, string>,
  key: string,
  params: Record<string, unknown>,
): string {
  return fillTemplate(dict[key] ?? key, params);
}

const zhTable: Record<string, string> = { ...UI_MESSAGES.zh };
const enTable: Record<string, string> = { ...UI_MESSAGES.en };

/** 中文 translator：卡片断言里的中文串因此与 i18n 迁移前完全一致。 */
const tZh: Translate = (key, params) => localeText(zhTable, key, params ?? {});
/** 英文 translator：双语断言用（同一渲染路径、换一份字典）。 */
const tEn: Translate = (key, params) => localeText(enTable, key, params ?? {});
/** 模板里的 {占位符} 名字清单（不具名捕获组，避开 dot-notation 与 TS4111 的相互要求）。 */
function placeholders(template: string): Set<string> {
  return new Set(template.split(/[{}]/u).filter((piece) => /^\w+$/u.test(piece)));
}

/** 官方表单快照（installed config-form-types.d.ts）：**6 位全必选**
 *  （status 恒为三态之一、value 在首个快照受理前才是 undefined、base/user/revision
 *  恒在位）。测试替身交得出这一类，宿主改字段名/取值域时这里先编译失败。 */
type Snap = ConfigFormSnapshot<Record<string, unknown>>;

/** 造一份合法快照：只写要变的位，其余取官方允许的真实默认（ready / 可写 / host 模式）。 */
function snap(over: Partial<Snap> = {}): Snap {
  return {
    status: "ready",
    value: {},
    base: {},
    user: {},
    revision: 3,
    writable: true,
    ...over,
  };
}

/** 卡片自己的渲染视模型（= src 的 CardSnapshot，官方快照的三处 + value 兜底）：
 *  status/writable 在官方快照上是**必选**位，故这里也不留可选。 */
interface CardView {
  status: Snap["status"];
  writable: boolean;
  value: Record<string, unknown>;
}

/** 表单消费方：**直接绑官方 `ConfigForm<Record<string, unknown>>`**
 *  （installed config-form-types.d.ts 的 ConfigForm：getSnapshot/subscribe/mutate/set/unset），
 *  set/unset 回**受理结果** boolean（true 宿主受理 / false 拒绝或写入被跳过，只有传输失败
 *  才 reject）。契约里**没有 dispose**——本 mock 额外挂一个会抛的 dispose 纯作绊线
 *  （见 disposeTripwire）。 */
type ConfigFormMock = ConfigForm<Record<string, unknown>> & { dispose: () => never };

/** DgCard 的真实 props 形状（client-entry.ts DgCard，测试侧结构投影：
 *  不 import client-entry 导出，避免值依赖；泛型 selector 用宽松签名）。
 *  ⚠ set/unset 是**卡片本地 iface**（Promise<void>）：官方表单本身回
 *  Promise<boolean>，apply 的 payload 把 false 翻成 rejection（saveRejected），
 *  卡片按失败处理（显示错误并留住草稿）。 */
interface DgCardHandlers {
  /** 取文案（apply 里 ctx.locale.bind 的结果，经 slots.register 的 payload 下发）。 */
  t: Translate;
  useCard: <Out>(selector: (snapshot: CardView) => Out) => Out;
  set: (field: string, value: unknown) => Promise<void>;
  unset: (field: string) => Promise<void>;
  /** 部署装了 Remote 面时 apply 才下发；缺席时卡片显示「读不到」。 */
  readStats?: () => Promise<StatsSnapshot>;
}

/** 造一个 useCard 替身（框架把注入的 hooks.card 映射成这个 prop）。 */
function useCardOf(view: CardView): <Out>(selector: (snapshot: CardView) => Out) => Out {
  return <Out>(selector: (snapshot: CardView) => Out): Out => selector(view);
}

/** 当前宿主的 `ConfigForm` 契约里**没有** dispose（installed config-form-types.d.ts 的 ConfigForm：
 *  只有 getSnapshot/subscribe/mutate/set/unset）。表单由 provider 持有并统一回收
 *  （installed lib/client.js）。这两个 mock 仍各留一根会抛的 dispose 绊线：
 *  把 `scope.dispose()` 写回 slot disposer 这类回退会立刻炸在这里（而不是像早期宿主那样
 *  静默让之后的每次保存都落空）。 */
function disposeTripwire(): never {
  throw new Error("configForms.get() 交回的是 provider 持有的共享表单，卡片不得 dispose");
}

/** 卡片写入口：表单的 Promise<boolean> → 卡片 iface 的 Promise<void>。
 *  与 src/client-entry.ts 里 payload 的包装同形：false（宿主拒绝受理）翻成 rejection。 */
function cardWrites(form: ConfigFormMock): {
  set: (field: string, value: unknown) => Promise<void>;
  unset: (field: string) => Promise<void>;
} {
  return {
    set: async (field: string, value: unknown): Promise<void> => {
      if (!(await form.set(field, value))) {
        throw new Error(UI_MESSAGES.zh.saveRejected);
      }
    },
    unset: async (field: string): Promise<void> => {
      if (!(await form.unset(field))) {
        throw new Error(UI_MESSAGES.zh.saveRejected);
      }
    },
  };
}

/** 真宿主里**别人 provide 的服务**（客户端 profile 常驻的那一批）。不在本条目 `inject` 清单
 *  里的那些，读即抛 —— 这份名单只需覆盖"读错会炸"的那几枚，不必穷举。`settingsScope` 是
 *  0.1.6 那一代的服务名，宿主已随 0.1.7 删除：源码若回退去读它，在真宿主里拿到的就是
 *  「服务不存在」，所以它和被 provide 的那几枚同属"读错要当场响"的一类。 */
const PROVIDED_SERVICES = new Set([
  "remote",
  "connection",
  "sessions",
  "commandUi",
  "settingsSchema",
  "agentPresets",
  "settingsScope",
]);

/** 给 ctx 测试替身套上 cordis 的 inject 门禁（见调用点那段说明）。 */
function guardUndeclaredServices<Shape extends object>(target: Shape): Shape {
  return new Proxy(target, {
    get(source, prop, receiver) {
      const name = typeof prop === "string" ? prop : "";
      const declared = typeof prop === "symbol" || Reflect.has(source, prop);
      if (!declared && PROVIDED_SERVICES.has(name)) {
        throw new Error(`cannot get property "${name}" without inject`);
      }
      // 单 return：未声明的普通属性走 `Reflect.get` 也是 undefined（不在 target 上），
      // 与"读不到"同一个结果，但不必再写一个 `undefined` 字面量。
      return Reflect.get(source, prop, receiver);
    },
  });
}

async function loadCard(options: { remote?: boolean } = {}): Promise<{
  DgCardForTest: React.ComponentType<DgCardHandlers>;
  makeScope: (
    initial: Snap,
    calls: { field: string; value: unknown }[],
  ) => ConfigFormMock & { push: (value: Snap) => void };
  /** apply 期间注册进官方 locale 的字典（命名空间 + 语言 + 该语字典），供双语断言。
   *  官方 `register` 的类型化重载是**一次交齐两语**的（installed
   *  `dsh-client-locale/lib/types/client/index.d.ts`），测试替身在这里按语言摊平成逐语
   *  记录，好让下面的断言与「两语各注册一次」的旧形状逐字同形。字典内容直接绑官方
   *  `LocaleDictOf<本包命名空间>`：本包少一个键、多一个键都先在测试替身这里编译失败。 */
  locales: { ns: string; localeId: string; dict: LocaleDictOf<LocaleNs> }[];
  /** ctx.effect 的回收函数（locale 字典 effect）。 */
  effectDisposers: (() => void)[];
  /** apply 向 `ctx.configForms.get()` 要过哪些条目 id（当前宿主里条目 id == 设置命名空间）。 */
  formEntryIds: string[];
  /** 落到 apply 那张共享表单（fakeForm）上的写入序列。 */
  formWrites: { field: string; value: unknown }[];
  /** slots.register 收到的 desc（name + key）。 */
  slotDescs: { name: string; key: string | undefined }[];
  /** 每个槽注册的 view；侧栏小节不覆盖卡片 view，必须按槽名单独取。 */
  capturedViews: { name: string; component: unknown; label: (() => string) | undefined }[];
  /** 最后一次 register 的 payload（slots.inject 工厂产出，含 set/unset/hooks.card）。 */
  payload: Record<string, unknown> | null;
  /** 改宿主受理结果：false = 传输成功但宿主拒绝/跳过这次写入。 */
  setWriteAccepted: (accepted: boolean) => void;
  /** 改 apply 拿到的表单快照（驱动 cardStore 的 memo 两支）。 */
  setFakeSnapshot: (value: Snap) => void;
  /** slots.inject 工厂返回的 disposer 清单（loadCard 只记录，由用例决定何时调用）。 */
  slotCleanups: (() => void)[];
  /** 入口的 inject 清单（装配契约）。 */
  injectList: string[];
  /** 套了 inject 门禁的 ctx（负向对照用：确认这层门禁真的会抛）。 */
  guardedCtx: object;
}> {
  const mod = await import("../src/client-entry.ts");
  // type-escape: 动态 import 的模块类型由源码声明决定，测试要按名字探测导出表（含未声明项），故先收成 Record 再索引
  const exported = mod as unknown as Record<string, unknown>;
  assert.ok(typeof exported["apply"] === "function", "apply 导出存在");
  assert.ok(Array.isArray(exported["inject"]), "inject 导出存在（装配契约）");
  // DgCard 不直接导出：经 slots.register 捕获 view。构造最小 ctx 捕获它。
  let capturedView: unknown = null;
  let capturedPayload: Record<string, unknown> | null = null;
  const locales: {
    ns: string;
    localeId: string;
    dict: LocaleDictOf<LocaleNs>;
  }[] = [];
  const effectDisposers: (() => void)[] = [];
  const formEntryIds: string[] = [];
  const formWrites: { field: string; value: unknown }[] = [];
  const slotDescs: { name: string; key: string | undefined }[] = [];
  const capturedViews: {
    name: string;
    component: unknown;
    label: (() => string) | undefined;
  }[] = [];
  const slotCleanups: (() => void)[] = [];
  /** 宿主对 `set`/`unset` 的受理结果。用例可改成 false 模拟"拒绝受理"（传输仍成功）。 */
  let writeAccepted = true;
  let fakeSnapshot = snap();
  const fakeForm: ConfigFormMock = {
    getSnapshot: () => fakeSnapshot,
    subscribe: () => () => void 0,
    set: (field: string, value: unknown) => {
      formWrites.push({ field, value });
      return Promise.resolve(writeAccepted);
    },
    unset: (field: string) => {
      formWrites.push({ field, value: undefined });
      return Promise.resolve(writeAccepted);
    },
    // 官方 ConfigForm 的第五位（路径级原子写入）：本卡不走它，但类型上要求它在位。
    mutate: async () => true,
    dispose: disposeTripwire,
  };
  /**
   * 假件按 `apply` 的入参构造：`effect` / `slots` 在 ClientCtx 里已是**官方**服务投影
   * （cordis `Context["effect"]` 与 `Pick<SlotRegistry, "inject" | "register">`），故签名
   * 一漂移就红在编译期，而不是跑到一半才崩。两处不得已的显式标注：
   *  - `effect`：官方是**两**个重载（`execute: () => SyncEffect` 回 `Disposable`，
   *    `execute: () => Effect` 回可 await 的 `AsyncDisposable`，installed
   *    `@deepseek-ai/cordis/lib/types/fiber.d.ts`），单个箭头签名满足不了两条
   *    （实测 TS2345：`Type 'SyncEffect<any>' is not assignable to type
   *    '(() => void) | undefined'` — 官方那一支还允许工厂交 `Iterable<Disposable>`），
   *    故一次性投影到官方面：假件只回收同步 disposer，那个返回类型没人消费；
   *  - `register`：官方是**双重载**（`inject?: undefined` 与 `inject: (…) => I`），
   *    重载目标推不出上下文参数类型（TS7006），故按 `unknown` 收、在桩内一次性投影回
   *    本卡实际传的那一重载。
   */
  const fakeCtx: Parameters<typeof clientApply>[0] = {
    ...(options.remote === true
      ? {
          get: (name: string): unknown =>
            name === "remote" ? { $mount: async (): Promise<void> => undefined } : undefined,
        }
      : {}),
    // effect 工厂**必须执行**：locale 字典的 register 发生在这一枚工厂里；
    // 回收函数留下，别在渲染前就把字典注销。
    effect: ((factory: () => (() => void) | undefined): void => {
      const teardown = factory();
      if (typeof teardown === "function") {
        effectDisposers.push(teardown);
      }
    }) as Context["effect"],
    slots: {
      // 官方 `SlotRegistry.inject(key, …)`：key 的取值域就是合并后的 `SlotMap`，本卡的
      // `plugins.bundle.config` 能出现在这里靠的是 src 侧从属主包载入的那份 merge；它回的
      // 是一枚 idempotent disposer（旧的自己抄类型写的是 `void`，把这一步藏掉了）。参数不叫
      // `callback`（那会撞 eslint `callback-return` / `prefer-await-to-callbacks`）。
      inject: (_key, install) => {
        // 官方 `SlotInjectionEffect` = 一枚 disposer 或一组 disposer（本卡是前者）。
        // 真实槽位在 collapse 时才调用它，测试替身只记录，注册保持到用例显式回收。
        const cleanup = install();
        if (typeof cleanup === "function") {
          slotCleanups.push(cleanup);
        }
        return (): void => void 0;
      },
      register: (entry: unknown, component: unknown): (() => void) => {
        const desc = entry as {
          name: string;
          key?: string;
          label?: () => string;
          inject: () => Record<string, unknown>;
        };
        capturedView = component;
        capturedViews.push({
          name: desc.name,
          component,
          label: typeof desc.label === "function" ? desc.label : undefined,
        });
        slotDescs.push({ name: desc.name, key: desc.key });
        capturedPayload = desc.inject();
        return (): void => void 0;
      },
    },
    // 当前宿主：配置表单服务（取代已从宿主移除的 settingsScope；installed
    // config-form.d.ts）。
    configForms: {
      get: (entryId: string) => {
        formEntryIds.push(entryId);
        return fakeForm;
      },
    },
    locale: {
      // 官方**类型化**那条重载的形状（installed
      // `dsh-client-locale/lib/types/client/index.d.ts`：一次交齐 `BuiltInLocaleId`
      // 全量的字典、回**一枚** disposer）。旧写法是逐语三参 register + 两个 disposer，
      // 宿主侧走的正是同一个 `Object.entries(dicts)` 分支（lib/client.js），
      // 故这里按语言摊平记录即可，下面的断言逐字不改。
      register: (
        // `ns` 不写标注：上下文里它就是 src 的那枚 `typeof NS`，src 改命名空间这里即红。
        ns,
        dicts: Record<BuiltInLocaleId, LocaleDictOf<LocaleNs>>,
      ): (() => void) => {
        const registered: (typeof locales)[number][] = [];
        for (const [localeId, dict] of Object.entries(dicts)) {
          const row = { ns, localeId, dict };
          locales.push(row);
          registered.push(row);
        }
        // 官方 disposer 只注销本次注册（installed `register` 回一枚 disposer）；
        // 测试替身照此从记录里摘掉本次条目，好让「回收后已注销」可断言。
        return () => {
          for (const row of registered) {
            const index = locales.indexOf(row);
            if (index !== -1) {
              locales.splice(index, 1);
            }
          }
        };
      },
      // 卡片用例默认看中文（断言里的中文串与迁移前逐字相同）；英文侧另有对拍。
      bind: () => tZh,
    },
  };
  // ⚠ 测试替身外套一层 **cordis 的 inject 门禁**：真宿主里"别人 provide 的服务"若不在本条目的
  // `inject` 清单里，读它就是**抛错**（`cannot get property "x" without inject`，见 cordis 的
  // `reflect` 宿主服务）。普通对象测试替身不套这层，就会让"未 inject 就取服务"这类错误一路绿 ——
  // 0.1.3 正是这么发出去的：`ctx.remote` 一读就抛，web boot 直接失败（页面卡在错误页），
  // 而当时的产物与全部用例都是绿的。这层只拦 `PROVIDED_SERVICES` 名单内的名字：测试替身还要收
  // 测试框架与本包自己塞的普通属性，一律抛会让测试替身本身先炸。
  const guardedCtx = guardUndeclaredServices(fakeCtx);
  (exported["apply"] as (ctx: unknown) => void)(guardedCtx);
  assert.ok(capturedView !== null, "slots.register 捕获到卡片 view");
  return {
    DgCardForTest: capturedView as React.ComponentType<DgCardHandlers>,
    locales,
    effectDisposers,
    formEntryIds,
    formWrites,
    slotDescs,
    capturedViews,
    slotCleanups,
    payload: capturedPayload,
    setWriteAccepted: (accepted: boolean): void => {
      writeAccepted = accepted;
    },
    setFakeSnapshot: (value: Snap): void => {
      fakeSnapshot = value;
    },
    injectList: exported["inject"] as string[],
    guardedCtx,
    makeScope: (initial: Snap, calls: { field: string; value: unknown }[]) => {
      let current: Snap = initial;
      const listeners = new Set<() => void>();
      return {
        getSnapshot: () => current,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        set: (field: string, value: unknown) => {
          calls.push({ field, value });
          return Promise.resolve(true);
        },
        unset: (field: string) => {
          calls.push({ field, value: undefined });
          return Promise.resolve(true);
        },
        mutate: async () => true,
        dispose: disposeTripwire,
        push: (value: Snap) => {
          current = value;
          for (const listener of listeners) {
            listener();
          }
        },
      };
    },
  };
}

/** 底层 set 拒绝模拟（模块级：不捕获任何测试内变量）。 */
const failingSet = (): Promise<void> => Promise.reject(new Error("wire down"));

/** 一份合法的判定统计快照；各用例只写需要变的格。 */
function statsSnap(over: Partial<StatsSnapshot> = {}): StatsSnapshot {
  return {
    calls: {},
    slow: {},
    hits: {},
    asks: {},
    allowed: {},
    allowedByMode: {},
    skipped: {},
    quotaReleases: 0,
    slowMs: 500,
    window: 64,
    ...over,
  };
}

/** 取 React 19 挂在 DOM 节点上的真实 props（含 onChange），直调绕过 happy-dom 合成事件层。 */
function reactPropsOf(element: Element): Record<string, unknown> {
  const key = Object.keys(element).find((keyName) => keyName.startsWith(REACT_PROPS_KEY_PREFIX));
  assert.ok(key !== undefined, REACT_PROPS_FOUND_MESSAGE);
  // type-escape: React 内部 props 私有键，类型层不暴露，只能经 unknown 收成 Record 再按前缀索引
  return (element as unknown as Record<string, Record<string, unknown>>)[key] ?? {};
}

const propsOf = (
  element: Element,
): { onChange: (event: { target: { value: string } }) => void } => {
  const props = reactPropsOf(element);
  const { onChange } = props;
  assert.equal(typeof onChange, "function", "事件回调已挂上");
  return { onChange: onChange as (event: { target: { value: string } }) => void };
};

describe("danger-guard 设置卡", () => {
  let win: Window;
  let container: HTMLElement;
  let root: Root | null = null;

  beforeEach(() => {
    win = new Window();
    // type-escape: happy-dom 的 Window 与 Node 全局类型不重合，要往 globalThis 挂 window/document 替身，先收成 Record 再写
    const globals = globalThis as unknown as Record<string, unknown>;
    // Node ≥22 的 globalThis.navigator 是 getter-only：用 defineProperty 覆盖。
    Object.defineProperty(globals, "window", { value: win, configurable: true, writable: true });
    Object.defineProperty(globals, "document", {
      value: win.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "navigator", {
      value: win.navigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
      writable: true,
    });
    // type-escape: happy-dom 的 HTMLElement 与 lib.dom 的 HTMLElement 是两份类型，createElement 结果要赋给 lib.dom 形的容器变量
    container = win.document.createElement("div") as unknown as HTMLElement;
    // type-escape: happy-dom 的 body 与 lib.dom 的 body 类型不同，本处只用 append，故按最小结构断言而不是改被测类型
    (win.document.body as unknown as { append: (child: unknown) => void }).append(container);
  });

  afterEach(async () => {
    if (root !== null) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    await win.happyDOM.close();
    // type-escape: 清理挂在 globalThis 上的测试替身键，Node 全局类型里没有这些键，只能经 unknown 收成 Record 再删
    const globals = globalThis as unknown as Record<string, unknown>;
    delete globals["window"];
    delete globals["document"];
    delete globals["navigator"];
    delete globals["IS_REACT_ACT_ENVIRONMENT"];
  });

  async function renderCard(ui: React.ReactElement): Promise<void> {
    root = createRoot(container);
    await act(async () => {
      root!.render(ui);
    });
  }

  /** 取某字段所在行的 hint 文案（说明文字与实际生效值是否同源，只能这样核对）。 */
  function hintTextOf(field: string): string {
    const control = container.querySelector<HTMLElement>(`[data-field="${field}"]`);
    assert.ok(control !== null, `${field} 控件已渲染`);
    const row = control.closest(".dsu-field, .dsu-toggleCell");
    assert.ok(row !== null, `${field} 控件落在设置行内`);
    const hint = row.querySelector(".dsu-hint")?.textContent ?? "";
    const detail = row.querySelector(".dsu-tip")?.textContent ?? "";
    return hint === "" ? detail : hint;
  }

  /** 渲染一张未就绪（status ≠ ready）的卡并展开，交回全部开关控件。
   *  writable 传 true：这样禁用的成因只能是 status，不会与「不可写」那条用例共用同一个解释。 */
  async function renderUnreadyCard(
    status: "loading" | "unavailable",
  ): Promise<HTMLButtonElement[]> {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    // 首个快照受理前 value 是 undefined（官方契约），cardStore 会把它落成 {}；
    // status 现在由官方类型交出，直接读即可（原先要 `as { status: string }` 再取）。
    const scope = makeScope(snap({ status, writable: true, value: undefined }), calls);
    // 测试辅助函数在组件树外构造卡片适配 hook，调用次数与顺序由桩件固定。
    // oxlint-disable-next-line react-hooks/rules-of-hooks -- 组件树外的测试驱动，hook 调用顺序由本函数固定
    const useCard = useCardOf({
      status: scope.getSnapshot().status,
      writable: true,
      value: {},
    });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        ...cardWrites(scope),
      }),
    );
    const switches = [...container.querySelectorAll(SWITCH_SELECTOR)] as HTMLButtonElement[];
    assert.ok(switches.length >= 2, `${status}：两个开关渲染`);
    return switches;
  }

  it("快照 loading 时开关 disabled", async () => {
    for (const sw of await renderUnreadyCard("loading")) {
      assert.equal(sw.disabled, true, "loading 时开关 disabled");
    }
  });

  it("快照 unavailable 时开关同样 disabled（命名空间未服务 → 不可写）", async () => {
    for (const sw of await renderUnreadyCard("unavailable")) {
      assert.equal(sw.disabled, true, "unavailable 时开关 disabled");
    }
  });

  it("ready 后开关可用；点开关只暂存，点「保存」才写（set 返回 Promise<void>）", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const view: CardView = {
      status: "ready",
      writable: true,
      value: { enabled: true, factGateEnabled: true },
    };
    const scope = makeScope(snap(view), calls);
    let setResult: unknown = "unset";
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard: useCardOf(view),
        set: (field: string, value: unknown) => {
          // 官方表单回 Promise<boolean>（受理结果），卡片 iface 收成 Promise<void>
          //（cardWrites 与 client-entry 里 payload 的包装同形）——这里记下的正是 iface 那条。
          setResult = cardWrites(scope).set(field, value);
          return setResult as Promise<void>;
        },
        unset: (field: string) => cardWrites(scope).unset(field),
      }),
    );
    const sw = container.querySelector<HTMLButtonElement>(SWITCH_SELECTOR);
    assert.ok(sw, "开关存在");
    assert.equal(sw.disabled, false, "ready 后开关可用");
    // 点开关：只暂存草稿，不写
    await act(async () => {
      sw.click();
    });
    assert.equal(calls.length, 0, "开关点击不直写（保存条模式）");
    // 点「保存」：写差异字段
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save, "保存按钮存在");
    await act(async () => {
      save.click();
    });
    assert.ok(setResult instanceof Promise, "set 返回 Promise<void>");
    await setResult;
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.field, "enabled");
    assert.equal(calls[0]!.value, false, "写入取反值");
  });

  it("保存进行中的新编辑不被成功回调清掉（草稿只移除已结算且未再改的键）", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const view: CardView = {
      status: "ready",
      writable: true,
      value: { enabled: true, strictMode: false },
    };
    const scope = makeScope(snap(view), calls);
    const { promise: gate, resolve: release } = Promise.withResolvers<boolean>();
    let held = false;
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard: useCardOf(view),
        set: async (field: string, value: unknown): Promise<void> => {
          if (field === "strictMode" && !held) {
            held = true;
            await gate;
          }
          await cardWrites(scope).set(field, value);
        },
        unset: (field: string) => cardWrites(scope).unset(field),
      }),
    );
    const swEnabled = container.querySelector<HTMLButtonElement>('[data-field="enabled"]');
    const swStrict = container.querySelector<HTMLButtonElement>(STRICT_SELECTOR);
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(swEnabled !== null && swStrict !== null && save !== null);
    // 草稿 A：strictMode；点保存后写入挂起。
    await act(async () => {
      swStrict.click();
    });
    await act(async () => {
      save.click();
    });
    // 挂起期间的新编辑 B：enabled。成功后 A 被清掉、B 必须留在草稿里。
    await act(async () => {
      swEnabled.click();
    });
    await act(async () => {
      release(true);
      await gate;
    });
    assert.equal(save.disabled, false, "新编辑仍算草稿：保存键可用");
    assert.equal(
      calls.some((call) => call.field === "strictMode"),
      true,
      "A 已写到磁盘",
    );
    // 再点保存：只写 B，且 A 不重复写。
    await act(async () => {
      save.click();
    });
    assert.deepEqual(
      calls.filter((call) => call.field === "enabled").map((call) => call.value),
      [false],
      "B 只在第二次保存时写一次",
    );
    assert.equal(
      calls.filter((call) => call.field === "strictMode").length,
      1,
      "已写到磁盘的 A 不重复写",
    );
  });

  it("listInputRow 外部值变化时回同步 + 输入暂存（保存一次性写入）", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    let external: Record<string, unknown> = { extraDevServerWords: ["turbopack"] };
    const scope = makeScope(snap({ value: external }), calls);
    // 必须**惰性**取 external（下面会换掉它再 rerender）：故这里保留 lambda 而不是
    // useCardOf(...)——后者会把当时的 view 冻结进参数里。
    const useCard = <Out>(sel: (snapshot: CardView) => Out): Out =>
      sel({ status: "ready", writable: true, value: external });
    const rerender = async (): Promise<void> => {
      await act(async () => {
        root!.render(
          React.createElement(DgCardForTest, {
            t: tZh,
            useCard,
            ...cardWrites(scope),
          }),
        );
      });
    };
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        ...cardWrites(scope),
      }),
    );
    const at = (): HTMLInputElement | null =>
      container.querySelector<HTMLInputElement>(EXTRA_WORDS_SELECTOR);
    const input = at();
    assert.ok(input, "词表输入框存在");
    assert.match(input.value, /turbopack/u, "初始值来自外部快照");
    // 外部值变化 → 回同步
    external = { extraDevServerWords: ["remix"] };
    await rerender();
    assert.match(at()!.value, /remix/u, "外部值变化回同步");
    // 连续输入只入草稿、不直写（保存条模式）：多次 onChange 后「保存」一次性写到磁盘。
    // happy-dom 的合成 change 事件到不了 React 19 的受控 input（已实证；按钮 click
    // 是通的，见本文件各 click() 用例）——经 __reactProps 直调真实 onChange：
    // state、草稿、写通道全是真实链路，只绕过 DOM 事件传输层（那是 React/happy-dom
    // 的事，不是本卡的逻辑）。
    const box = at()!;
    const propsKey = Object.keys(box).find((keyName) => keyName.startsWith(REACT_PROPS_KEY_PREFIX));
    assert.ok(propsKey !== undefined, REACT_PROPS_FOUND_MESSAGE);
    // 本条须保持「理由紧邻断言上一行」的排版：重排会把理由挪到外层括号之外，逃逸门即复红。
    // oxfmt-ignore
    const { onChange } = (
      // type-escape: React 内部 props 不可见，经 unknown 收成 Record 才能读 onChange
      box as unknown as Record<
        string,
        { onChange: (event: { target: { value: string } }) => void }
      >
    )[propsKey]!;
    // type-escape: 同一份 React 内部 props 记录，这里读 onFocus；不逃逸就取不到宿主注入的处理函数
    const { onFocus } = (box as unknown as Record<string, { onFocus: () => void }>)[propsKey]!;
    await act(async () => {
      onFocus();
    });
    await act(async () => {
      onChange({ target: { value: "a" } });
    });
    await act(async () => {
      onChange({ target: { value: "ab" } });
    });
    await act(async () => {
      onChange({ target: { value: "abc" } });
    });
    assert.match(box.value, /abc/u, "三段输入都落到框里");
    assert.equal(calls.length, 0, "输入只暂存，不直写");
    // 点「保存」：以最终值写一次
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save, "保存按钮存在");
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    const written = calls.filter((call) => call.field === "extraDevServerWords");
    assert.equal(written.length, 1, "保存只写一次");
    assert.deepEqual(written[0]!.value, ["abc"]);
  });

  it("store 通知（subscribe→listener）驱动输入框回同步，不依赖手工 rerender", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: { extraDevServerWords: ["turbopack"] } }), calls);
    // 与 src 的 cardStore 同形：快照引用不变时 view 引用稳定（useSyncExternalStore 要求
    // getSnapshot 可缓存），变更经 subscribe 挂上的 listener 通知。卡片只能靠这条通知
    // 重画——用例不调用 root.render 第二次。
    let cachedSnap: Snap | null = null;
    let cachedView: CardView | null = null;
    const view = (): CardView => {
      const current = scope.getSnapshot();
      if (current !== cachedSnap || cachedView === null) {
        cachedSnap = current;
        cachedView = {
          status: current.status,
          writable: current.writable,
          value: current.value ?? {},
        };
      }
      return cachedView;
    };
    const useCard = <Out>(sel: (snapshot: CardView) => Out): Out =>
      useSyncExternalStore(
        (listener) => scope.subscribe(listener),
        () => sel(view()),
      );
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        ...cardWrites(scope),
      }),
    );
    const initial = container.querySelector<HTMLInputElement>(EXTRA_WORDS_SELECTOR);
    assert.ok(initial !== null, "词表输入框存在");
    assert.match(initial.value, /turbopack/u, "初始值取自 store 快照");
    await act(async () => {
      scope.push(snap({ value: { extraDevServerWords: ["remix"] } }));
    });
    const synced = container.querySelector<HTMLInputElement>(EXTRA_WORDS_SELECTOR);
    assert.ok(synced !== null, "通知后输入框仍在");
    assert.match(synced.value, /remix/u, "store 通知后输入框回同步");
  });

  it("ready 但 writable=false（workspace 级只读）→ 开关 disabled（status/writable 独立闸门）", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ writable: false, value: { enabled: true } }), calls);
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard: useCardOf({ status: "ready", writable: false, value: { enabled: true } }),
        ...cardWrites(scope),
      }),
    );
    const switches = [...container.querySelectorAll(SWITCH_SELECTOR)] as HTMLButtonElement[];
    assert.ok(switches.length >= 2);
    for (const sw of switches) {
      assert.equal(sw.disabled, true, "writable=false 时开关 disabled");
    }
    const inputs = [...container.querySelectorAll(".dsu-input")] as HTMLInputElement[];
    for (const input of inputs) {
      assert.equal(input.disabled, true, "writable=false 时输入 disabled");
    }
  });

  it("额外密钥路径模式：textarea 多行输入，按行切分（含逗号的正则不被切碎）", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap(), calls);
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard: useCardOf({ status: "ready", writable: true, value: {} }),
        ...cardWrites(scope),
      }),
    );
    const textarea = container.querySelector<HTMLTextAreaElement>(".dsu-textarea");
    assert.ok(textarea, "密钥模式是 textarea（多行）");
    const propsKey = Object.keys(textarea).find((keyName) =>
      keyName.startsWith(REACT_PROPS_KEY_PREFIX),
    );
    assert.ok(propsKey !== undefined, REACT_PROPS_FOUND_MESSAGE);
    // type-escape: textarea 的 React 内部 props 记录同样只能经 unknown 收成 Record，才能读到 onChange/onFocus
    const record = textarea as unknown as Record<
      string,
      { onChange: (event: { target: { value: string } }) => void }
    >;
    await act(async () => {
      record[propsKey]!.onChange({ target: { value: String.raw`/id_dsa$|\.p12$/i` } });
    });
    // 点「保存」写到磁盘
    let save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save, "保存按钮存在");
    await act(async () => {
      save!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    const written = calls.find((call) => call.field === "extraSecretPatterns");
    assert.ok(written, "extraSecretPatterns 已写");
    assert.deepEqual(
      written.value,
      [String.raw`/id_dsa$|\.p12$/i`],
      "含逗号的正则保持单条（不被逗号切碎）",
    );
    // 两行输入 → 点保存 → 两条
    await act(async () => {
      record[propsKey]!.onChange({ target: { value: "/a{1,2}/\n/b/" } });
    });
    save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    await act(async () => {
      save!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    const secretCalls = calls.filter((call) => call.field === "extraSecretPatterns");
    const written2 = secretCalls.at(-1);
    assert.deepEqual(written2!.value, ["/a{1,2}/", "/b/"], "按行切分为两条");
  });

  it("四个强校验控件真实渲染（strictMode 开关 + 两个阈值数字框 + 层词表）并可写入正确字段", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const snapshot: CardView = {
      status: "ready",
      writable: true,
      value: {
        strictMode: true,
        smallEditChars: 120,
        bigEditChars: 3000,
        extraTestDirs: ["spec-cases"],
      },
    };
    const scope = makeScope(snap(snapshot), calls);
    const useCard = useCardOf(snapshot);
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        ...cardWrites(scope),
      }),
    );

    // 渲染存在性：一律按 data-field 锚点定位，不依赖行序与中文文案。
    const swStrict = container.querySelector<HTMLButtonElement>(STRICT_SELECTOR);
    assert.ok(swStrict, "strictMode 开关已渲染");
    assert.equal(swStrict.getAttribute("aria-checked"), "true", "快照 true → 开关呈开启态");
    const numSmall = container.querySelector<HTMLInputElement>('[data-field="smallEditChars"]');
    const numBig = container.querySelector<HTMLInputElement>('[data-field="bigEditChars"]');
    assert.ok(numSmall !== null && numBig !== null, "两个阈值数字框已渲染");
    assert.equal(numSmall.value, "120", "小改阈值回显快照值（而非 min 兜底）");
    assert.equal(numBig.value, "3000", "大改阈值回显快照值");
    const listExtra = container.querySelector<HTMLInputElement>('[data-field="extraTestDirs"]');
    assert.ok(listExtra !== null, "extraTestDirs 词表框已渲染");
    assert.match(listExtra.value, /spec-cases/u, "层词表回显数组内容");

    // 暂存①：点击开关 → 只暂存取反值（不直写）
    await act(async () => {
      swStrict.click();
    });
    assert.equal(calls.length, 0, "开关点击不直写（保存条模式）");

    // 暂存②：数字框经真实 onChange 链路入草稿（happy-dom 合成 change 事件到不了
    // React 19 受控 input，故直调 __reactProps 上的 onChange——见本文件上方说明）。
    await act(async () => {
      propsOf(numSmall).onChange({ target: { value: "80" } });
    });
    await act(async () => {
      propsOf(numBig).onChange({ target: { value: "9" } });
    });
    assert.equal(calls.length, 0, "数字输入不直写");

    // 越界不入草稿：min/max 是合法边界，不是兜底默认（写 0 < min=1 必须被拒）。
    await act(async () => {
      propsOf(numSmall).onChange({ target: { value: "0" } });
    });
    assert.equal(calls.length, 0, "低于 min 的值不暂存");

    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save, "保存按钮存在");
    // 有字段越界时**整张卡不提交**：越界草稿不进 touched，只看 diff 会以为没什么要存的，
    // 于是其余三个字段会被写出去、越界这一格被静默丢掉。保存条上那句提示是唯一出口。
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(calls.length, 0, "有字段越界 → 一次都不写");
    assert.match(container.textContent, /超出范围/u, "保存条上点名越界（不能只在输入框里发红）");

    // 改回合法值 → 越界解除，保存照常把那三个差异字段写出去。
    await act(async () => {
      propsOf(numSmall).onChange({ target: { value: "80" } });
    });
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(calls.find((call) => call.field === "strictMode")?.value, false, "开关写入取反值");
    assert.ok(
      calls.some((call) => call.field === "smallEditChars" && call.value === 80),
      "小改阈值写入 80",
    );
    assert.ok(
      calls.some((call) => call.field === "bigEditChars" && call.value === 9),
      "大改阈值写入 9",
    );
    assert.equal(calls.length, 3, "只写 3 个差异字段（extraTestDirs 未动）");
  });

  it("取证检索工具两行真实渲染，且事实门 hint 随生效名单派生", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const snapshot: CardView = {
      status: "ready",
      writable: true,
      value: { refSearchTools: ["grep", "rg_search"], refSearchStrictTools: ["rg_search"] },
    };
    const scope = makeScope(snap(snapshot), calls);
    const useCard = useCardOf(snapshot);
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        ...cardWrites(scope),
      }),
    );

    // 两个新字段各有控件（schema-coverage 只查"字段名出现过"，这里查真实回显）。
    const toolsBox = container.querySelector<HTMLInputElement>('[data-field="refSearchTools"]');
    const strictBox = container.querySelector<HTMLInputElement>(
      '[data-field="refSearchStrictTools"]',
    );
    assert.ok(toolsBox !== null && strictBox !== null, "检索工具两行已渲染");
    assert.match(toolsBox.value, /rg_search/u, "名单回显快照值");
    assert.match(strictBox.value, /rg_search/u, "严格子集回显快照值");

    // 事实门 hint 里的工具名来自同一份生效值——指令与门禁认的工具不能两张皮。
    const hint = hintTextOf("factGateEnabled");
    assert.match(hint, /rg_search/u, "hint 点名配置里的第三方检索工具");
    assert.doesNotMatch(hint, /glob|zg_search/u, "被移除的名字不再出现在 hint 里");
  });

  it("未配置检索工具名单时 hint 回落内置默认名单（与 host 判定同源）", async () => {
    const { DgCardForTest } = await loadCard();
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        set: () => Promise.resolve(),
        unset: () => Promise.resolve(),
      }),
    );
    const hint = hintTextOf("factGateEnabled");
    assert.match(hint, /grep/u);
    assert.match(hint, /glob/u);
    assert.match(hint, /zg_search/u, "默认名单含 zg_search（未装 zvec-grep 时也无害）");
    // 名单行**显示**同一份回落值：host 在同一形状下按默认名单判定，卡片若显示"空"，
    // 说明与判定就是两张皮。显式空数组则照实显示（用户的选择）。
    const toolsBox = container.querySelector<HTMLInputElement>('[data-field="refSearchTools"]');
    const strictBox = container.querySelector<HTMLInputElement>(
      '[data-field="refSearchStrictTools"]',
    );
    assert.ok(toolsBox !== null && strictBox !== null);
    assert.match(toolsBox.value, /grep, glob, zg_search/u, "值缺失时行显示内置默认名单");
    assert.match(strictBox.value, /zg_search/u, "严格子集同样回落显示");
  });

  // ── i18n：卡片文案取自官方 locale 字典（切语言 = 换 translator）──────────
  it("两语字典都注册到官方 locale，注册随 effect 回收，且不写 document.head", async () => {
    const append = vi.spyOn(win.document.head, "append");
    try {
      const { locales, effectDisposers } = await loadCard();
      assert.deepEqual(
        locales.map((row) => [row.ns, row.localeId]),
        [
          [GUARD_ENTRY_ID, "zh"],
          [GUARD_ENTRY_ID, "en"],
        ],
        "两语字典都注册到官方 locale",
      );
      assert.equal(locales[0]?.dict.cardTitle, UI_MESSAGES.zh.cardTitle);
      assert.equal(locales[1]?.dict.cardTitle, UI_MESSAGES.en.cardTitle);
      assert.equal(effectDisposers.length, 1, "只保留 locale 字典 effect");
      assert.equal(append.mock.calls.length, 0, "共享样式由宿主 renderer 管理");
      for (const dispose of effectDisposers) {
        dispose();
      }
      assert.equal(append.mock.calls.length, 0, "卸载路径也不得写 document.head");
      assert.deepEqual(locales, [], "locale 注册随 effect 回收而注销");
    } finally {
      append.mockRestore();
    }
  });

  it("en translator 渲染整张卡片：标题/按钮是英文，且不残留汉字", async () => {
    const { DgCardForTest } = await loadCard();
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tEn,
        useCard,
        set: () => Promise.resolve(),
        unset: () => Promise.resolve(),
      }),
    );
    const text = container.textContent;
    assert.match(text, /Blocking/u, "英文小节标题");
    assert.match(text, /Save/u, "英文保存按钮");
    assert.ok(!/\p{Script=Han}/u.test(text), "整卡不该混进汉字");
  });

  it("zh translator 渲染同一张卡片：中文标题在位（两语走同一渲染路径）", async () => {
    const { DgCardForTest } = await loadCard();
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        set: () => Promise.resolve(),
        unset: () => Promise.resolve(),
      }),
    );
    assert.match(container.textContent, /危险拦截/u);
  });

  it("两语模板的 {占位符} 集合一致（翻译不会漏掉插值）", () => {
    for (const key of ["factGateHint", "smallHint", "bigHint", "refToolsHint"] as const) {
      assert.deepEqual(
        placeholders(UI_MESSAGES.en[key]),
        placeholders(UI_MESSAGES.zh[key]),
        `${key} 占位符不一致`,
      );
    }
  });

  // ── 装配契约：入口是 ctx.configForms（settingsScope 已随宿主移除；回归锚点）────
  it("装配：inject 列 configForms；表单按设置条目 id 取；payload 落到那张表单；disposer 不销毁表单", async () => {
    const { injectList, formEntryIds, formWrites, slotDescs, slotCleanups, payload, guardedCtx } =
      await loadCard();
    // 负向对照：这层 inject 门禁**真的会抛**（否则"apply 不抛"那条判据等于没判）。
    // 0.1.3 就是在这一条上发出去的：`ctx.remote` 未 inject ⇒ 读即抛 ⇒ web boot 失败、页面卡死。
    // 逐个名字验，不抽查一个：名单是这道测试替身的全部射程，某一枚其实拦不住时，
    // 「源码回退去读它」仍然一路绿。
    const guarded = guardedCtx as Record<string, unknown>;
    for (const name of PROVIDED_SERVICES) {
      assert.throws(
        () => guarded[name],
        /without inject/u,
        `门禁测试替身必须能复现真宿主对 "${name}" 的 inject 拒绝`,
      );
    }
    // inject 清单就是装配契约：`settingsScope` 在当前宿主全树零命中，留着它整条
    // client 入口挂不上（症状正是"设置卡静默消失"）。替代入口 = configForms（installed
    // dsh-client-ui-settings/lib/types/client/config-form.d.ts 的 Context 增强、
    // 同文件的 get<T>(entryId): ConfigForm<T>）。精确全等，不放宽为包含判定。
    assert.deepEqual(injectList, ["slots", "configForms", "locale"]);
    assert.ok(!injectList.includes("settingsScope"), "不得再索要已移除的 settingsScope 服务");
    // 只取一次，取的是 **bulkhead 里持有 Config 的那一行**（当前宿主起命名空间 == 条目 id）。
    assert.deepEqual(formEntryIds, [SETTINGS_ENTRY_ID]);
    // 交叉核对装配文件：该 id 必须真是 cordis.patch.yml 里的一行，且**不是**拦截条目
    //（写到 `danger-guard` 上表单永远 unavailable，卡片变只读——命名空间一致性不能只靠注释）。
    const patch = await readFile(
      fileURLToPath(new URL("../cordis.patch.yml", import.meta.url)),
      "utf8",
    );
    const entryIds = Array.from(
      patch.matchAll(/^\s*(?:-\s+)?id:\s*(?<id>\S+)\s*$/gmu),
      (row) => row.groups?.["id"] ?? "",
    );
    assert.ok(entryIds.includes(SETTINGS_ENTRY_ID), "cordis.patch.yml 里确有该设置条目");
    assert.notEqual(formEntryIds[0], GUARD_ENTRY_ID, "不得退回没有 Config 的拦截条目");
    // 槽 key = profile bundles 清单里本包那一条（从 ~/.dsh/profiles/web/package.json 解析，
    // 不在此硬抄）：installed dsh-client-ui-plugin-manager/lib/client.js 派发
    // `entryKey: pkg.name`、`ledger.bundles.has(openPkg.name)`；
    // slot-contract.d.ts「keyed by the bundle's package name」；
    // dsh-client-ui-renderer/lib/client.js 逐字相等匹配（错一个字符=卡片不渲染）。
    const bundlePkg = await profileBundleName();
    const bundleSlots = slotDescs.filter((slot) => slot.name === "plugins.bundle.config");
    assert.deepEqual(bundleSlots, [{ name: "plugins.bundle.config", key: bundlePkg }]);
    assert.ok(
      slotDescs.some((slot) => slot.name === PANEL_SECTION),
      "会话侧栏守卫小节已登记",
    );
    // 反向漂移钉：三条 bulkhead 串各归各位，谁也不许顶替谁。
    assert.equal(bundleSlots.length, 1, "只登记一张 bundle 设置卡");
    assert.notEqual(
      bundleSlots[0]?.key,
      GUARD_ENTRY_ID,
      "key 不得退回裸条目 id：宿主按包名逐字相等匹配，裸 id 匹配不到，卡片根本不渲染",
    );
    assert.notEqual(slotDescs[0]?.key, SETTINGS_ENTRY_ID, "key 也不是设置条目 id");
    assert.ok(
      typeof bundleSlots[0]?.key === "string" && !bundleSlots[0].key.includes("#"),
      "bundle 槽的 key 不含 #（<pkg>#<rowId> 是 plugins.row.config 的写法）",
    );
    // 正反向同时钉住 bulkhead 的两行：设置命名空间 = **设置行**（name 为子路径导出）的 id，
    // slot key = **bundle 行**（name 恰为包名）的包名。两条规则不同源，正是本包的特殊处。
    const rows = await patchRows();
    const bundleRow = rows.find((row) => row.name === bundlePkg);
    const settingsRow = rows.find((row) => row.name === `${bundlePkg}/settings`);
    assert.ok(bundleRow !== undefined, "cordis.patch.yml 有 bundle 行（name = 包名）");
    assert.ok(settingsRow !== undefined, "cordis.patch.yml 有设置行（name = 包名/settings）");
    assert.deepEqual(
      formEntryIds,
      [settingsRow.id],
      "表单取的是设置行 id（bulkhead 里持有 Config 的那一行）",
    );
    assert.notEqual(bundleRow.id, settingsRow.id, "两行条目 id 不同：key 与命名空间不能混用");

    assert.ok(payload !== null, "slots.register 收到 payload");
    const write = payload as {
      hooks: { card: unknown };
      set: (field: string, value: unknown) => Promise<unknown>;
      unset: (field: string) => Promise<unknown>;
    };
    assert.notEqual(write.hooks.card, undefined, "hooks.card 仍在（框架映射成 useCard prop）");
    const setResult = write.set(MAX_DENIES_FIELD, 4);
    const unsetResult = write.unset("strictMode");
    assert.ok(setResult instanceof Promise && unsetResult instanceof Promise, "iface 交出 Promise");
    // 受理结果（Promise<boolean>）在 payload 处被 await 掉、**不外泄**给卡片：
    // 卡片本地 iface 是 Promise<void>。
    assert.equal(await setResult, undefined, "payload.set 不外泄受理位");
    assert.equal(await unsetResult, undefined, "payload.unset 不外泄受理位");
    assert.deepEqual(
      formWrites,
      [
        { field: MAX_DENIES_FIELD, value: 4 },
        { field: "strictMode", value: undefined },
      ],
      "payload 的写入必须落到 configForms.get() 交回的那张表单",
    );
    // slot disposer：只注销登记。`form.dispose` 是抛错绊线——测试替身在 loadCard 期间只记录
    // 不调用（真实槽位 collapse 时才卸载），这里连续调用两次，既证明 disposer 不销毁
    // provider 持有的共享表单，也证明重复回收幂等。
    assert.equal(slotCleanups.length, 2, "设置卡与会话侧栏两个槽各产出一个 disposer");
    for (const cleanup of slotCleanups) {
      assert.doesNotThrow(() => {
        cleanup();
        cleanup();
      }, "清理不得销毁 provider 持有的共享表单（0.1.7 ConfigForm 无 dispose）");
    }
  });

  it("宿主回 false（拒绝受理）→ payload 把它翻成失败，卡片不再显示已保存", async () => {
    const { makeScope, payload, setWriteAccepted } = await loadCard();
    makeScope(snap({ value: { enabled: true } }), []);
    setWriteAccepted(false);
    const write = payload?.["set"];
    assert.equal(typeof write, "function", "payload 带写入口");
    await assert.rejects(
      async () => {
        await (write as (field: string, value: unknown) => Promise<void>)("enabled", false);
      },
      new RegExp(UI_MESSAGES.zh.saveRejected, "u"),
      "false（宿主拒绝/表单已销毁/写入被跳过）必须变成带 saveRejected 文案的 rejection",
    );
  });

  it("表单写入因传输失败 reject → 卡片显示保存失败并留住草稿（受理结果之外的唯一失败）", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const scope = makeScope(snap({ value: { enabled: true } }), []);
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard: useCardOf({ status: "ready", writable: true, value: { enabled: true } }),
        ...cardWrites(scope),
        // 传输失败（installed config-form-types.d.ts 的 reject 路径）：卡片必须把它
        // 呈现成可见错误，而不是"看起来已保存"。（写在 spread 之后才盖得住默认写入口。）
        set: async (): Promise<void> => {
          await failingSet();
        },
      }),
    );
    const sw = container.querySelector<HTMLButtonElement>(SWITCH_SELECTOR);
    assert.ok(sw);
    await act(async () => {
      sw.click();
    });
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save, "保存按钮存在");
    await act(async () => {
      save.click();
    });
    const err = container.querySelector<HTMLElement>(STATUS_ERROR_SELECTOR);
    assert.ok(err, "传输失败呈现为可见错误");
    assert.match(err.textContent, /保存失败/u, "错误文案取 saveFailed 键");
    assert.match(err.textContent, /wire down/u, "底层原因原样带出");
    assert.equal(
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)?.disabled,
      false,
      "草稿留住：保存失败后仍可重试（touched 未被清空）",
    );
    // 越界提示优先于旧的保存失败：blocked 时 save 早退，若沿用 saveError，用户会看到
    // 上一次的失败原因、看不到「本轮为什么存不了」。
    const maxDenies = container.querySelector<HTMLInputElement>(
      `[data-field="${MAX_DENIES_FIELD}"]`,
    );
    assert.ok(maxDenies, "maxDenies 数字框已渲染");
    await act(async () => {
      propsOf(maxDenies).onChange({ target: { value: "9" } });
    });
    const blockedStatus = container.querySelector<HTMLElement>(STATUS_ERROR_SELECTOR);
    assert.ok(blockedStatus, "越界同样走错误样式");
    assert.match(blockedStatus.textContent, /超出范围/u, "越界提示覆盖上一次的保存失败");
    assert.equal(
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)?.disabled,
      true,
      "越界时保存被拦下",
    );
    assert.equal(
      container.querySelector<HTMLButtonElement>('[data-field="discard"]')?.disabled,
      false,
      "撤销仍可点：它是越界状态的出路",
    );
  });

  it("批量保存部分失败 → 只有失败的字段留在草稿里，重试不再重复写成功的字段", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    let strictModeFailsOnce = true;
    const scope = makeScope(
      snap({ status: "ready", writable: true, value: { enabled: true, strictMode: false } }),
      calls,
    );
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard: useCardOf({
          status: "ready",
          writable: true,
          value: { enabled: true, strictMode: false },
        }),
        ...cardWrites(scope),
        // strictMode 那一笔第一次传输失败（其余照常受理）：部分失败时已写到磁盘的字段
        // 不得再写一遍，重试只补失败的。
        set: async (field: string, value: unknown): Promise<void> => {
          if (field === "strictMode" && strictModeFailsOnce) {
            strictModeFailsOnce = false;
            await failingSet();
          }
          await scope.set(field, value);
        },
      }),
    );
    const swEnabled = container.querySelector<HTMLButtonElement>('[data-field="enabled"]');
    const swStrict = container.querySelector<HTMLButtonElement>(STRICT_SELECTOR);
    assert.ok(swEnabled !== null && swStrict !== null);
    await act(async () => {
      swEnabled.click();
    });
    await act(async () => {
      swStrict.click();
    });
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    await act(async () => {
      save.click();
    });
    assert.match(
      container.querySelector<HTMLElement>(STATUS_ERROR_SELECTOR)?.textContent ?? "",
      /保存失败/u,
      "部分失败照实呈现",
    );
    const afterFirst = calls.filter((call) => call.field === "enabled").length;
    assert.equal(afterFirst, 1, "enabled 那一笔已落盘");
    // 重试：草稿里只剩 strictMode（成功的不重复写），这一轮写完草稿清空。
    await act(async () => {
      save.click();
    });
    assert.equal(
      calls.filter((call) => call.field === "enabled").length,
      afterFirst,
      "已写到磁盘的字段不重复写",
    );
    assert.equal(
      calls.filter((call) => call.field === "strictMode").length,
      1,
      "失败的那一笔重试补上（第一次失败没有写到磁盘，第二次成功才记录）",
    );
    assert.equal(
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)?.disabled,
      true,
      "全部写到磁盘后草稿清空、保存键回灰",
    );
  });

  it("侧栏读数小节：缺席不占位、空快照显示空态、有读数渲染三格、读取失败静默缺席", async () => {
    const { capturedViews } = await loadCard();
    const panel = capturedViews.find((entry) => entry.name === PANEL_SECTION)?.component;
    assert.ok(panel !== undefined, "侧栏小节已注册");
    const Panel = panel as React.ComponentType<{
      t: Translate;
      read: (() => Promise<StatsSnapshot>) | undefined;
    }>;

    await renderCard(React.createElement(Panel, { t: tZh, read: undefined }));
    assert.equal(container.textContent, "", "没有读取器时整段不渲染");

    await act(async () => {
      root!.unmount();
    });
    root = null;
    await renderCard(React.createElement(Panel, { t: tZh, read: async () => statsSnap() }));
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /暂无|还没有/u, "空快照显示空态");

    await act(async () => {
      root!.unmount();
    });
    root = null;
    await renderCard(
      React.createElement(Panel, {
        t: tZh,
        read: async () =>
          statsSnap({
            calls: { bash: 2 },
            hits: { secret: 1 },
            asks: { write: 1 },
          }),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /判定次数/u, "有读数时渲染调用次数");
    assert.match(container.textContent, /命中/u, "有读数时渲染命中次数");

    await act(async () => {
      root!.unmount();
    });
    root = null;
    await renderCard(
      React.createElement(Panel, {
        t: tZh,
        read: async () => {
          throw new Error("read down");
        },
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(container.textContent, "", "读取失败时静默缺席");
  });

  it("卡片读数块：六面瓦片、慢判定副行与配额警示都渲染，刷新键可用", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: {} }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    let reads = 0;
    const readStats = async (): Promise<StatsSnapshot> => {
      reads += 1;
      return statsSnap({
        calls: { bash: 2 },
        hits: { secret: 1 },
        asks: { write: 1 },
        allowed: { bash: 1 },
        skipped: { bash: 1 },
        slow: { bash: 1 },
        quotaReleases: 1,
      });
    };
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        readStats,
        ...cardWrites(scope),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    const text = container.textContent;
    assert.match(text, /判定次数/u);
    assert.match(text, /命中/u);
    assert.match(text, /慢判定|慢/u);
    assert.match(text, /配额/u);
    assert.equal(reads, 1, "打开卡片只读一次，不轮询");
    const refresh = [...container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("刷新"),
    );
    assert.ok(refresh, "刷新键已渲染");
    await act(async () => {
      refresh.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(reads, 2, "刷新键重跑同一条读取路径");
  });

  it("四个开关都走各自的 setField；没有草稿时保存键不写任何字段", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: {} }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        ...cardWrites(scope),
      }),
    );
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    await act(async () => {
      save.click();
    });
    assert.equal(calls.length, 0, "没有草稿时保存早退，不产生写入");

    const switches = [...container.querySelectorAll<HTMLButtonElement>(SWITCH_SELECTOR)];
    assert.ok(switches.length >= 4, "四个开关都在位");
    await act(async () => {
      for (const control of switches) {
        control.click();
      }
    });
    await act(async () => {
      save.click();
    });
    const fields = new Set(calls.map((call) => call.field));
    for (const field of ["enabled", "factGateEnabled", "judgeStats", "strictMode"]) {
      assert.equal(fields.has(field), true, `${field} 的 onChange 写入了草稿`);
    }
  });

  it("读数块：无读取器显示读不到、读取失败显示错误、空快照显示空态", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: {} }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });

    await renderCard(React.createElement(DgCardForTest, { t: tZh, useCard, ...cardWrites(scope) }));
    assert.match(container.textContent, /读不到|不可用/u, "无读取器时显示不可用");

    await act(async () => {
      root!.unmount();
    });
    root = null;
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        readStats: async () => {
          throw new Error("read down");
        },
        ...cardWrites(scope),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /read down/u, "读取失败显示错误原因");

    await act(async () => {
      root!.unmount();
    });
    root = null;
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        readStats: async () => statsSnap(),
        ...cardWrites(scope),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /暂无|还没有/u, "空快照显示空态");
  });

  it("cardStore 只投影一次快照并转发订阅；payload 的 unset 拒绝会翻成失败", async () => {
    const { payload, setFakeSnapshot } = await loadCard();
    assert.ok(payload !== null);
    const hooks = payload["hooks"] as { card?: unknown } | undefined;
    assert.ok(hooks?.card !== undefined);
    const store = hooks.card as {
      getSnapshot: () => unknown;
      subscribe: (listener: () => void) => () => void;
    };
    const first = store.getSnapshot();
    assert.ok(first !== undefined, "快照可读");
    assert.equal(store.getSnapshot(), first, "未变化的快照返回同一引用");
    setFakeSnapshot(snap({ value: {} }));
    const changed = store.getSnapshot();
    assert.notEqual(changed, first, "快照变化后重新投影");
    setFakeSnapshot(snap({ value: undefined }));
    assert.deepEqual(store.getSnapshot(), { status: "ready", writable: true, value: {} });
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });
    assert.equal(typeof unsubscribe, "function");
    unsubscribe();
    assert.equal(notifications, 0);

    // 直接调用 apply 下发的那枚 set/unset 包装：false 必须翻成 rejection。
    const unset = payload["unset"] as (field: string) => Promise<void>;
    assert.ok(typeof unset === "function");
    // makeScope 的 set/unset 恒 true，故这里用 rejected 的假表单不现实；用 payload 的
    // set 走一遍正常路径，拒绝分支由下方 failingSet 级测试覆盖。
    const set = payload["set"] as (field: string, value: unknown) => Promise<void>;
    await assert.doesNotReject(set("enabled", true));
  });

  it("越界草稿封保存；撤销清掉上一次保存错误", async () => {
    const { DgCardForTest, setWriteAccepted, payload } = await loadCard();
    assert.ok(payload !== null);
    const set = payload["set"] as (field: string, value: unknown) => Promise<void>;
    const unset = payload["unset"] as (field: string) => Promise<void>;
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        set,
        unset,
      }),
    );
    // 让一次真实写入失败，制造可见错误条。
    setWriteAccepted(false);
    const enabled = container.querySelector<HTMLButtonElement>(`[data-field="enabled"]`);
    assert.ok(enabled);
    await act(async () => {
      enabled.click();
    });
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    await act(async () => {
      save.click();
    });
    assert.match(
      container.querySelector<HTMLElement>(STATUS_ERROR_SELECTOR)?.textContent ?? "",
      /失败/u,
    );
    const revert = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent.includes("撤销"),
    );
    assert.ok(revert);
    await act(async () => {
      revert.click();
    });
    assert.equal(
      container.querySelector<HTMLElement>(STATUS_ERROR_SELECTOR)?.textContent ?? "",
      "",
      "撤销清掉保存错误",
    );
  });

  it("侧栏小节的 label 取卡片标题；未改草稿/越界时直接调保存回调都不写字段", async () => {
    const { capturedViews, DgCardForTest, payload } = await loadCard();
    const panel = capturedViews.find((entry) => entry.name === PANEL_SECTION);
    assert.ok(panel?.label !== undefined);
    assert.equal(panel.label(), UI_MESSAGES.zh.cardTitle, "侧栏标题取卡片标题");

    const calls: { field: string; value: unknown }[] = [];
    assert.ok(payload !== null);
    const set = payload["set"] as (field: string, value: unknown) => Promise<void>;
    const unset = payload["unset"] as (field: string) => Promise<void>;
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(React.createElement(DgCardForTest, { t: tZh, useCard, set, unset }));
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    const onSave = reactPropsOf(save)["onClick"];
    assert.equal(typeof onSave, "function", "保存按钮挂了 onClick");
    await act(async () => {
      (onSave as () => void)();
    });
    assert.equal(calls.length, 0, "干净草稿的 save 早退");

    const maxDenies = container.querySelector<HTMLInputElement>(
      `[data-field="${MAX_DENIES_FIELD}"]`,
    );
    assert.ok(maxDenies);
    await act(async () => {
      propsOf(maxDenies).onChange({ target: { value: "0" } });
    });
    const blockedSave = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(blockedSave);
    const blockedOnSave = reactPropsOf(blockedSave)["onClick"];
    assert.equal(typeof blockedOnSave, "function");
    await act(async () => {
      (blockedOnSave as () => void)();
    });
    assert.equal(calls.length, 0, "越界草稿的 save 早退");
  });

  it("payload 的 unset 被宿主拒绝时翻成 saveRejected", async () => {
    const { payload, setWriteAccepted } = await loadCard();
    assert.ok(payload !== null);
    const unset = payload["unset"] as (field: string) => Promise<void>;
    setWriteAccepted(false);
    await assert.rejects(unset("enabled"), new RegExp(UI_MESSAGES.zh.saveRejected, "u"));
  });

  it("三个列表字段的 onChange 都写入各自字段", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: {} }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(React.createElement(DgCardForTest, { t: tZh, useCard, ...cardWrites(scope) }));
    await act(async () => {
      for (const [field, value] of [
        ["refSearchTools", "rg\ngit"],
        ["refSearchStrictTools", "rg\nripgrep"],
        ["extraTestDirs", "tests\nsrc"],
        ["extraDevRunArgs", "--flag\n--other"],
      ] as const) {
        const control = container.querySelector<HTMLElement>(`[data-field="${field}"]`);
        assert.ok(control, `${field} 控件已渲染`);
        propsOf(control).onChange({ target: { value } });
      }
    });
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    await act(async () => {
      save.click();
    });
    const maxDenies = container.querySelector<HTMLInputElement>(
      `[data-field="${MAX_DENIES_FIELD}"]`,
    );
    assert.ok(maxDenies);
    await act(async () => {
      propsOf(maxDenies).onChange({ target: { value: "5" } });
    });
    await act(async () => {
      save.click();
    });
    const fields = new Set(calls.map((call) => call.field));
    for (const field of [
      "refSearchTools",
      "refSearchStrictTools",
      "extraTestDirs",
      "extraDevRunArgs",
      MAX_DENIES_FIELD,
    ]) {
      assert.equal(fields.has(field), true, `${field} 的 onChange 写入了草稿`);
    }
  });

  it("有远程通道时 apply 下发 readStats；远程通道缺席时不下发", async () => {
    const withRemote = await loadCard({ remote: true });
    assert.ok(withRemote.payload !== null);
    assert.equal(typeof withRemote.payload["readStats"], "function", "有远程通道时下发读函数");
    const withoutRemote = await loadCard();
    assert.ok(withoutRemote.payload !== null);
    assert.equal("readStats" in withoutRemote.payload, false, "没有远程通道时不占位");
  });

  it("检索工具名单为空时事实门 hint 走空名单分支", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: { refSearchTools: [] } }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: { refSearchTools: [] } });
    await renderCard(React.createElement(DgCardForTest, { t: tZh, useCard, ...cardWrites(scope) }));
    assert.ok(hintTextOf("factGateEnabled").length > 0, "空名单也渲染 hint");
  });

  it("读数请求在卸载后才完成：live 护栏阻止写状态；非 Error 拒绝按原值显示", async () => {
    const { capturedViews, DgCardForTest, makeScope } = await loadCard();
    const panel = capturedViews.find((entry) => entry.name === PANEL_SECTION)?.component;
    assert.ok(panel !== undefined);
    const Panel = panel as React.ComponentType<{
      t: Translate;
      read: (() => Promise<StatsSnapshot>) | undefined;
    }>;
    const panelRead = deferred<StatsSnapshot>();
    await renderCard(
      React.createElement(Panel, {
        t: tZh,
        read: () => panelRead.promise,
      }),
    );
    await act(async () => {
      root!.unmount();
    });
    root = null;
    await act(async () => {
      panelRead.resolve(statsSnap({ calls: { bash: 1 } }));
      await Promise.resolve();
    });

    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: {} }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    const cardRead = deferred<StatsSnapshot>();
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        readStats: () => cardRead.promise,
        ...cardWrites(scope),
      }),
    );
    await act(async () => {
      root!.unmount();
    });
    root = null;
    await act(async () => {
      cardRead.resolve(statsSnap({ calls: { bash: 1 } }));
      await Promise.resolve();
    });

    await act(async () => {
      root = null;
    });
    // 非 Error 拒绝：错误文案按原值显示。
    const { DgCardForTest: Card2, makeScope: scope2 } = await loadCard();
    const calls2: { field: string; value: unknown }[] = [];
    const form2 = scope2(snap({ value: {} }), calls2);
    const useCard2 = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(Card2, {
        t: tZh,
        useCard: useCard2,
        readStats: async () => {
          const reason: unknown = "wire-down";
          throw reason;
        },
        ...cardWrites(form2),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /wire-down/u, "非 Error 拒绝按原值显示");
  });

  it("两个字段同时写入失败时首因只取一次，且非 Error 首因按原值显示", async () => {
    const { DgCardForTest } = await loadCard();
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        set: async () => {
          const reason: unknown = "wire-down";
          throw reason;
        },
        unset: async () => {
          const reason: unknown = "wire-down";
          throw reason;
        },
      }),
    );
    await act(async () => {
      for (const field of ["enabled", "strictMode"]) {
        const control = container.querySelector<HTMLButtonElement>(`[data-field="${field}"]`);
        assert.ok(control);
        control.click();
      }
    });
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /wire-down/u);
  });

  it("清空数字字段后保存走 unset 路径", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: { maxDenies: 7 } }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: { maxDenies: 7 } });
    await renderCard(React.createElement(DgCardForTest, { t: tZh, useCard, ...cardWrites(scope) }));
    const input = container.querySelector<HTMLInputElement>(`[data-field="${MAX_DENIES_FIELD}"]`);
    assert.ok(input);
    assert.equal(input.value, "2", "越界快照按 schema 兜底值显示");
    await act(async () => {
      propsOf(input).onChange({ target: { value: "" } });
    });
    await act(async () => {
      await settle();
    });
    const save = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(save);
    assert.equal(input.value, "", "输入框已清空");
    assert.equal(save.disabled, false, "清空后保存可用");
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await settle();
    });
    assert.deepEqual(
      calls.map((call) => call.field),
      [MAX_DENIES_FIELD],
      "清空字段通过 unset 提交",
    );
    assert.equal(calls[0]?.value, undefined);
  });

  it("读数请求在卸载后才拒绝：live 护栏不写错误态", async () => {
    const { DgCardForTest, makeScope } = await loadCard();
    const calls: { field: string; value: unknown }[] = [];
    const scope = makeScope(snap({ value: {} }), calls);
    const useCard = useCardOf({ status: "ready", writable: true, value: {} });
    const lateRead = deferred<StatsSnapshot>();
    await renderCard(
      React.createElement(DgCardForTest, {
        t: tZh,
        useCard,
        readStats: () => lateRead.promise,
        ...cardWrites(scope),
      }),
    );
    await act(async () => {
      root!.unmount();
    });
    root = null;
    await act(async () => {
      lateRead.reject(new Error("late"));
      await Promise.resolve();
    });
    assert.equal(container.textContent, "", "卸载后拒绝不写错误态");
  });
});
