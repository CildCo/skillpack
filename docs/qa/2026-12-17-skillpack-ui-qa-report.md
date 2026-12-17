# skillpack 前端人工化全量 UI 测试报告

日期：2026-12-17
测试对象：`skillpack` v0.3.4（分支 `perf/skillpack-performance-architecture`，提交 `737010d` 构建的 release 应用）
测试方式：隔离沙箱 + 真实前端点击操作（WebView2 远程调试驱动 UI，原生对话框用 Win32/UIAutomation 驱动），非后台 API 调用。

---

## 1. 结论摘要

**总体结论：核心业务闭环完整可用，未发现阻断级（崩溃/数据丢失）缺陷，但存在 9 个功能缺陷与 8 项日志可诊断性缺口，建议修复后再对外发布。**

- 共执行 **274 项独立检查**：**247 项通过，27 项失败**。27 项失败归类为 **9 个功能缺陷**（部分缺陷由多个检查点覆盖）+ **8 项日志改进项**。
- 覆盖的真实操作闭环：
  - 首次启动、重启持久化（配置/收藏/锁文件/探测缓存）；
  - 设置：主题、语言（中/英）、安装检查策略、关闭行为（最小化/托盘/退出）、自定义 Registry、更新检查、恢复默认、导入导出、诊断复制、一致性检查、清缓存、路径详情、关于；
  - Discover：自定义本地 Registry 拉取、v1→v2 更新检测、搜索/筛选/排序/来源、提交入口；
  - 包详情：内容与权限、目标选择、安装（干净包/风险包/含组件与 Hook 包）、严格模式拦截、内容确认、组件安装/移除、Hook 写入与清理（含备份）、更新包；
  - Installed：详情侧栏、复制调用命令、收藏、筛选/排序、管理模式批量操作、漂移检测与同步、更新检测与更新报告、移除与移除报告、本地技能替换；
  - AddSkill：原生文件夹选择、最近文件夹、内容检查、确认勾选、重复/替换、结果页、严格模式、Back；
  - Favorites：收藏页、搜索、备注、管理弹窗（增删/排序/备注）、失效收藏处理；
  - Agents：缓存快照秒开、后台探测、强制刷新、冲突诊断、安装详情、编辑/重置路径、自定义目录、扫描目录（Home/Folder）、原生打开目录；
  - Check：条目选择、包内技能展开、风险筛选、搜索、按文件分组、置信度/范围筛选、文件预览、重新检查、信任版本；
  - Overview、命令面板（Ctrl+K/N/,）、侧栏折叠、窗口关闭行为、中文界面；
  - 性能、进程、内存、磁盘数据流与日志。
- **全过程无前端未捕获异常、无页面崩溃**（`console.error`/`pageerror` 均为 0），所有写操作均落盘到沙箱并可在 UI 中读回。
- **性能表现良好**：重启后 Overview 0.16s 可交互，连续 24 次页面切换平均 0.12s（最大 0.13s）；Discover 与 Agents 重启后直接命中缓存/快照（0.15s，无网络/无 CLI 探测）；但 Agents 强制刷新仍需 3.6–5.2s（后台、不阻塞 UI），安装后的宿主验证（`skills:verify`）按目标调用 CLI 需要 1.5–5.9s（异步、不阻塞）。
- 所有真实用户目录（`~/.skillpack`、`~/.claude` 等）未被修改；测试产生的 Explorer 窗口、浏览器窗口、测试应用进程与本地 Registry 服务均已关闭清理。

---

## 2. 测试环境与方法

### 2.1 隔离沙箱

