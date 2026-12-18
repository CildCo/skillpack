# 排查问题

## 日志

应用会把 JSON 行日志写到 `~/.skillpack/logs/app.log`，超过 1 MB 时轮转为 `app.log.1`。设置 → 数据 会显示实际路径，提供“打开日志目录”按钮，并带有“最近活动”面板：以当前语言展示最近的操作与错误，可点击刷新（只读取现有日志文件，不新增存储）。每次 IPC 调用都带 `actionId`（该次调用产生的所有事件都会写入同一 id），因此可在日志中串联相关记录；错误条目带机器可读的 `code`（例如 `CONTENT_BLOCKED`）。文件夹选择、配置导入导出等原生对话框不计入“慢 IPC”日志。日志记录启动版本、页面切换、安装/移除/同步/内容检查结果（实时重检为 `content.checked`）、配置修改、IPC 错误、渲染进程错误和崩溃，以及逐项 Agent 探测异常（`agents.probe.issue`）；不会记录文件内容和令牌，自定义商店地址会去除账号密码后记录。

## 数据一致性

设置 → 数据 → 一致性检查 可以检查：

- 锁文件与已安装目录
- 已安装文件与锁定哈希是否一致（不一致记为哈希不匹配）
- 包组件文件和运行时目录
- 未使用的源码缓存目录
- Claude 设置中残留的 hook
- 旧的 hook 备份文件

“清理未使用缓存”会删除没有被任何已安装技能引用的源码缓存，不会影响已安装技能。

## 渲染进程恢复

渲染进程出错时，窗口会显示错误面板和“重新加载 / 复制详情”，不会直接白屏。渲染进程崩溃会在一分钟内自动重载最多两次，之后弹出原生对话框，让你选择重新加载或退出。

## 自定义数据目录

当 `SKILLPACK_HOME` 指向真实用户目录以外时，Agents 页面会显示提示。要重新管理真实用户目录，请取消 `SKILLPACK_HOME` 并重启应用。

## Hook

包内的 hooks 只会安装到 Claude Code，且需要用户明确选择。移除包或更新组件时，hook 会按同一流程移除或更新；如果 Claude 设置文件无法读取，应用会报告失败，而不会默认认为清理成功。

## Agent 检测与刷新

Agent 命令行版本按可执行文件指纹（路径、大小、修改时间）缓存在 `~/.skillpack/cache/agents-probe.json`。打开 Agents 页会立即显示缓存快照，并在后台检查有变化或过期的项，结果通过 `agents-updated` 事件更新界面。手动刷新会重新计算 Agent 目录与冲突；对指纹未变化且上次成功的 CLI 复用缓存，不重复启动，缺失、指纹变化、失败或超时的项会重新探测。首次探测最多并发四个 CLI；探测失败会按 30 秒、1 分钟、5 分钟、30 分钟退避重试，并逐条记录 `agents.probe.issue` 警告（含错误类型）。最新版本查询结果缓存在 `~/.skillpack/cache/agents-latest.json`，有效期六小时。清理注册表缓存不会删除这两个文件。

## 应用更新

应用更新会读取 `https://github.com/CildCo/skillpack/releases/latest/download/latest.json`，并从 GitHub Releases 下载安装包，因此网络需要能访问 `github.com` 和 `release-assets.githubusercontent.com`。如果 GitHub 较慢或无法访问，请为更新检查开启代理/VPN，或直接从 GitHub Releases 手动下载安装包。检查超过 15 秒会超时；失败会记为 `ipc.error`（channel 为 `app:updateCheck`），当前版本保持不变。

## 被阻止的安装与宿主验证

安装检查设为严格模式且包内存在“需复查”项时，安装会被阻止，弹窗显示“安装已被阻止”并提供“打开设置”按钮；错误日志记录 `CONTENT_BLOCKED`。宿主可见性验证（codex、gemini、opencode）按目标复用 10 秒内的结果，并合并同一目标的并发检查，只启动一次 CLI；失败结果不缓存，`skills.verify` 日志包含 `cached` 与 `durationMs`。
