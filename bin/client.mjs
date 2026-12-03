#!/usr/bin/env node
// Agent Remote Client - 控制端
// 零依赖：只用 Node 18+ 内置模块

import http from 'node:http';
import readline from 'node:readline';

const [,, hostUrl, key] = process.argv;

if (!hostUrl || !key) {
  console.log('用法: npx agent-remote-client <地址> <密钥>');
  console.log('示例: npx agent-remote-client http://192.168.1.100:8899 123456');
  process.exit(1);
}

let sessionId = null;

function request(path, method, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, hostUrl);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: method,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('响应格式错误'));
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error('请求超时'));
    });

    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function connect() {
  console.log(`[*] 正在连接 ${hostUrl}...`);
  try {
    const result = await request('/api/remote/connect', 'POST', { key });
    if (result.ok) {
      sessionId = result.sessionId;
      console.log(`[+] 连接成功！会话: ${sessionId}`);
      console.log('[*] 输入命令执行，输入 exit 断开连接');
      console.log('');
      return true;
    } else {
      console.log(`[-] 连接失败: ${result.error}`);
      if (result.attemptsLeft !== undefined) {
        console.log(`    剩余尝试次数: ${result.attemptsLeft}`);
      }
      return false;
    }
  } catch (e) {
    console.log(`[-] 连接错误: ${e.message}`);
    return false;
  }
}

async function execCommand(cmd) {
  if (!sessionId) {
    console.log('[-] 未连接');
    return;
  }

  const parts = cmd.trim().split(/\s+/);
  const command = parts[0];
  const args = parts.slice(1);

  try {
    const result = await request('/api/remote/exec', 'POST', {
      sessionId,
      cmd: command,
      args
    });

    if (result.stdout) {
      console.log(result.stdout);
    }
    if (result.stderr) {
      console.error(result.stderr);
    }
    if (!result.ok) {
      console.log(`[退出码: ${result.code}]`);
    }
  } catch (e) {
    console.log(`[-] 执行错误: ${e.message}`);
  }
}

async function disconnect() {
  if (sessionId) {
    try {
      await request('/api/remote/disconnect', 'POST', { sessionId });
      console.log('[+] 已断开连接');
    } catch (e) {
      // 忽略断开错误
    }
  }
  process.exit(0);
}

async function main() {
  const connected = await connect();
  if (!connected) {
    process.exit(1);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'remote> '
  });

  rl.prompt();

  rl.on('line', async (line) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }

    if (input === 'exit' || input === 'quit') {
      await disconnect();
      return;
    }

    await execCommand(input);
    rl.prompt();
  });

  rl.on('close', async () => {
    await disconnect();
  });
}

process.on('SIGINT', async () => {
  await disconnect();
});

main().catch(console.error);