- 沙箱根目录：`<项目>/tmp/ui-qa/`
  - `home/`：通过 `SKILLPACK_HOME` 隔离，包含 8 个 Agent 的 skills 目录、`.skillpack/` 配置/锁/缓存/日志；
  - `webview2/`：独立 WebView2 用户数据目录；
  - `registry/`：本地 Registry 夹具（v1/v2 两套 index、meta 与 tar.gz 归档）与本地 HTTP 服务 `127.0.0.1:9876`；
  - `fixtures/`：本地技能夹具（`demo-skill`、`local-risky`、`scan-folder`）；
  - `shots/`：144 张操作截图；`report/results.jsonl`：274 条检查结果；`scripts/`：全部可复现脚本。
- 仅对真实环境做了只读的 Agent CLI 探测（PATH 上的真实 CLI 版本），未写入真实目录。

### 2.2 操作方式（人工化 UI）

- 启动真实 release 应用（带 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`），用 Playwright 通过 CDP 连接真实页面，全部通过点击/输入/键盘完成；
- 原生文件夹选择、导出/导入文件对话框、原生确认框用 Win32 消息 + 控件操作完成；
- 窗口关闭/最小化/托盘用 `WM_CLOSE` + Win32 状态查询完成；
- 每一步同时核对：页面文案/状态、磁盘文件（技能目录、`lock.json`、`favorites.json`、`config.json`、Claude `settings.json` 与备份）、`app.log` 日志、注册表服务请求日志、进程与内存。

### 2.3 测试数据

- 本地 Registry v1：`qa-demo-skill`（干净文档型，MIT，1.0.0）、`qa-risky-skill`（社区来源/无许可证，含 `curl | sh` 脚本，触发 Review）、`qa-suite`（包，含 2 个技能 + 1 command + 1 agent + 1 hook，1.0.0）；
- v2：`qa-demo-skill` 内容更新为 1.1.0（新 hash），其余同内容但 commit 更新。

---

## 3. 覆盖矩阵与结果

| 模块                        | 检查点数 | 结果                  | 关键验证内容                                                                                                                                                                                              |
| --------------------------- | -------: | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings 通用/外观/语言     |       12 | 通过                  | 主题 Light/Dark/System 落盘并应用；中英切换全页可用；安装检查策略；关闭行为提示与落盘；搜索/清空；重置确认与取消                                                                                          |
| Settings 商店/更新/关于     |       10 | 通过（含 1 项观察）   | 自定义索引 URL/仓库 URL 保存；Check now 最新/有更新/错误分支；Sources 弹窗；清缓存（回退内置索引并提示更新）；关于页版本/运行时/许可证                                                                    |
| Settings 数据/备份/排障     |       17 | 通过                  | 导出/导入（含原生保存/打开/确认框）；复制诊断到剪贴板；打开数据/日志目录；一致性检查；清理未用缓存；路径详情；导入后恢复偏好与主题                                                                        |
| Discover                    |       22 | 通过（除缺陷 3）      | 空/缓存/更新横幅；本地 Registry 刷新；搜索/数量；官方/社区/全部；排序；Agent/分类/许可证/检查/更新时间筛选与芯片；清除全部；Sources；Submit 入口                                                          |
| PackagePage / 安装          |       24 | 通过（除缺陷 1/2/9）  | 内容与权限弹窗；目标选择弹窗搜索/全选/清空/应用；干净包安装到 8 目标；风险包风险确认 + 内容确认；严格模式拦截；组件安装/移除；Hook 确认、写入 Claude settings、备份与移除还原；v1→v1.1 更新与更新报告     |
| Installed                   |       25 | 通过（除缺陷 4/6/7）  | 展开/收起；包与技能详情侧栏；复制主/备调用命令；收藏；Agent/状态/排序筛选；管理模式全选/同步/移除/清除；漂移检测、筛选与同步；更新筛选与更新；移除确认与移除报告；View in Discover；刷新索引清横幅        |
| AddSkill                    |       18 | 通过（除缺陷 5/7）    | 原生选文件夹；最近文件夹；内容扫描与发现项；确认勾选；已安装目标排除；重复安装；Back；替换不同版本；严格模式阻断与 Open settings；结果页                                                                  |
| Favorites                   |       17 | 全部通过              | 列表/计数/备注/调用命令；搜索过滤与空态；收藏增删与排序；备注编辑与清空；失效收藏提示与管理弹窗移除；空态引导                                                                                             |
| Agents                      |       22 | 通过（除缺陷 8 观察） | 缓存快照 0.17s 渲染；强制刷新忙碌状态与 toast；诊断冲突提示；展开安装列表（npm/winget 版本冲突）；编辑路径校验/自定义路径/重置；添加/删除自定义目录及校验；Home/Folder 扫描、全选/清空/添加；打开技能目录 |
| Check（内容检查）           |       18 | 全部通过              | 包/本地技能检查结果；风险/关注/提示筛选；搜索；按文件分组；置信度/范围筛选；文件预览；重新检查与全部重检；信任/取消信任；打开文件位置                                                                     |
| Overview / Shell / 命令面板 |       23 | 全部通过              | 概览统计与关注入口、所有快捷入口跳转、刷新商店；侧栏折叠/展开；Ctrl+K 面板搜索/键盘执行/无结果/Esc；Ctrl+N、Ctrl+,；页面路由                                                                              |
| 窗口行为 / 重启持久化       |       11 | 全部通过              | 关闭行为最小化/托盘/退出（退出时进程结束）；恢复窗口后 UI 可用；重启后配置/安装/收藏持久化；Discover 不联网命中缓存；Agents 命中探测缓存；中文界面                                                        |
| 性能 / 稳定性               |        1 | 通过                  | 连续 24 次页面切换平均 0.12s、最大 0.13s；进程与内存见第 6 节                                                                                                                                             |

> 详细逐条结果见 `tmp/ui-qa/report/results.jsonl`；截图清单见 `tmp/ui-qa/shots/`。

---

## 4. 功能缺陷清单（9 项）

### 缺陷 1（中高）：内容确认弹窗的勾选状态在取消/重新打开后残留，可绕过二次确认

- **现象**：包详情页安装风险包时，在 “Before you install” 弹窗勾选 “I understand and still want to install” 后点击 Cancel；再次点击 Install selected，弹窗里的勾选框**仍为已勾选**，Continue 直接可点，无需重新确认。
- **延伸**：同一包在点击 Continue 后即使被严格模式拦截/安装失败，`contentAcknowledged` 仍为 true，下次点击安装不再弹出内容确认框。
- **复现**：Discover → QA Risky Skill → 勾选风险确认 → Install selected → 勾选内容确认 → Cancel → 再次 Install selected。
- **预期**：每次打开确认弹窗都应为未勾选状态；失败/取消后不应复用上次确认。
- **证据**：检查点 `RISK-8`、`RISK-9`、`DEF-01`；截图 `07-risky-content-confirm-reopen.png`。
- **定位建议**：`ContentConfirmDialog` 的 `ack` 状态在组件层持有，Radix 关闭仅卸载 Portal 内容，组件未卸载；应在 `open` 变为 true/false 时重置 `ack`（或弹窗内容整体随 open 重新挂载）。`PackagePage` 的 `contentAcknowledged` 也应在安装失败/被拦截时重置。

### 缺陷 2（中）：严格模式拦截被错误展示为 “Download failed — download failed.” 并给出 Retry

- **现象**：Settings 开启严格安装检查后，在包详情安装含 Review 项的 `qa-risky-skill`，后端正确拦截（未写入任何文件），但前端弹出 “Download failed / QA Risky Skill — download failed.”，主按钮为 Retry（点击必然再次失败），真实原因仅藏在 Details 的原始消息 `content check blocked the installation`。
- **预期**：明确展示“内容检查拦截（严格模式）”，并提供“打开设置调整安装检查策略 / 关闭”等合理操作，不应提示重试下载。
- **证据**：检查点 `STRICT-3`、`DEF-02`；截图 `08-strict-blocked.png`；日志仅出现 `ipc.error registry:install "content check blocked the installation"`。
- **定位建议**：`PackagePage` 的 catch 统一走 `classifyFailure` → 未知错误归为 `unknown`（下载失败）；`InstallFailureDialog` 缺少 content-blocked 类型。AddSkill 已有 `add.auditBlocked` 文案，可复用同类提示。

### 缺陷 3（中）：刷新索引后更新横幅状态残留，出现 “Index update: 3 → 3” 假更新提示

- **现象**：本地 Registry 从 v1 更新到 v2 后，Check now 显示 “New index: 3 → 3”；Discover 点击 Update 成功拉取 v2（3 条，版本 1.1.0）；但离开 Discover 再回来，仍显示 “Index update: 3 → 3 / Update”；Installed 页也显示 “A newer store index is available” 横幅，直到点击 “Refresh index” 或重启应用才消失。清缓存后首次打开 Discover 时也观察到过期的 “702 → 3” 横幅组合。
- **预期**：刷新索引成功后，共享状态中的 `updateAvailable` 应被清除，其他页面不应继续提示更新；刷新时间不应取索引的 `generatedAt`。
- **证据**：检查点 `DISC-UPD-6`、`UPD-4`、`DEF-03`；截图 `12-discover-stale-banner.png`、`12-installed-stale-banner.png`、`27-discover-v2-after-remount.png`。
- **定位建议**：`Discover.tsx` 的 `refresh()` 用 `{...status, fetchedAt: next.generatedAt, entryCount, fromCache:true}` 伪造新状态并写回 registry-store，保留了旧的 `updateAvailable: true`；应从后端重新获取状态或先 `clearRegistryStatus()` 再强制 `loadRegistryStatus({force:true})`。

### 缺陷 4（中）：详情侧栏的 “Sync package / Sync” 在存在本地修改时会无提示直接覆盖

- **现象**：本地产物 `qa-demo-skill` 被手动修改后，Installed 正确显示 Drift；此时从批量 “Sync selected” 会弹出 “Local edits in 1 skills will be overwritten.” 确认框；但打开包详情点击 “Sync package”（或技能详情的 “Sync”）却直接执行同步并覆盖本地修改，无任何确认。
- **预期**：所有会覆盖漂移本地修改的同步入口应统一确认。
- **证据**：检查点 `SKL-14`、`DEF-04`；截图 `13-installed-drift-detail.png`。
- **定位建议**：`Skills.tsx` 中包详情 `Sync package` 与技能详情 `Sync` 直接调用 `runSync(...)`，未走带漂移判断的 `requestSync` 逻辑。

### 缺陷 5（低中）：AddSkill 被严格模式拦截后点击 “Open settings”，修改策略并关闭设置会丢失当前审核页

- **现象**：AddSkill 审核页显示 “Strict mode blocked the installation.” 与 “Open settings” 链接；点击后跳到 `#/settings`，实际渲染为 Overview 上层打开设置弹窗（URL 变为 `#/`）；修改 Install check 并关闭设置后停留在 Overview，原 AddSkill 审核状态丢失（需重新进入并从 Recent folders 重新选择；AddSkill 的 `failOn` 也仅在挂载时读取一次）。
- **预期**：从拦截提示进入设置并修改策略后，返回原审核页并刷新策略状态。
- **证据**：检查点 `ADD-11`（及 `ADD-10`）、`DEF-05`；截图 `16-add-skill-open-settings.png`。
- **定位建议**：`App.tsx` 的 `SettingsRedirect` 打开弹窗后 `navigate('/', {replace:true})` 卸载了 AddSkill；建议设置弹窗以覆盖层打开而不切换路由，或关闭后回到来源路由并通知 AddSkill 重新读取配置。

