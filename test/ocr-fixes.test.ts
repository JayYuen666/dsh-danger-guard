// test/ocr-fixes.test.ts —— OCR 核实轮（2026-10-30）里判为「属实」的每条修复的回归。
//
// 每个 describe 点名它对应哪一条评论编号，以及那条评论要的判据。这些用例的共同点：
// 修之前**必然红**（每条都先在本机跑出过修前的错误值），所以它们是判据而不是重复实现。
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "vitest";
import { Window } from "happy-dom";
import type { Document as HappyDocument } from "happy-dom";
import { parseAst } from "rolldown/parseAst";
import { strict as assert } from "node:assert/strict";

import { blastPreflightSkippedOf } from "../lib/blast-radius.ts";
import { askRequestOf } from "../lib/confirm.ts";
import { dockerDanger, kubectlDanger } from "../lib/container-rules.ts";
import { disasterTargetPathOf } from "../lib/disaster-target.ts";
import { declaredTargets } from "../lib/edit-targets.ts";
import { MESSAGES } from "../lib/messages.ts";
import type { PolicyFacts } from "../lib/mode-policy.ts";
import { UI_MESSAGES } from "../src/ui-messages.ts";
import { needsDecoratorLowering } from "@jayyuen66/dsh-plugin-shared/lib/decorator-lowering";

/** 门槛用例注入的解析器：与 build-host.mjs / vitest.config.ts 注入的同一枚。 */
const PARSE_AST = (code: string, id: string): ReturnType<typeof parseAst> =>
  parseAst(code, { lang: "ts" }, id);

const ZH = MESSAGES.zh;
const WORKSPACE: PolicyFacts = {
  mode: "workspace-write",
  askable: true,
  autoReview: false,
  sandboxCovers: false,
};
const READ_ONLY: PolicyFacts = { ...WORKSPACE, mode: "read-only" };

describe("容器族：取值旗标后面的词不能被当成子命令", () => {
  it("kubectl 的 --as-group 取走 --dry-run=client 之后，delete 不是预演", () => {
    // 修前：kubectlDryRun 只看词形，把 --as-group 的取值当成了 kubectl 自己的预演旗标。
    assert.equal(
      kubectlDanger(["kubectl", "delete", "pod", "x", "--as-group", "--dry-run=client"]),
      "kubectlDelete",
    );
  });

  it("真的 --dry-run=client 仍是预演（不要为修上面一条把正常预演也判成删除）", () => {
    assert.equal(kubectlDanger(["kubectl", "delete", "pod", "x", "--dry-run=client"]), undefined);
  });

  it("docker 的 TLS 取值旗标不把取值当子命令（--tlscacert ca.pem system prune）", () => {
    // 修前 sub 读到的是 "ca.pem"，prune 整条漏判。
    assert.equal(
      dockerDanger(["docker", "--tlscacert", "ca.pem", "system", "prune"]),
      "dockerPrune",
    );
  });

  it("kubectl 里不带取值的 --dry-run 取独立值：client/server 是预演，未知值仍算删除", () => {
    assert.equal(
      kubectlDanger(["kubectl", "delete", "pod", "x", "--dry-run", "client"]),
      undefined,
    );
    assert.equal(
      kubectlDanger(["kubectl", "delete", "pod", "x", "--dry-run", "server"]),
      undefined,
    );
    assert.equal(kubectlDanger(["kubectl", "delete", "pod", "x", "--dry-run"]), "kubectlDelete");
    assert.equal(
      kubectlDanger(["kubectl", "delete", "pod", "x", "--dry-run", "none"]),
      "kubectlDelete",
    );
  });

  it("kubectl 的日志与 --kuberc 取值不落进位置词", () => {
    // 修前 sub 读到的是 "/tmp/x"，delete 整条漏判。
    assert.equal(
      kubectlDanger(["kubectl", "--log-file", "/tmp/x", "delete", "pod", "foo"]),
      "kubectlDelete",
    );
    assert.equal(
      kubectlDanger(["kubectl", "--kuberc", "file.yaml", "delete", "pod", "foo"]),
      "kubectlDelete",
    );
  });

  it("docker buildx prune 与 builder prune 同判", () => {
    assert.equal(dockerDanger(["docker", "buildx", "prune"]), "dockerPrune");
    assert.equal(dockerDanger(["docker", "builder", "prune"]), "dockerPrune");
  });
});

