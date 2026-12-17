# skillpack 全量 UI 回归测试报告（第二轮）

日期：2026-12-17
测试对象：`main` 分支 `02ae179`（v0.3.4 release 构建）
测试方式：隔离沙箱 `tmp/ui-qa` + 隐藏窗口 release 应用 + WebView2 远程调试，通过真实前端点击/输入键盘操作；原生文件夹/文件对话框使用 Win32 脚本驱动；同时核对磁盘文件、`lock.json`、配置、`app.log` 与进程状态。真实用户目录未被写入。

---

## 1. 结论摘要

- **核心功能闭环完整可用**：安装、更新、替换、同步、移除、内容检查、本地技能、收藏、Agents、设置/备份/导出导入、中英文、窗口关闭行为与重启持久化全部通过真实 UI 点击验证。
- **发现 1 个真实功能缺陷**：已安装且记录在锁文件中的 Claude Code 包 Hook，被 Settings → Data → Consistency check 误报为 “Leftover hook in Claude settings”。只要包 Hook 处于启用状态，一致性检查就无法通过。
- 本轮原始 UI 检查共 258 个唯一检查 ID：234 PASS、24 FAIL。24 条 FAIL 中，22 条为旧测试脚本的文案/选择器/状态假设过时（均已逐项复核应用行为正常），2 条（`SET-DATA-8`、`BUG-HOOK-1`）指向同一个真实缺陷。
- 自动化测试同时全量通过：前端 87 文件 / 472 测试；`npm run typecheck`；Rust lib 37；Rust core 28。

---

## 2. 真实缺陷

### 一致性检查误报活跃包 Hook 为残留

- **复现**：安装含 Hook 的包（QA Demo Suite），在包详情勾选安装 Hooks 并确认安装；随后打开 Settings → Data → Check consistency。
- **现象**：结果显示 `1 item needs attention`；问题为 `Leftover hook in Claude settings`，路径 `.claude/settings.json`，说明 `Claude settings.json still references a skillpack runtime hook`。
- **实际数据**：`lock.json` 的 `packages["qa-suite"].hooks.added` 已完整记录该 `SessionStart` 命令；`.claude/settings.json` 中的命令与锁记录一致，属于正常启用的 Hook，不应被当作残留。
- **原因定位**：`src-tauri/src/consistency.rs` 的一致性检查只判断 `settings.json` 是否包含 `.skillpack/packages` 路径标记，没有排除 `lock.packages[*].hooks.added` 中登记的活跃 Hook。
- **影响**：任何启用包 Hook 的用户执行一致性检查都会看到误报；可能误导用户手工清理正常的 Hook。
- **建议**：一致性检查先收集 `lock.packages` 中登记的活跃 Hook，仅将未登记或移除后的残留引用标记为 `leftover-hook`；补充 Rust 集成测试：安装 Hook 后一致 → 移除 Hook 后一致 → 手工残留引用仍被检出。
- **修复状态**：已修复并提交 `82c4b3b`。`consistency.rs` 现按 `settingsPath` 收集 `lock.packages[*].hooks.added` 中登记的 Hook 字符串，只对未登记的 `.skillpack/packages` 引用报告 `leftover-hook`；新增集成测试 `consistency_accepts_registered_hooks_and_flags_unregistered_ones`（RED→GREEN），并在隐藏窗口 release 应用中复测一致性检查显示 `Everything is consistent.`。

---

## 3. 已修复缺陷回归结果

| 缺陷                             | 验证结果                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| D1 内容确认取消/失败后重置       | 通过：取消重开未勾选；严格模式拦截后再次安装重新弹出且 Continue 禁用                                       |
| D2 严格模式拦截文案与入口        | 通过：显示 “Install blocked … Strict mode”，仅 Close / Open settings；Open settings 留在包页，关闭返回原页 |
| D3 刷新索引后假更新横幅          | 通过：Discover 刷新 v2 后离开再进入不再显示横幅                                                            |
| D4 同步覆盖确认                  | 通过：包详情 Sync package、技能详情 Sync 均出现覆盖确认，取消不覆盖，确认后修复                            |
| D5 AddSkill Open settings        | 通过：设置以覆盖层打开，修改策略关闭后仍在审核页并即时解除阻断                                             |
| D6 单技能移除文案                | 通过：显示 “Remove skill … Remove <skill> from …”                                                          |
| D7 本地技能多目标替换与一致性    | 通过：8 个已装目标全部更新、锁 hash 更新；篡改单目标后一致性报告 hash mismatch，同步后恢复                 |
| D8 扫描主目录排除 `.skillpack`   | 通过：User home 扫描 8 个目录，不含 `.skillpack` 或缓存目录                                                |
| D9 自定义 Registry 读取 SKILL.md | 通过：包详情 Read 从本地归档/缓存加载正文                                                                  |