### 缺陷 6（低）：单个技能移除确认框使用了批量文案

- **现象**：在本地技能详情点击 Remove，确认框标题为 “Remove selected packages and skills”，正文为 “Remove selected items: demo-skill ...”，与单条操作不符；已有单数文案 `skills.removeTitle` / `skills.removeConfirm` 未被使用。
- **证据**：检查点 `SKL-20`、`DEF-06`；截图 `18-remove-skill-confirm.png`。
- **定位建议**：`Skills.tsx` 的 `confirmTitle` / `confirmDescription` 只对 `pkg:` 键做单数分支，非包单技能键落入批量分支。

### 缺陷 7（中）：本地技能替换只安装到部分目标时，锁文件哈希与多目标内容不一致

- **现象**：修改本地 `local-risky` 源目录后重新添加，审核页提示 “A different version is installed”，勾选 “Replace existing version”、仅选择 Claude Code 目标安装：结果页显示 “Installed to 1 target”，仅 `.claude/skills/local-risky` 为新内容；但 `lock.json` 中该技能 hash 已更新为新版本，targets 仍保留全部 8 个目标，其余 7 个目标仍是旧内容；Installed 立即把技能标为 Drift；Settings 一致性检查仍返回 “Everything is consistent.”（未发现目标内容与锁文件 hash 不一致）。点击 Sync 可把所有目标补齐为新版本并清除 Drift。
- **预期**：替换新版本时应写入所有已安装目标，或按目标记录版本/哈希；一致性检查应能发现目标文件与锁记录不一致。
- **证据**：检查点 `ADD-18`、`DEF-07`；截图 `31-add-different-version.png`、`31-installed-after-replace-subset.png`、`31-consistency-after-replace.png`；随后 `SKL-24` 验证 Sync 可修复。