describe("编辑载荷的键名拼法", () => {
  it("驼峰载荷键（newContent）在只读动词下也算写：目标清单不能为空", () => {
    // 修前白名单只认 snake_case / 少数驼峰变体，于是带写载荷的调用被当成纯读，
    // 目标清单为空 ⇒ 下游密钥闸连判都不判。
    assert.deepEqual(
      declaredTargets({ action: "read", file_path: ".ssh/id_rsa", newContent: "x" }),
      [".ssh/id_rsa"],
    );
  });

  it("对象载荷（patch: { hunks }）也算写", () => {
    assert.deepEqual(declaredTargets({ action: "read", path: "a.txt", patch: { hunks: [] } }), [
      "a.txt",
    ]);
  });

  it("负例：只读动词 + 无写载荷 ⇒ 目标清单仍为空", () => {
    assert.deepEqual(declaredTargets({ action: "read", path: "a.txt" }), []);
  });
});

describe("windows 形状的灾难目标不进 POSIX 路径世界", () => {
  it("盘符形与 UNC 形都不产出可被沙箱覆盖比较的绝对形", () => {
    // 修前 path.posix.isAbsolute("//server/share") 为真，会折成 POSIX 形交给
    // sandboxDropsOf，与 canonicalize 后的 Windows 根不是同一个路径世界 ⇒ 误判"盖得住"。
    assert.equal(disasterTargetPathOf(String.raw`C:\Windows`, undefined), undefined);
    assert.equal(disasterTargetPathOf(String.raw`\\server\share`, undefined), undefined);
  });

  it("普通绝对路径仍归一（别为了拦 Windows 形状把 POSIX 目标也丢了）", () => {
    assert.equal(disasterTargetPathOf("/etc/foo", undefined), "/etc/foo");
  });
});

describe("git clean 的预演清单会偏小时不量", () => {
  it("-x / -X（含与其他短旗标合写）都跳过预演", () => {
    for (const command of ["git clean -fdx", "git clean -fX", "git clean -x -d", "git clean -Xf"]) {
      assert.equal(blastPreflightSkippedOf("gitCleanForce", command), true, command);
    }
  });

  it("不带 ignored 位的命令仍量；其他规则键不受这条影响", () => {
    assert.equal(blastPreflightSkippedOf("gitCleanForce", "git clean -fd"), false);
    assert.equal(blastPreflightSkippedOf("gitResetHard", "git reset --hard -x"), false);
  });
});

describe("装饰器预转换的形状门槛只看程序正文", () => {
  it("注释里的 JSDoc @param 不触发预转换", () => {
    // 修前注释里的 @param 满足「@ 前是空白」，纯文档文件也白跑一次 tsc。
    assert.equal(
      needsDecoratorLowering(
        "lib/a.ts",
        "/**\n * @param x - 参数\n */\nexport const a = 1;\n",
        PARSE_AST,
      ),
      false,
    );
  });

  it("声明文件不触发（不产出 JS）", () => {
    assert.equal(
      needsDecoratorLowering(
        "lib/a.d.ts",
        "export declare const a: number;\n@dec class X {}\n",
        PARSE_AST,
      ),
      false,
    );
  });

  it("真实装饰器仍触发（收紧形状门槛不能把该转换的漏掉）", () => {
    assert.equal(needsDecoratorLowering("lib/a.ts", "class X { @dec m() {} }\n", PARSE_AST), true);
  });
});