日志/性能回归：

- 关键事件均带 `actionId`；同一次安装的 `install.start` / `registry.install` 共享同一 `actionId`。
- 严格模式拦截错误带 `code: CONTENT_BLOCKED`，Recent activity 中以错误级别显示并带错误码。
- `content.checked` 日志级别为 `info`，`contentLevel` 独立字段正确；`skills.sync` 含 `skillNames`/`targetIds`/`driftOverwritten`/`durationMs`；`config.set` 含 `registryUrl`/`targetOverrides`。
- 原生文件夹/导出/导入对话框未产生 `ipc.slow` 噪声。
- 安装两个技能后宿主验证日志出现 `cached: true`。
- Agents 强制刷新：`probed:0 reused:9 force:true durationMs≈132ms`；重启后 Agents 0.15s 使用持久化缓存且无新探测日志。
- 连续 24 次页面切换：平均 0.071s、最大 0.104s；重启后 Overview 0.15s 可交互；Discover 重启后命中缓存且 0 次网络请求。
- Recent activity 面板可刷新并显示友好文案、错误码与操作 ID。

---

## 4. 测试脚本假设过时项（非应用缺陷）

以下旧脚本断言与当前 UI 文案/存储位置/执行顺序不一致，已人工复核应用行为正常：

- `SET-REG-0/1/7`：初始显示内置 702 条索引；自定义索引需刷新后 Sources 才显示 `qa-skills`；重跑脚本时 Custom index 折叠状态导致选择器失败。
- `PKG-DEMO-3`：文件预览位于 Check 页（AUD-13 已通过），包详情内容弹窗无 Preview 按钮。
- `PKG-DEMO-13`：安装完成后以 toast 与逐目标结果列表反馈，不出现旧文案 “Installed”。
- `STRICT-3`：弹窗文案已改为 “Install blocked … install check blocked this installation (Strict mode)”。
- `RISK-9`：脚本在断言前自行勾选复选框；D1 已由 `RISK-8`、`DEF-01` 验证。
- `SUITE-5/6/13`：组件 agent 文件名为 `qa-suite__reviewer.md`；未安装 Hook 时 `settings.json` 不存在而非 `{}`。
- `SKL-3/5`：收藏持久化在 `favorites.json`；详情标题为 “Latest check”。
- `FAV-5/10`：备注输入使用 aria-label 而非可见标题；收藏计数显示总数，搜索过滤卡片正常。
- `AUD-6b`：空过滤文案为 “No matching results”。
- `DASH-3`：`attention=review` 查询参数被消费后从 URL 移除，但 Review 过滤已生效。
- `PAL-1`：命令面板共 11 个命令，包含全部页面与动作。
- `UPD-8c/13`：详情显示 `Version 1.1.0` 且更新成功；Suite 更新更新了包 `sourceCommit`，同 hash 技能被跳过并清除更新徽标。
- `DISC-SUBMIT-1`：未填自定义提交仓库时回退到官方仓库，实际打开了 GitHub new issue 页面（日志 `system.openExternal host=github.com`），已关闭该浏览器窗口。
- `LOG-2b`：脚本把 3 次安装的 actionId 合并比较；按 jobId 核对每次安装均只有一个 actionId。
- `AGT-15`：文件夹扫描结果按包含 SKILL.md 的目录返回 `scan-folder` 与 `nested`。

---

## 5. 说明与未覆盖项

- 测试期间系统剪贴板曾短暂被占用，应用正确提示 “clipboard is busy”；稍后剪贴板恢复后，调用命令/备用命令/Copy path/收藏命令复制均验证成功。
- 全程使用隐藏窗口（`SKILLPACK_E2E_HIDDEN=1`），未显示主窗口；最小化/托盘/退出通过窗口句柄、日志与进程状态验证，未执行会显示窗口的 restore/show 操作。
- 测试产生的 Explorer 窗口、外部浏览器窗口、测试应用进程与本地 Registry 服务均已关闭；`tmp/ui-qa` 沙箱夹具已恢复基线。
- 未执行托盘图标右键菜单的原生点击；未在线访问公网官方索引（使用本地 Registry 夹具）；未写入真实用户目录。

## 6. 产物位置

- 原始检查结果：`tmp/ui-qa/report/results.jsonl`
- 步骤日志：`tmp/ui-qa/report/step*.log`
- 截图：`tmp/ui-qa/shots/`
- 本轮新增脚本：`step15_local_add.py`、`step28_update_flow.py`、`step29_window_hidden.py`、`step31_settings_data.py`、`step32_ui_quality.py`、`step33_defects.py`、`step34_scan.py`