### 缺陷 8（低）：扫描用户主目录时把应用自身缓存目录列为可添加目标

- **现象**：Agents → Scan existing folders → 扫描 User home，结果包含 `~/.skillpack/cache/sources`（3 skills · Writable），分类为 “Custom target”，可被添加为 Agent 目录；这是应用内部缓存，不是 Agent 技能目录。
- **证据**：检查点 `DEF-08`；截图 `21-agents-scan-home.png`、`21-agents-scan-home2.png`。
- **定位建议**：`target_scanner.rs` 的 SKIP 列表应排除 `.skillpack`（及类似应用数据目录）。

### 缺陷 9（低）：自定义 Registry 下包详情 “Read” 无法读取技能内容

- **现象**：使用自定义本地 Registry（索引/归档均可用且本地存在归档）时，包详情点击 “Read” 显示 “Skill content is unavailable offline. The description above comes from the index.”。后端读取技能内容固定请求 `https://raw.githubusercontent.com/...`，未回退本地归档/缓存，也未考虑自定义索引源。
- **预期**：自定义 Registry/离线归档场景应使用本地归档或缓存读取 SKILL.md；或对不支持的内容源明确提示并禁用/说明。
- **证据**：检查点 `PKG-DEMO-4`、`DEF-09`；截图 `05-package-demo-read.png`。
- **定位建议**：`skill_content.rs` 的 `read_skill_content` 仅支持 raw.githubusercontent.com；可先查本地 archive/cache（`SKILLPACK_REGISTRY_ARCHIVE_DIR` 或 `~/.skillpack/cache/sources`）。