describe("档位说明只接在与这条规则有关时才出现", () => {
  it("workspace-write 下的 gitForcePush：reason 只有基础理由", () => {
    // 修前 confirm 的那两处文案无条件拼上档位说明，于是强推的审批理由里会多出
    // 一段讲「删除不具原子性」的话，把用户引到与本条无关的方面。
    const request = askRequestOf("bash", { command: "git push --force" }, undefined, WORKSPACE, ZH);
    assert.ok(request !== undefined);
    assert.equal(request.reason, ZH.gitForcePush);
    assert.equal(request.displayReason["zh"], ZH.gitForcePush);
  });

  it("read-only 下的 gitForcePush：reason 接上该档说明（这一档的说明对任何键都成立）", () => {
    const request = askRequestOf("bash", { command: "git push --force" }, undefined, READ_ONLY, ZH);
    assert.ok(request !== undefined);
    assert.equal(request.reason, `${ZH.gitForcePush}\n${ZH.noteReadOnly}`);
  });
});

/** 两份 DETAIL 的路径：同一个字面在三处判据里出现，写成常量再改就只有改一处。 */
const DETAIL_EN = "docs/DETAIL.md";
const DETAIL_ZH = "docs/DETAIL.zh.md";
const DOCS_DIR = path.join(import.meta.dirname, "..", "docs");

function imageRefs(text: string): readonly { alt: string; target: string }[] {
  return Array.from(
    text.matchAll(/!\[(?<alt>[^\]]*)\]\((?<target>[^)\s]+)(?:\s+"[^"]*")?\)/gu),
    (found) => ({ alt: found.groups?.["alt"] ?? "", target: found.groups?.["target"] ?? "" }),
  );
}

