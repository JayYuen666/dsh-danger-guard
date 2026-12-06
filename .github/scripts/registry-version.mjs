// .github/scripts/registry-version.mjs —— 读 npm registry 判断某个版本是否存在。
//
// 为什么单独成脚本：工作流里原来的 `curl … | node -e '…'` 会被 OpenSSF Scorecard 记成
// `downloadThenRun`（下载后交给解释器执行），即使这里只是解析 JSON。用 Node 自己的 fetch
// 读同一个 registry，既不改变判据，也不再产生“下载即执行”的形状。
//
// 用法：node .github/scripts/registry-version.mjs <包名> <版本>
// 输出：`yes` / `no`；读取失败时 stderr 说明原因并退出 1（调用方自己决定是否重试）。

import { setTimeout as delay } from "node:timers/promises";

const REGISTRY = "https://registry.npmjs.org";
const ATTEMPTS = 3;
const TIMEOUT_MS = 20_000;

const [packageName, version] = process.argv.slice(2);

if (!packageName || !version) {
  console.error("registry-version: 用法 node .github/scripts/registry-version.mjs <包名> <版本>");
  process.exit(2);
}

// scoped 包的路径保留开头的 @，其余整段 encodeURIComponent；registry 对 @scope%2Fname
// 与未编码的 @scope/name 都会回同一份 packument，这里不手写“只替换第一个斜杠”的转义。
const packagePath = packageName.startsWith("@")
  ? `@${encodeURIComponent(packageName.slice(1))}`
  : encodeURIComponent(packageName);
const url = `${REGISTRY}/${packagePath}`;

class RegistryReadError extends Error {
  retryable;

  constructor(message, retryable) {
    super(message);
    this.name = "RegistryReadError";
    this.retryable = retryable;
  }
}

async function fetchVersions() {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    // 4xx 是确定的“读不到”，重试没有意义；5xx 才重试。
    throw new RegistryReadError(`HTTP ${response.status}`, response.status >= 500);
  }
  const body = await response.json();
  const versions = body?.versions;
  if (versions === null || typeof versions !== "object") {
    throw new RegistryReadError("响应里没有 versions 对象", true);
  }
  return versions;
}

async function fetchVersionsWithRetry(attempt = 1) {
  try {
    return await fetchVersions();
  } catch (error) {
    const retryable = !(error instanceof RegistryReadError) || error.retryable;
    if (!retryable || attempt >= ATTEMPTS) {
      throw error;
    }
    await delay(1000);
    return fetchVersionsWithRetry(attempt + 1);
  }
}

try {
  const versions = await fetchVersionsWithRetry();
  process.stdout.write(Object.hasOwn(versions, version) ? "yes\n" : "no\n");
  process.exit(0);
} catch (error) {
  // gates-allow: 顶层模块的失败出口就是 process.exit(1)，没有可返回的调用栈
  const message = error instanceof Error ? error.message : String(error);
  console.error(`registry-version: 读取 ${packageName}@${version} 失败：${message}`);
  process.exit(1);
}