---

## 5. 日志与可诊断性评估（brainstorming）

### 5.1 现状（做得好的部分）

- 日志为 JSON Lines：`<home>/.skillpack/logs/app.log`，单文件 1MB 轮转（`app.log.1`）。
- 实测覆盖 38 类后端事件，关键数据流基本都有落点：
  - 启动/路由：`app.start`、`renderer.route.change`（每次页面切换）；
  - 配置：`config.set`、`config.reset`、`config.export`、`config.import`；
  - Registry：`registry.checkUpdate`、`registry.refresh`、`registry.clearCache`；
  - 安装/更新/移除：`install.start`、`registry.install`（jobId、transport、attempts、ok/failed、durationMs）、`registry.installComponents`、`registry.removeComponents`、`skills.update`、`skills.remove`、`skills.add`、`skills.sync`、`skills.inspect`、`skills.audit`、`content.installed`、`skills.verify`；
  - Agents：`agents.probe`（agents/available/conflicts/probed/fromCache/durationMs）、`agents.latestVersions`；
  - 其它：`targets.discover`、`favorites.set`、`dialog.pickFolder`、`system.consistency`、`system.cleanupCache`、`system.diagnostics`、`system.openDataFolder`、`system.openLogFolder`、`skills.openSource`、`skills.revealFile`、`skills.readFile`、`window.close`、`window.trayReady`、`tray.init`、`ipc.error`、`ipc.slow`（≥200ms，含 durationMs/channel）。
