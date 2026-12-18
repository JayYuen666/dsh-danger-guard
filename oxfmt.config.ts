import { definePackageOxfmtConfig } from "@jayyuen66/dsh-plugin-shared/config/oxfmt";

// 默认忽略 Markdown 与 jsonc；运行期产物由 .gitignore 跳过，不再在配置里重复。
export default definePackageOxfmtConfig();
