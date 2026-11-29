# 危险命令拦截

在破坏性命令执行前拦下它，保护凭据路径，并要求一个文件在本会话第一次被修改前先取得证据。

![能力地图：命令安全、文件安全、首次编辑证据、权限审批、可观测性、集成入口与隐私边界。](images/capability-map.zh.svg)

这张图覆盖插件面向用户的功能面。具体命令写法、例外与完整的权限预设矩阵仍以随包 README 为准。

## 判定是怎么做出来的

![三道独立检查在下发工具调用前汇总成放行、询问或拒绝。](images/guard-flow.zh.svg)

拒绝会终止这次调用，并给模型一条理由和一条具体的出路。询问进入宿主的审批流程。权限预设与沙箱边界决定最终处置；完整矩阵见随包 README。

## 首次编辑取证

事实门检查成功的读取、项目级引用检索，以及按写入风险档要求补做的 test/e2e/docs 层探查。

![低、中、高风险写入需要不同证据；配额放行永远不免除读取。](images/fact-gate-tiers.zh.svg)

设置卡暴露这条流程使用的阈值与检索工具名。只有底层工具调用成功，证据才计入。证据无法判定时，事实门改为询问用户，不会静默放行。

`apply_patch` 还有一条不在设置卡上的固定边界：每个操作目标分别检查；空补丁、官方解析器不接受的补丁、或超出 128 个目标预算的补丁整条拒绝。即使 `factGateEnabled` 关掉，这条拒绝仍然生效。

## 设置卡是配置说明

**danger-guard** 设置卡的每个可见字段都自带提示，语言跟随宿主。默认值、允许范围和改动后的影响以卡片为准；本文不再维护第二份字段清单，避免两处说法漂移。

通过设置卡写入的值会在下一次判定时重新读取，因此修改后无需重启宿主。

## 设置卡之外的配置

`preflightEnabled` 是唯一没有卡片控件的设置字段。它即时生效，但设置条目以 `auto: false` 注册表单；要修改它，只能在设置行的 `config:` 块中写入。关掉它只会移除读取结果附带的引用上下文，不会减少事实门要求的证据。

## 需要外部提供什么

不需要任何本插件给不了的东西：没有外部 CLI、没有解释器、没有凭据。`zg_search` 只有在装了「Zvec 索引检索」插件时才存在。

MCP 命令工具只在工具名以 `mcp__` 开头、且参数带 `command` / `cmd` 字符串时才认；MCP 编辑工具按名字末段认（`write_file`、`edit_file`、`create_file`、`replace_in_file`、`patch_file`、`str_replace`、`write_text_file`、`append_file`、`replace_text`、`insert_text`、`delete_text_range`、`apply_diff`、`apply_patch`），写入文本取 `content` / `file_text` / `new_text` / `new_string` / `new_str` / `text` 记入本会话自己的编辑台账；读取末段另含 `read_multiple_files`，其 `paths` / `file_paths` 数组逐个目标记读取基线与结算。插件不读 MCP server 配置、凭据或连接；其他 MCP 工具名不在这条面上。

## 更完整的说明

规则词表、四种权限预设的差别、沙箱让位边界与已知限制都写在随包的 README（`README.md` / `README.zh-CN.md`）。

## 反馈

欢迎提 issue 和 PR：[https://github.com/JayYuen666/dsh-danger-guard/issues](https://github.com/JayYuen666/dsh-danger-guard/issues)。

插件启动失败时，请附上 dsh 宿主版本、profile 安装形态和浏览器控制台原文。`missed the module table` 这一行尤其有用：它能直接说明 shared 客户端供应行有没有被物化。
