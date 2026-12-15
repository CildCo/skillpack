# 更新与索引机制

## 索引结构

索引由 `registry/sources.yaml`、`registry/directories/*.yaml` 和 `registry/marketplaces.yaml` 构建。每个条目固定保存仓库、路径、commit 和内容哈希。应用根据这些字段重建下载地址，不信任索引中保存的下载链接。

应用内置一份索引用于离线使用。构建时检测到官方仓库，或用户在设置中填写自定义索引地址后，应用可以比较本地索引与轻量的 `index.meta.json`。

## 检查与刷新

- 打开 Discover 或已安装页时，最多按设置的周期检查一次 `index.meta.json`（每天、每周或关闭）。
- 只有用户主动刷新时才下载完整索引。
- 检查会使用 ETag，并按索引地址分别保存状态。
- 缓存索引与元数据绑定来源地址，并通过索引哈希校验；校验失败会回退到内置索引。
- 启动应用不要求联网。

## 安装与更新

- 远程安装会下载固定 commit，写入 Agent 目录前校验文件清单和技能哈希。
- 已安装页会比较锁文件与当前索引的 commit 和哈希，标记可以更新的包。
- 更新需要用户确认，会重新检查内容、同时替换所有已安装目标，任一目标失败时恢复旧文件；只有全部成功才更新锁文件。
- 上游移除的技能会被报告，不会静默删除；上游新增的技能不会自动安装。
- 已安装技能不会静默升级，旧索引也不会自动回退到最新分支。
- 更新和移除后会清理不再引用的旧源码缓存。

## 官方索引构建

构建时按 `SKILLPACK_OFFICIAL_REPO`、`GITHUB_REPOSITORY`、git `origin` 的顺序识别官方仓库；`SKILLPACK_OFFICIAL_BRANCH` 可以覆盖分支。

`Registry build` 工作流定期构建索引并创建 PR；只有在 PR 审核合并后，GitHub 上发布的索引才会变化。维护者步骤见 [registry/README.md](../registry/README.md)。
