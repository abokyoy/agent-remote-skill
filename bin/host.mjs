#!/usr/bin/env node
// Agent Remote Host - 被控端服务
// 零依赖：只用 Node 18+ 内置模块

import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import os from 'node:os';

const PORT = process.env.REMOTE_PORT || 8899;
const KEY = String(randomInt(100000, 999999)); // 6位一次性密钥
let sessionId = null;
let keyAttempts = 0;
const MAX_ATTEMPTS = 3;

// 获取本机局域网 IP
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

// 构造干净的子进程环境：洗掉 WorkBuddy 沙箱注入的死代理变量
// （HTTP_PROXY 指向 127.0.0.1:xxxx 的沙箱出口，子进程继承后网络/进程调用会莫名失败）
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(https?_proxy|all_proxy|no_proxy)$/i.test(k)) delete env[k];
  }
  return env;
}

// 用 spawn 执行命令，避免 exec 的 shell 依赖问题
function runCommand(cmd, args = []) {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const env = cleanEnv();
    let child;

    if (isWindows) {
      // Windows: 用 cmd /c 执行，支持管道和重定向
      child = spawn('cmd', ['/c', cmd, ...args], {
        timeout: 60000,
        windowsHide: true,
        env
      });
    } else {
      // Unix: 直接执行
      child = spawn(cmd, args, {
        timeout: 60000,
        env
      });
    }

    let stdout = '';
    let stderr = '';
    let killed = false;

    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGTERM');
    }, 60000);

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        ok: code === 0 && !killed,
        stdout,
        stderr,
        code: killed ? -1 : (code ?? -1)
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        stdout,
        stderr: stderr + err.message,
        code: -1
      });
    });
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;

  // 连接认证
  if (path === '/api/remote/connect' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { key } = JSON.parse(body);
        if (key === KEY) {
          sessionId = Math.random().toString(36).slice(2, 18);
          keyAttempts = 0;
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true, sessionId }));
          console.log(`[+] 控制端已连接，会话: ${sessionId}`);
        } else {
          keyAttempts++;
          res.writeHead(403);
          res.end(JSON.stringify({ ok: false, error: '密钥错误', attemptsLeft: MAX_ATTEMPTS - keyAttempts }));
          console.log(`[-] 密钥错误，剩余尝试次数: ${MAX_ATTEMPTS - keyAttempts}`);
          if (keyAttempts >= MAX_ATTEMPTS) {
            console.log('[!] 密钥错误次数过多，服务退出');
            process.exit(1);
          }
        }
      } catch (e) {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: '请求格式错误' }));
      }
    });
    return;
  }

  // 执行命令
  if (path === '/api/remote/exec' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { sessionId: sid, cmd, args = [] } = JSON.parse(body);
        if (sid !== sessionId) {
          res.writeHead(403);
          res.end(JSON.stringify({ ok: false, error: '会话无效' }));
          return;
        }

        const fullCmd = args.length > 0 ? `${cmd} ${args.join(' ')}` : cmd;
        console.log(`[>] 执行: ${fullCmd}`);

        const result = await runCommand(cmd, args);
        res.writeHead(200);
        res.end(JSON.stringify(result));
        console.log(`[<] 完成: ${fullCmd} (code: ${result.code})`);
      } catch (e) {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: '请求格式错误' }));
      }
    });
    return;
  }

  // 断开连接
  if (path === '/api/remote/disconnect' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { sessionId: sid } = JSON.parse(body);
        if (sid === sessionId) {
          sessionId = null;
          console.log('[+] 控制端已断开');
        }
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: '请求格式错误' }));
      }
    });
    return;
  }

  // 健康检查
  if (path === '/api/remote/health' && req.method === 'GET') {
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, version: '0.1.0', connected: !!sessionId }));
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
});

const ip = getLocalIP();
server.listen(PORT, () => {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║     Agent Remote Host v0.1.0             ║');
  console.log('╠══════════════════════════════════════════╣');
  console.log(`║  地址: http://${ip}:${PORT}`.padEnd(42) + '║');
  console.log(`║  密钥: ${KEY}`.padEnd(42) + '║');
  console.log('╠══════════════════════════════════════════╣');
  console.log('║  等待控制端连接...                        ║');
  console.log('║  密钥错误 3 次将自动退出                  ║');
  console.log('╚══════════════════════════════════════════╝');
  console.log('');
  console.log('控制端连接命令:');
  console.log(`  npx agent-remote-client http://${ip}:${PORT} ${KEY}`);
  console.log('');
});

// 优雅退出
process.on('SIGINT', () => {
  console.log('\n[!] 收到退出信号，关闭服务...');
  server.close(() => process.exit(0));
});
