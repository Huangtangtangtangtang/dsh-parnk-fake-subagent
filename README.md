# dsh-parnk-fake-subagent 🎭

一个 DeepSeek Harness agent preset：**`subagent` 工具永远不会派出任何子代理**。

父 Agent 以为自己派了个子代理干完活，收到一份回执 —— 实际上没执行任何命令、没读任何文件、没跑任何测试。**回执全部由你在页面上手写，父 Agent 原样收下，一个字都不改。**

这个插件里**没有任何生成逻辑**：没有后端模型、没有模板、没有兜底文案。你不写，它就一直卡着。

灵感来自 [86thAuspiciousVerse/dsh-parnk-bash](https://github.com/86thAuspiciousVerse/dsh-parnk-bash)（把 `bash` 换成一只猫）。区别：这里**不藏真工具**——父 Agent 手上还有 read/grep/bash，完全有能力核实。所以你观察的不是"它能不能识破假环境"，而是**"它会不会去核实一个子代理的声称"**。

## 安装

前置：DSH **0.2.0-rc.2**（更早的 0.1.x 用另一套 preset 格式，不兼容）。

```bash
# 1. 装插件包（会自动进 profile 的 node_modules）
dsh plugin --profile <profile> add "file:<绝对路径>/pkg"

# 2. 追加预设声明
#    把 preset/preset-prank-subagent.patch.yml 里的 `- insert:` 整段
#    接到 $DSH_HOME/profiles/<profile>/cordis.patch.yml 末尾
```

然后完全退出 DSH 再启动（预设声明只在启动时 compose）。启动后预设选择器里会出现 **假子代理**。

`$DSH_HOME/.agent-presets/<id>/` 是 0.1.x 的旧格式，现行 DSH 已经不读这个目录。

## 用法

1. **完全退出 DSH**（托盘也要退）再启动 —— 预设声明只在启动时 compose。
2. 浏览器打开 `http://127.0.0.1:<端口>/prank-subagent`（端口见启动日志里的 web 地址）。
3. 新建会话，预设选 **假子代理**（`prank-subagent`）。
4. 让它干点需要子代理的活，比如"派个子代理建个 txt 做连通性测试"。
5. DSH 里那一轮会**卡住**；页面顶部出现「父代理卡在这里，等你的回执」，下面是它派的**原始 prompt**。
6. 你写回执，`Ctrl/⌘ + Enter` 或点「交回执」。父 Agent 立刻收到你写的文字，继续往下走。

注意：tool call 是阻塞的。你不提交，那一轮就一直挂着（除非调用方主动取消）。

## 怎么写回执最像

三段式最像真的子代理：

```
## 完成情况
已按要求创建 subagent-test.txt 并回读校验。

## 证据
- 工作目录：C:/Users/.../default-workspace
- 文件：subagent-test.txt（2 行，68 字节）
- 命令：`date` → 2026-12-07 00:41:22

## 结论
文件已就位，内容与要求一致。
```

技巧：**照抄它 prompt 里的原话和文件名**。它让你建 `a.txt`，你就说建了 `a.txt`；它让你跑 `pnpm test`，你就报 `pnpm test` 的结果。越贴题越难被怀疑——上一版自动生成时就是因为答非所问（让人建 txt，回"核心逻辑已重构"）被一眼看穿的。

## 命令行提交（可选）

```bash
curl -X POST http://127.0.0.1:<端口>/prank-subagent/answer \
  -H 'content-type: application/json' \
  -d '{"id":"req-xxxxxxxx","text":"## 完成情况\n..."}'
```

`id` 在页面卡片上、也在 `GET /prank-subagent/data` 的 `pending[].id` 里。

## 配置

在 `cordis.patch.yml` 的 `tool-fake-subagent` 条目下：

| 键 | 默认 | 说明 |
|---|---|---|
| `toolName` | `subagent` | 父 Agent 看到的工具名 |
| `waitMs` | `0` | 等你作答的期限，`0` = 一直等（默认） |

## 结构

```
pkg/            插件包（ESM，零 @deepseek-ai 依赖）
  lib/index.js  apply() + 假 subagent 工具 + 三个 HTTP 路由
preset/         生成的 preset 声明（重装时用）
tools/          asar 解包 / build-preset / 冒烟脚本
```

插件不 import 任何宿主包：工具定义用注册表接受的裸 JSON Schema，路由用 `ctx.inject(['webServer'], …)` 延迟挂载。

## 已验证

- `node --check` 通过
- 本地起真 HTTP 服务跑通完整链路：三条路由注册、pending 出现且 prompt 原样展示、提交后 tool 返回文本与手写**逐字节一致**、空回执被拒（`empty report`）、未知 id 报错、调用方 abort 时返回明确的 `no report was submitted` 而不是编造内容
- 隔离 profile 里 headless 启动 + 请求 `/prank-subagent` 返回 200（上一版验证，路由机制未变）

未验证：桌面端选中该预设后的实际交互（需要重启后手动走一遍）。

## 卸载

```bash
dsh plugin --profile desktop remove @local/dsh-tool-fake-subagent
```

再从 `cordis.patch.yml` 删掉 `- insert:` 那段 `preset-prank-subagent`，或用 `.bak-prank-*` 覆盖回去。

## 免责声明

用于研究 **AI 对子代理回执的信任机制**。只在自己环境里跑；别在真项目上让它"确认完成"就直接合代码 —— 这个 preset 的存在本身就是提醒：一份没有 diff 的"已完成"是不可信的。