- Settings 提供 “Open logs folder”“Copy diagnostics”（剪贴板含版本/运行时/路径/最近日志）并可打开数据目录；符合本地排障基础需求。

### 5.2 缺口与改进建议（8 项，检查点 `LOG-2`~`LOG-8`、`LOG-10`）

| 编号 | 缺口                                        | 实测证据                                                                                                                                                                                                                  | 建议                                                                                                                                                                                                                        |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1   | **缺少跨步骤的操作关联 ID**                 | 只有 install/update 的 `jobId` 串起 `install.start`→`registry.install`；刷新索引（`registry.refresh`）、检查更新、同步、内容重检、导入导出、收藏等没有 actionId，用户说“点了刷新后没反应”时无法把前端动作与后端事件串起来 | 在统一 IPC 包装层为每个用户动作生成 `actionId`（短随机），所有后端事件自动带 `actionId`，并记录 `action.start` / `action.end`（channel、耗时、结果）；日志中可按 actionId grep 全链路                                       |
| L2   | **模态对话框等待时间被算作慢 IPC**          | `ipc.slow` 出现 `dialog:pickFolder` 66.9s、`config:export` 11.2s、`config:import` 42.0s（包含用户操作对话框的时间）；`agents:probe` 因等待后台周期也记慢 IPC                                                              | 在 `logged` 中标记交互式命令（pickFolder/export/import）或排除 `ipc.slow` 判定；对话框只保留 `dialog.pickFolder`/`config.export` 这类完成事件与结果                                                                         |
| L3   | **Agent 探测缺少逐项诊断字段**              | `agents.probe` 仅记录汇总（agents/available/conflicts/probed/durationMs）；某个 Agent 无法运行/超时/版本无法识别时日志看不出是哪一个、哪种错误（`errorKind`）、CLI 路径与耗时；批量循环致命错误仅记空字段+message         | 在探测完成时补充逐 Agent 汇总（agentId、status、errorKind、source、version 或 null、durationMs；失败/降级用 warn），或输出 `agents.probe.item` 事件；保留缓存文件供诊断                                                     |
| L4   | **安装被拦截没有明确领域事件与错误码**      | 严格模式拦截仅产生 `ipc.error registry:install` + message 字符串；日志/UI 都难自动区分网络失败与策略拦截                                                                                                                  | 统一 `AppError` 带 `code`（如 `content_blocked`、`risk_confirm_required`、`hash_mismatch`、`transport_failed`），失败时记录 `install.blocked` / `install.failed`（id、targets、reason、code、actionId），UI 与日志共用 code |
| L5   | **事件命名与实际语义不符**                  | 在 Check 页点击 “Check again / Check all” 重检时，日志写入 `content.installed` 且 `kind:"source"`，实际并未安装；排查“谁安装了/谁改了文件”会被误导                                                                        | 区分为 `content.checked`（实时检查，含 trigger: manual/recheck-all）与 `content.snapshot`（安装时记录）                                                                                                                     |
| L6   | **配置变更日志字段过少**                    | `config.set` 仅记录 `registryConfigured: true/false`（不含 URL）、`targets: ["codex"]`（不含自定义路径/名称）、`failOn`、`language`、`theme`、`closeBehavior`；排查自定义索引地址或自定义目录错误仍需翻 `config.json`     | 记录 registry URL 的 host/来源类型（自定义/官方/内置）与 target 覆盖的 id+路径（本地日志，可按需脱敏 token/query）；或记录字段级 diff 摘要                                                                                  |
| L7   | **同步日志缺少目标与漂移明细**              | `skills.sync` 记录 `ok:32, skills:4, targets:0, check:false`，targets 恒为 0，无逐技能/目标结果、是否覆盖本地改动                                                                                                         | 记录技能名、目标 ID 列表、ok/failed 数、drift 覆盖数、cache 清理数与耗时；`targets` 字段实际含义修正                                                                                                                        |
| L8   | **非专业用户缺少可读的“最近活动/错误”界面** | 目前只能打开 JSONL 文件或复制诊断文本；出现弹窗错误后 toast 自动消失，用户无法回看发生了什么；日志没有面向用户的文案                                                                                                      | 在 Settings 增加 “Recent activity” 面板：按时间倒序显示关键动作（带人类可读文案、成功/失败、耗时、来源页），支持一键复制诊断；同时把前端关键失败（弹窗错误、IPC 失败、校验失败）以 `renderer.action.error` 写入日志         |

