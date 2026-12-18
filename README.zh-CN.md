<div align="center">

<img src="src-tauri/icons/128x128.png" alt="skillpack 图标" width="96" height="96">

# skillpack

### 本地优先的多 Agent 技能管理桌面应用

一次安装、检查内容，并同步到 Claude Code、Codex、OpenCode、Gemini CLI、Grok、OpenClaw、Hermes 与 Pi。

[English](README.md) | [简体中文](README.zh-CN.md)

[![最新版本](https://img.shields.io/github/v/release/CildCo/skillpack?style=flat&label=version&color=2f6f5e)](https://github.com/CildCo/skillpack/releases/latest)
[![下载次数](https://img.shields.io/github/downloads/CildCo/skillpack/total?style=flat&color=2f6f5e)](https://github.com/CildCo/skillpack/releases/latest)
![平台](https://img.shields.io/badge/platform-Windows%20x64-0078D4?style=flat)
![Tauri v2](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?style=flat)
![许可证](https://img.shields.io/badge/license-MIT-blue?style=flat)
![本地优先](https://img.shields.io/badge/local--first-no%20telemetry-0f6b46?style=flat)

**[下载安装](#下载安装) · [功能特性](#功能特性) · [界面截图](#界面截图) · [快速开始](#快速开始) · [常见问题](#常见问题) · [文档](#文档)**

</div>

![skillpack 概览](docs/screenshots/overview.png)

## 为什么需要 skillpack？

每个编程 Agent 都把自己的技能放在各自目录里。给多个 Agent 安装同一个技能，通常要手动复制目录、分别更新每一份副本，还要打开脚本和 Hook 才能知道技能到底包含什么。安装是否健康、和索引相比是否落后、已打开的会话什么时候能识别新技能，也很难一眼看清。

skillpack 把这些流程收进一个本地桌面应用：

|          | 没有 skillpack            | 使用 skillpack                               |
| -------- | ------------------------- | -------------------------------------------- |
| **安装** | 逐个复制到每个 Agent 目录 | 自动检测目标，一次安装到多个 Agent           |
| **检查** | 打开文件自己判断内容      | 集中查看能力、脚本、Hook 和需要留意的地方    |
| **更新** | 手动重新下载并覆盖副本    | 确认后统一更新，失败时自动保留旧版本         |
| **管理** | 记住路径和调用命令        | 在一个窗口查看版本、同步状态、冲突和调用命令 |

## 功能特性

### 一个窗口管理所有 Agent

- **环境概览**：首次打开 Agents 页时检测本机 CLI、当前版本、最新版本、技能目录和安装冲突。
- **多目标安装**：一次把技能安装到多个 Agent，并可从技能行复制对应的调用命令。
- **同步、修复与移除**：让多个目标保持一致，发现副本漂移，不用手动翻找目录。
- **会话级检测缓存**：切换页面时复用最近的检测结果，过期后在后台静默刷新。

### 安装前先看清内容

- **精选 Discover 索引**：安装前查看来源仓库、固定 commit、许可证、内容摘要和兼容性。
- **可解释的内容检查**：静态规则覆盖脚本、隐藏字符、Hook 配置、元数据权限和安装包脚本；每条结果都会解释发现了什么、该检查什么。
- **文件预览与扫描覆盖**：一次展开一条结果，预览源文件并高亮对应行，同时查看哪些文件被扫描或跳过。
- **按版本信任**：可以把审查过的内容版本标记为信任；信任只对当前检查内容生效，文件变化后自动失效。

### 安全、明确的更新流程

- **固定版本并校验**：远程技能从固定 commit 下载，写入 Agent 目录前按已保存的哈希校验。
- **不静默升级**：更新需要确认，所有已安装目标一并替换；任何目标失败都会保留旧版本。
- **签名的应用更新**：启动时或 **设置 → 关于** 中可检查新版 skillpack，确认后校验签名并安装。详见 [更新与索引机制](docs/updates.zh-CN.md#应用更新)。
- **内容确认**：包含 Hook 或被规则标记的内容会在安装或更新前提醒；严格模式可以直接阻止“需留意”项。
- **不执行技能代码**：skillpack 只安装和检查文件。内容检查是启发式辅助，不代表安全保证。

### 为日常使用而设计

- **收藏与备注**：把高频技能固定到独立页面，并添加自己的使用提醒。
- **可读的诊断信息**：**设置 → 数据 → 最近活动**用易懂文案展示最近操作与错误，并通过操作 ID 关联本地日志。
- **明确的 Agent 生效提示**：安装或更新后，会提示已打开的会话可能需要新开会话或重启；Claude Code 还会提示 `/reload-skills`。
- **本地优先**：本地管理可离线使用，不收集遥测，应用内置离线索引。
- **轻量索引检查**：元数据检查按每日、每周或关闭的周期执行；完整索引刷新支持 ETag、哈希校验和 jsDelivr 自动回退。

## 界面截图

<table>
<tr>
<td align="center" width="50%">
<img src="docs/screenshots/overview.png" alt="skillpack 概览页，显示需要留意的项目、已检测 Agent 和最近安装的技能" width="100%"><br>
<sub><b>概览</b> — 当前需要处理什么、下一步做什么</sub>
</td>
<td align="center" width="50%">
<img src="docs/screenshots/agents.png" alt="skillpack Agents 页，显示检测到的 CLI 版本、技能目录和安装冲突" width="100%"><br>
<sub><b>Agents</b> — 版本、路径和安装冲突</sub>
</td>
</tr>
<tr>
<td align="center" width="50%">
<img src="docs/screenshots/discover.png" alt="skillpack Discover 页面，显示精选包、许可证和兼容性" width="100%"><br>
<sub><b>Discover</b> — 浏览精选来源并检查技能包</sub>
</td>
<td align="center" width="50%">
<img src="docs/screenshots/content-check.png" alt="skillpack 内容检查页，显示左侧摘要列表、紧凑结果行和展开的结果详情" width="100%"><br>
<sub><b>内容检查</b> — 摘要列表、紧凑结果和详细依据</sub>
</td>
</tr>
<tr>
<td align="center" width="50%">
<img src="docs/screenshots/installed.png" alt="skillpack 已安装页，显示默认收起的技能包、本地技能和可用更新" width="100%"><br>
<sub><b>已安装</b> — 技能包默认收起，保留本地技能和更新入口</sub>
</td>
<td align="center" width="50%">
<img src="docs/screenshots/package.png" alt="skillpack 包详情页，显示技能列表、来源信息和更新操作" width="100%"><br>
<sub><b>包详情</b> — 技能、来源和更新操作集中展示</sub>
</td>
</tr>
</table>

## 支持的 Agent

skillpack 支持管理 8 个编程 Agent 的技能。每个 Agent 的技能目录会按 skillpack 配置、工具官方环境变量、默认用户目录的顺序解析。

| Agent       | 用户级技能目录                                                 | 环境变量覆盖          |
| ----------- | -------------------------------------------------------------- | --------------------- |
| Claude Code | `~/.claude/skills`                                             | `CLAUDE_CONFIG_DIR`   |
| Codex       | `~/.agents/skills`、`~/.codex/skills`                          | `CODEX_HOME`          |
| OpenCode    | `~/.config/opencode/skills`、`~/.agents/skills`                | `XDG_CONFIG_HOME`     |
| Gemini CLI  | `~/.gemini/skills`、`~/.agents/skills`                         | `GEMINI_CLI_HOME`     |
| Grok        | `~/.grok/skills`、`~/.agents/skills`                           | `GROK_HOME`           |
| OpenClaw    | `~/.openclaw/skills`、`~/.agents/skills`、workspace 技能目录   | 由自身配置解析        |
| Hermes      | 默认 profile 目录（Windows 为 `%LOCALAPPDATA%\hermes\skills`） | `HERMES_HOME`         |
| Pi          | `~/.pi/agent/skills`、`~/.agents/skills`                       | `PI_CODING_AGENT_DIR` |

完整目录说明、不同入口差异和注意事项见 [Agent 路径与入口](docs/agents.zh-CN.md)。

## 下载安装

[**下载最新 Windows x64 安装包**](https://github.com/CildCo/skillpack/releases/latest)

| 项目     | 说明                                                           |
| -------- | -------------------------------------------------------------- |
| 系统     | Windows 10 或 Windows 11，x64                                  |
| 运行环境 | Microsoft Edge WebView2 Runtime                                |
| 安装方式 | NSIS 安装程序，按当前用户安装                                  |
| 校验文件 | Releases 页面提供的 `skillpack_<version>_x64-setup.exe.sha256` |

下载后可以校验安装包：

```powershell
certutil -hashfile skillpack_<version>_x64-setup.exe SHA256
```

> 当前打包目标为 Windows x64，其他平台暂未正式提供安装包。

## 快速开始

1. **检查本机环境**：打开 **Agents**，skillpack 会检测每个 Agent 的版本、技能目录和安装冲突。
2. **添加或发现技能**：从 **已安装 → 添加技能** 选择本地文件夹，或在 **Discover** 浏览来源并先查看内容摘要。
3. **选择目标并安装**：一次安装到一个或多个 Agent，然后可以在 **已安装** 页面管理、同步或移除副本。
4. **刷新已打开的会话**：已经打开的 Agent 会话可能需要新开会话或重启后才能看到新技能；Claude Code 可以先尝试 `/reload-skills`。

## 隐私与安全

- **本地优先**：本地添加、列表、同步、移除和内容检查都可以离线完成，不收集遥测。
- **不执行技能代码**：skillpack 只读取、检查和写入技能文件。
- **远程安装固定版本**：远程条目固定到具体 commit，写入前按已保存的哈希校验。
- **更新必须确认**：已安装技能不会静默升级；更新需要确认，单个目标失败时会回滚并保留旧版本。
- **索引刷新透明**：打开 Discover 或已安装页时，最多按设置的周期检查一次小型元数据文件；完整索引只在主动刷新时下载，不信任索引里附带的下载链接。
- **不需要运行服务器**：正式版本内嵌界面，不监听本地端口。

内容检查是启发式辅助，能帮助发现值得留意的内容，但不能保证技能完全安全。安装前请结合来源、维护者和自己的判断。

更多说明见 [更新与索引机制](docs/updates.zh-CN.md) 和 [Registry 维护说明](registry/README.md)。

## 常见问题

**skillpack 会执行我的技能代码吗？**
不会。它只安装、复制和静态检查文件。Hook 和脚本只会由你安装到的 Agent 在运行时执行。

**需要启动服务器或开放端口吗？**
不需要。skillpack 是本地桌面应用；正式版本内嵌界面，不运行本地 Web 服务。

**会覆盖已有的同名技能吗？**
不会。来自不同来源的同名技能会分开保留；替换不同版本需要明确确认。

**已经打开的 Agent 会话会立即加载新技能吗？**
取决于 Agent 和版本。建议先新开会话；仍未出现时重启对应 Agent 客户端。Claude Code 可以先尝试 `/reload-skills`，不必重启。

**配置、安装状态和日志存在哪里？**
在用户目录下的 `~/.skillpack`。**设置 → 数据** 会显示实际路径，支持打开目录、查看通俗的**最近活动**、一致性检查和清理缓存。详见 [排查问题](docs/troubleshooting.zh-CN.md)。

**如何管理不在内置列表中的 Agent？**
在 **Agents** 页面把它的技能目录添加为自定义目录。内置目标只包含已验证会读取对应技能目录的 Agent。详见 [Agent 路径与入口](docs/agents.zh-CN.md)。

**更新是如何工作的？**
应用会把本地锁文件和当前索引比较。更新需要确认，应用前会重新检查内容，所有已安装目标一起替换；单个目标失败时恢复旧文件。详见 [更新与索引机制](docs/updates.zh-CN.md)。

**为什么目前只提供 Windows x64 安装包？**
当前发布目标为 Windows x64 和 WebView2，其他平台暂未正式支持。

## 开发

环境要求：Node.js 20+、Rust 稳定工具链（Windows 需要 MSVC 构建工具）和 WebView2。

```bash
npm install
npm test
npm run dev
```

常用命令：

```bash
npm run typecheck
npm run lint
cd src-tauri && cargo test
npm run package
```

`npm run package` 会构建 Rust 后端和前端，并在 `src-tauri/target/release/bundle/nsis/` 生成 NSIS 安装包。详细说明见 [开发与构建](docs/development.zh-CN.md)。

## 参与贡献

- 按 [registry/submissions/README.md](registry/submissions/README.md) 提交新的技能来源。
- 遇到问题或有功能建议时，通过仓库的 Issue 模板反馈。
- 公开内容请勿包含私人路径、凭据或个人隐私信息。

## 文档

- [Agent 路径与入口](docs/agents.zh-CN.md)
- [更新与索引机制](docs/updates.zh-CN.md)
- [开发与构建](docs/development.zh-CN.md)
- [排查问题](docs/troubleshooting.zh-CN.md)
- [Registry 维护说明](registry/README.md)

## 许可证

[MIT](LICENSE)
