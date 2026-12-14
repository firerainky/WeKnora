# 技术初审 v0.2

技术初审保存需求后，用记录 ID 调用 `POST /api/v1/customer-insights/archive/technical-reviews/:id/agent`。生成在档案服务完成。读取历史沿用原接口，不重新调用智能体。

## WeKnora 配置

首次生成时按当前工作空间和账号创建「ULVAC 技术初审专家」。同名智能体会复用，平台不覆盖手工修改的提示词。系统提示词初始值见 [technicalReviewAgent.ts](../../../frontend/server/technicalReviewAgent.ts)。每次请求从 [JSON Schema](schema.json) 提取字段定义，随需求和检索片段一起提供。可参考[八项指标示例](example.json)，其中的 demo 引用只用于测试。

- 智能推理模式，选择可用的问答和重排序模型。每次生成及纠错都使用新会话。
- 选择「ULVAC设备工艺能力库」「爱发科技术期刊」「专家会议」。三个名称在当前工作空间均须唯一且可访问。
- 工具限知识检索和文档阅读，关闭联网、记忆、MCP 和技能。

## 结果与原文

`outcome.agent.report` 保存通过校验的 JSON，`references` 只保留本次引用的原生片段标识及定位信息。新增资料由 WeKnora 正常入库，不建额外来源表。平台检查引文、案例归属、数值关系和同案例联合达标条件。报告无法通过校验时重试一次，仍失败则记录失败原因。

打开历史时重新核对所引片段和权限。原文变化或无法访问时隐藏报告，恢复访问后可再次打开。旧版记录仍然走原有展示流程。