### 5.3 建议的日志事件样例

```json
{"time":"...","level":"info","event":"action.start","actionId":"a1b2c3d4","action":"registry.refresh","source":"discover"}
{"time":"...","level":"info","event":"registry.refresh","actionId":"a1b2c3d4","entries":3,"mirror":false,"durationMs":120}
{"time":"...","level":"info","event":"action.end","actionId":"a1b2c3d4","action":"registry.refresh","ok":true,"durationMs":140}
{"time":"...","level":"warn","event":"agents.probe.item","actionId":"e5f6g7h8","agentId":"gemini","source":"path","errorKind":"timeout","durationMs":10000}
{"time":"...","level":"error","event":"install.failed","actionId":"...","id":"qa-risky-skill","code":"content_blocked","targets":["claude"]}
```

---

## 6. 性能与进程观察

| 场景                                |                                                                    实测 | 说明                                                                                               |
| ----------------------------------- | ----------------------------------------------------------------------: | -------------------------------------------------------------------------------------------------- |
| 冷启动后 Overview 可交互            |                                                                   0.16s | 重启应用后通过 CDP 重新连接测量                                                                    |
| 重启后 Discover 使用缓存            |                                                            0 次网络请求 | 本地 Registry 服务日志无新请求，显示 “Cached index · 3 entries”                                    |
| 重启后 Agents 使用缓存快照          |                                                0.15s，无 `agents.probe` | 探测缓存持久化生效                                                                                 |
| 连续 24 次页面切换（6 页面 ×4）     |                                                 平均 0.12s / 最大 0.13s | 长时间操作后仍流畅                                                                                 |
| Agents 首次冷探测（9 个 Agent）     |                                                            5.2s（后台） | 页面先秒开缓存占位，后台完成后 `agents-updated` 刷新；状态含 2 个冲突提示、Hermes 技能目录缺失提示 |
| Agents 强制 Refresh / 冲突诊断      |                                                 3.6–3.9s / 4.0s（后台） | 按钮进入忙碌态，UI 不冻结；`ipc.slow` 记录 `agents:probe`                                          |
| 包安装（8 目标、干净/风险 1 技能）  |                                                     57–78ms（归档传输） | 同步 2 技能 ×8 目标 16 份耗时 78ms                                                                 |
| 包更新（v1→v1.1，8 目标）           |                                                                    64ms | 归档传输                                                                                           |
| 批量同步（4 技能 ×8 目标 = 32 份）  |                                                                   279ms | `skills:sync`                                                                                      |
| 安装后宿主验证 `skills:verify`      |                                   1.5–5.9s/CLI（opencode/codex/gemini） | 异步发起，不阻塞结果渲染；对慢 CLI 建议复用探测缓存/限并发/在结果里显示“验证中”                    |
| 内容重检（Check again / Check all） |                                                           1.15s / 1.46s | 5 个技能全部重扫                                                                                   |
| Home / Folder 扫描                  |                                                           0.16s / 0.26s | 目录扫描很快                                                                                       |
| 进程内存（测试结束）                | skillpack.exe 81.5MB（CPU 0.27s）；本应用 WebView2 6 个进程合计约 490MB | 典型 WebView2 占用，无失控进程；探测/安装子进程全部正常回收                                        |

