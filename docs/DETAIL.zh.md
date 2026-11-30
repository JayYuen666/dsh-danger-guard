# 危险命令拦截

![守卫墙：命令安全、密钥路径、首次编辑事实门、权限预设联动、审计与可观测、集成入口。](images/capability-map.zh.svg)

![三道守卫按序检查并短路：危险命令面、密钥路径闸、首次编辑事实门，汇成放行、询问或拒绝。](images/guard-flow.zh.svg)

![证据阶梯：低、中、高风险分别要求 read、read+refs、read+refs+分层探查；配额放行永不免除读取。](images/fact-gate-tiers.zh.svg)

## 设置卡与卡外的 preflightEnabled

![设置卡：拦截、判定与放行、分级规则三组十三个字段；preflightEnabled 在卡外；统计面板只读。](images/settings-card.zh.svg)

![集成面：六类入口、MCP 工具按名字末段识别、外部依赖为零。](images/integration-surface.zh.svg)

问题与 PR：https://github.com/JayYuen666/dsh-danger-guard/issues