function assertAttributeSafety(
  file: string,
  attribute: { name: string; localName: string; value: string | null },
  ids: ReadonlySet<string>,
): void {
  assert.doesNotMatch(attribute.name, /^on/iu, `${file} 含事件属性`);
  const { value } = attribute;
  if (value === null) {
    return;
  }
  if (attribute.localName === "href" || attribute.localName === "src") {
    assert.ok(
      value.startsWith("#") || value.startsWith("data:image/"),
      `${file} 含外部资源：${value}`,
    );
  }
  for (const match of value.matchAll(/url\(#(?<id>[^)]+)\)/gu)) {
    assert.ok(ids.has(match.groups?.["id"] ?? ""), `${file} 的 url(#…) 指向不存在的 id`);
  }
}

function assertSvgSafety(file: string, document: HappyDocument): void {
  const ids = new Set(Array.from(document.querySelectorAll("[id]"), (element) => element.id));
  const elements = [document.documentElement, ...document.querySelectorAll("*")];
  for (const element of elements) {
    for (const attribute of element.attributes) {
      assertAttributeSafety(file, attribute, ids);
    }
  }
}

describe("`maxDenies` 的标签不把配额绑在严格模式上", () => {
  it("英文标签与中文标签都只指向事实门", () => {
    assert.doesNotMatch(UI_MESSAGES.en.maxDeniesLabel, /strict mode/iu);
    assert.match(UI_MESSAGES.en.maxDeniesLabel, /fact gate/iu);
    assert.equal(UI_MESSAGES.zh.maxDeniesLabel, "放行次数（强校验防死锁）");
  });
});

/** 取包含指定字样的小节标题（按 `## ` 分段）。 */
const sectionHeadingOf = async (file: string, needle: string): Promise<string> => {
  const doc = await readFile(path.join(import.meta.dirname, "..", file), "utf8");
  const section = doc.split(/^## /mu).find((part) => part.includes(needle));
  assert.ok(section !== undefined, `${file} 里没有含 \`${needle}\` 的小节`);
  return section.split("\n")[0]!;
};

describe("`preflightEnabled` 那一节的小节标题不许承诺重启", () => {
  it("两语标题都只说「设置卡之外」", async () => {
    const headings = await Promise.all([
      sectionHeadingOf(DETAIL_EN, "preflightEnabled"),
      sectionHeadingOf(DETAIL_ZH, "preflightEnabled"),
    ]);
    for (const heading of headings) {
      assert.doesNotMatch(heading, /restart|重启/iu);
      assert.match(heading, /card|卡/u);
    }
  });
});

describe("详情文档引用的图片随包发布", () => {
  it("两种语言都引用文档相对路径的 SVG，且目标文件存在", async () => {
    const documents = await Promise.all(
      [DETAIL_EN, DETAIL_ZH].map(async (file) => ({
        file,
        text: await readFile(path.join(import.meta.dirname, "..", file), "utf8"),
      })),
    );
    for (const { file, text } of documents) {
      const refs = imageRefs(text);
      assert.ok(refs.length >= 3, `${file} 至少引用三张介绍图`);
      for (const { alt, target } of refs) {
        assert.ok(alt.trim().length > 0, `${file} 的图片缺少替代文本`);
        assert.doesNotMatch(target, /^[/\\]|^[A-Za-z][A-Za-z\d+.-]*:/u);
        assert.match(target, /^images\/[^/]+\.svg$/u);
        const resolved = path.resolve(DOCS_DIR, target);
        assert.ok(resolved.startsWith(`${DOCS_DIR}${path.sep}`), `${file} 的图片逃出 docs/`);
        assert.ok(existsSync(resolved), `${file} 引用的图不存在：${target}`);
      }
    }
  });

  it("每张 SVG 可解析、尺寸一致且不含执行面或外部资源", async () => {
    const window = new Window();
    try {
      const parser = new window.DOMParser();
      const files = [
        "capability-map.svg",
        "capability-map.zh.svg",
        "guard-flow.svg",
        "guard-flow.zh.svg",
        "fact-gate-tiers.svg",
        "fact-gate-tiers.zh.svg",
        "settings-card.svg",
        "settings-card.zh.svg",
        "integration-surface.svg",
        "integration-surface.zh.svg",
      ];
      const sources = await Promise.all(
        files.map(async (file) => ({
          file,
          source: await readFile(path.join(DOCS_DIR, "images", file), "utf8"),
        })),
      );
      for (const { file, source } of sources) {
        const document = parser.parseFromString(source, "image/svg+xml");
        assert.equal(document.querySelector("parsererror"), null, `${file} 不是合法 XML`);
        assert.equal(document.documentElement.localName, "svg");
        assert.equal(document.documentElement.getAttribute("role"), "img");
        assert.ok((document.querySelector("title")?.textContent ?? "").trim().length > 0);
        assert.ok((document.querySelector("desc")?.textContent ?? "").trim().length > 0);
        assert.equal(document.documentElement.getAttribute("width"), "1180");
        assert.equal(document.documentElement.getAttribute("height"), "720");
        assert.equal(document.documentElement.getAttribute("viewBox"), "0 0 1180 720");
        assert.ok(document.querySelector("path, rect, circle, ellipse, line, polyline, polygon"));
        assert.equal(
          document.querySelector(
            "script, foreignObject, animate, animateTransform, animateMotion, set",
          ),
          null,
        );
        assertSvgSafety(file, document);
      }
    } finally {
      await window.happyDOM.close();
    }
  });
});

describe("changelog 的版本小节唯一且不倒退", () => {
  it("每个版本只出现一次，0.1.2 系列仍排在 0.1.1 之前", async () => {
    // 修前 0.1.2 / 0.1.2-rc / 0.1.1 各出现两份，第二份落在 0.1.1 之后，倒序被打断；
    // 读者无法判断哪一份权威，也无法确认合并时是否丢过条目。
    const text = await readFile(path.join(import.meta.dirname, "..", "CHANGELOG.md"), "utf8");
    const versions = Array.from(text.matchAll(/^## (?<version>\S+)$/gmu), (match) => {
      const version = match.groups?.["version"];
      assert.ok(version !== undefined);
      return version;
    });
    assert.deepEqual(versions, [...new Set(versions)], "版本小节重复");
    const at = (version: string): number => versions.indexOf(version);
    assert.ok(at("0.1.2") >= 0 && at("0.1.2") < at("0.1.2-rc"), "0.1.2 应排在 0.1.2-rc 之前");
    assert.ok(at("0.1.2-rc") < at("0.1.1"), "0.1.2-rc 应排在 0.1.1 之前");
  });
});
