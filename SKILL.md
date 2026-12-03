# Agent Remote Skill —— 让控制端远程操作这台电脑

> 版本：v0.1.0（MVP）
> 仓库：https://github.com/abokyoy/agent-remote-skill
> 零依赖：只用 Node 18+ 内置模块。

## 这是什么

一套「智能体遥控」协议+实现。装上后：

- **被控端**：运行 `npx agent-remote-host`，显示地址+一次性密钥，等待控制端连接。
- **控制端**：运行 `npx agent-remote-client <地址> <密钥>`，连接后即可远程执行命令、读写文件。

## 包内容

```
agent-remote-skill/
├── SKILL.md / SETUP.md     ← 协议说明 + 装机剧本
├── bin/
│   ├── host.mjs            ← 被控端：起服务、显示地址+密钥
│   └── client.mjs          ← 控制端：连接被控端、下发命令
├── src/
│   ├── server.js           ← 被控端 HTTP/WebSocket 服务
│   ├── client.js           ← 控制端连接逻辑
│   └── crypto.js           ← 一次性密钥生成与校验
└── package.json
```

## 快速开始

### 被控端（这台电脑）

```bash
npx agent-remote-host
```

输出：
```
Agent Remote Host v0.1.0
地址: http://192.168.1.100:8899
密钥: 123456
等待控制端连接...
```

### 控制端（另一台电脑/智能体）

```bash
npx agent-remote-client http://192.168.1.100:8899 123456
```

连接成功后进入交互式 shell，可以执行命令。

## 安全说明

- 一次性密钥：每次启动 host 生成，6 位数字，连接成功后作废。
- 密钥错误 3 次：host 自动退出，需重新启动。
- 所有命令在被控端本地执行，控制端只发指令。

## 协议

```
POST /api/remote/connect   {key: "123456"} → {sessionId, ok}
POST /api/remote/exec      {sessionId, cmd, args} → {stdout, stderr, code}
GET  /api/remote/events    SSE 事件流（连接状态、命令结果）
POST /api/remote/disconnect {sessionId}
```

## 已知边界

- 单命令执行默认 60 秒超时。
- 暂不支持文件传输（后续版本加）。
- 暂不支持多控制端同时连接。

## 部署注意（重要）

### WorkBuddy / CodeBuddy 沙箱环境

如果你是在 WorkBuddy（CodeBuddy）的 Bash 工具里启动 host：

- **必须用 WorkBuddy 的后台任务机制**（`run_in_background=true`），**不要用 bash 的 `&` 后台**。
- 原因：bash `&` 拉起的后台进程在沙箱里会被限制创建子进程，导致 host 收到 exec 请求后 spawn 任何命令都返回 `code 5`（拒绝访问）。WorkBuddy 托管的后台任务没有这个问题。
- 同理，host 里 spawn 子进程时已主动洗掉 `HTTP_PROXY/HTTPS_PROXY` 等沙箱注入的代理变量（见 `bin/host.mjs` 的 `cleanEnv()`），避免子进程继承死代理。

### 普通环境（直接双击 / 终端运行）

无任何限制，`node bin/host.mjs` 或 `npx agent-remote-host` 直接跑即可。