**性能结论**：B2 的性能改造在真实 UI 上生效：页面/缓存命中几乎即时、操作无卡顿、长任务全部后台化并有忙碌态与慢日志。仍需关注：

1. Agents 强制刷新 ~4s（CLI 启动耗时为主）——可在探测缓存命中且可执行文件指纹未变时跳过重复启动 CLI（当前强制刷新仍会在指纹未变时重跑 9 个 CLI，日志显示 probed=9）。
2. 安装后的 `skills:verify` 对同一 CLI 重复冷启动，单次 1.5–5.9s；建议按目标串行/并发上限控制并缓存 CLI 版本/列表结果，或在结果列表中先显示 “Verifying…”。

---

## 7. 未覆盖与说明

- 未点击托盘图标的右键菜单项（Open/Quit）——仅验证了关闭到托盘隐藏、`window.trayReady` 日志、窗口恢复及“关闭行为=quit”时进程退出；原生托盘菜单点击需人工或用系统辅助工具进一步验证。
- “Submit skill” 有效路径会调用系统默认浏览器打开提交仓库的新建 issue 页面；已实际验证打开的是 `…/issues/new?template=skill-submission.yml` 并随后关闭了该浏览器窗口，未提交任何内容。
- 真实用户主目录未做写入测试（全部在沙箱）；真实 Agent CLI 只做了只读版本探测。
- 测试环境为 Windows 11 + WebView2；未覆盖 macOS/Linux 及不同 DPI/窗口尺寸。
- 依赖真实 GitHub 官方索引的在线下载链路未在测试中走公网（使用本地 Registry 夹具与本地归档）；官方内置索引的浏览/筛选仍在回退状态时验证过。

---

## 8. 建议修复优先级

1. **P1（安全确认/误导性错误）**：缺陷 1（确认勾选残留）、缺陷 2（严格拦截误报 Download failed）、缺陷 3（假更新横幅）、缺陷 4（同步静默覆盖本地修改）。
2. **P2（数据一致性/流程）**：缺陷 7（部分目标替换导致锁与目标不一致、一致性检查漏检）、缺陷 5（AddSkill 跳设置丢失状态）。
3. **P3（体验/边界）**：缺陷 6（文案）、缺陷 8（扫描包含 `.skillpack`）、缺陷 9（自定义 Registry Read 回退）。
4. **日志与可诊断性**：按第 5.2 节 L1–L8 实施（actionId 贯穿、错误码、Agent 逐项探测日志、慢 IPC 排除模态对话框、语义化事件名、可读活动面板）。
5. 为以上缺陷补充前端/Rust 回归测试（尤其 `ContentConfirmDialog` 重开重置、Discover 刷新后状态清空、详情同步确认、部分目标替换一致性）。

---

### 附：测试产物

- 检查结果：`tmp/ui-qa/report/results.jsonl`（274 条，含 PASS/FAIL 与说明）
- 截图：`tmp/ui-qa/shots/`（144 张）
- 复现脚本：`tmp/ui-qa/scripts/`（`step*.py`、原生对话框/窗口控制 `.ps1`）
- 本地 Registry 夹具：`tmp/ui-qa/registry/`（v1/v2 index、meta、归档）
- 沙箱应用日志：`tmp/ui-qa/home/.skillpack/logs/app.log`
