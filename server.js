'use strict';

// LAN 오목 서버: 외부 패키지 없이 Node 내장 모듈만 사용한다.
// 화면 갱신은 SSE(/events), 행동은 JSON POST(/api/*)로 주고받는다.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const { Room } = require('./src/room');

const CONFIG = {
  port: Number(process.env.PORT) || 7777,
  portTries: 10,
  moveTimeMs: Number(process.env.MOVE_TIME_MS) || 30000,
  reconnectGraceMs: Number(process.env.GRACE_MS) || 60000,
  tickMs: 200,
  heartbeatMs: 15000,
  maxBodyBytes: 2048,
  openBrowser: process.env.NO_OPEN !== '1',
};

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

let lanUrls = [];
const clients = new Set();

const room = new Room({
  moveTimeMs: CONFIG.moveTimeMs,
  reconnectGraceMs: CONFIG.reconnectGraceMs,
  onChange: () => broadcast(),
});

function findLanAddresses() {
  const addresses = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) addresses.push(info.address);
    }
  }
  // 사설망 주소(192.168 > 10 > 172)를 앞에 둔다.
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  return addresses.sort((a, b) => rank(a) - rank(b));
}

function snapshotFor(token) {
  return room.snapshot(room.seatOf(token), { lan: lanUrls });
}

function broadcast() {
  for (const client of clients) {
    client.res.write(`data: ${JSON.stringify(snapshotFor(client.token))}\n\n`);
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > CONFIG.maxBodyBytes) {
        reject(new Error('body-too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed = text ? JSON.parse(text) : {};
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('bad-json'));
      }
    });
    req.on('error', reject);
  });
}

const ACTIONS = {
  '/api/join': (body) => room.join(body.token, body.name),
  '/api/move': (body) => room.move(body.token, body.x, body.y),
  '/api/resign': (body) => room.resign(body.token),
  '/api/rematch': (body) => room.rematch(body.token),
  '/api/name': (body) => room.setName(body.token, body.name),
};

async function handleAction(req, res, action) {
  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    sendJson(res, 400, { ok: false, error: error.message });
    return;
  }
  const result = action(body);
  const status = result.ok ? 200 : (result.error === 'full' ? 409 : 400);
  sendJson(res, status, result);
}

function handleEvents(req, res, url) {
  const token = url.searchParams.get('token') || '';
  if (room.seatOf(token) === -1) {
    sendJson(res, 403, { ok: false, error: 'not-joined' });
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1500\n\n');
  const client = { res, token };
  clients.add(client);
  room.connect(token); // 내부에서 broadcast → 새 클라이언트도 첫 상태를 받는다.
  req.on('close', () => {
    clients.delete(client);
    room.disconnect(token);
  });
}

function serveStatic(res, pathname) {
  let relative;
  try {
    relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    res.writeHead(400).end();
    return;
  }
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (relative.includes('\0') || !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('없는 파일입니다.');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (req.method === 'POST' && Object.hasOwn(ACTIONS, url.pathname)) {
    handleAction(req, res, ACTIONS[url.pathname]).catch((error) => {
      console.error('[오목] 요청 처리 실패:', error);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'server-error' });
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    handleEvents(req, res, url);
    return;
  }
  if (req.method === 'GET') {
    try {
      serveStatic(res, url.pathname);
    } catch (error) {
      console.error('[오목] 파일 응답 실패:', error.message);
      if (!res.headersSent) res.writeHead(400).end();
    }
    return;
  }
  res.writeHead(405).end();
});

function openBrowser(url) {
  const command = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(command, (error) => {
    if (error) console.error('[오목] 브라우저를 자동으로 열지 못했습니다. 직접 주소를 열어 주세요:', url);
  });
}

function listen(port, triesLeft) {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && triesLeft > 1) {
      listen(port + 1, triesLeft - 1);
      return;
    }
    console.error('[오목] 서버를 시작하지 못했습니다:', error.message);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    lanUrls = findLanAddresses().map((ip) => `http://${ip}:${port}`);
    const local = `http://localhost:${port}`;
    console.log('');
    console.log('  ● LAN 오목 서버가 켜졌습니다.');
    console.log(`  ● 이 PC:      ${local}`);
    if (lanUrls.length) {
      lanUrls.forEach((u) => console.log(`  ● 상대 접속:  ${u}`));
    } else {
      console.log('  ● 네트워크 주소를 찾지 못했습니다. 와이파이/랜 연결을 확인하세요.');
    }
    console.log('  ● 끝내려면 이 창을 닫거나 Ctrl+C 를 누르세요.');
    console.log('');
    if (CONFIG.openBrowser) openBrowser(local);
  });
}

setInterval(() => room.tick(), CONFIG.tickMs);
setInterval(() => {
  for (const client of clients) client.res.write(': ping\n\n');
}, CONFIG.heartbeatMs);

listen(CONFIG.port, CONFIG.portTries);
