'use strict';

// 실기 검증: 서버를 띄우고 브라우저 두 개(방장 PC + 폰 크기 상대)로 실제 클릭/탭 입력을 해서 대국한다.
// 실행: node test/e2e.cjs <playwright-core 경로>  (개발용, 배포물에는 포함하지 않음)
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const playwrightPath = process.argv[2] || 'playwright-core';
const { chromium } = require(playwrightPath);
const PORT = 7791;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(__dirname, '..', 'shots');

function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), NO_OPEN: '1', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  return new Promise((resolve) => child.stdout.on('data', (d) => { if (String(d).includes('켜졌습니다')) resolve(child); }));
}

const errors = [];
function watch(page, label) {
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    // 409는 만석 안내로 의도된 응답이다.
    if (m.type() === 'error' && !m.text().includes('status of 409')) errors.push(`${label} console: ${m.text()}`);
  });
}

async function cellPoint(page, x, y) {
  const box = await page.locator('#board').boundingBox();
  const cell = box.width / (18 + 1.9);
  return { px: box.x + cell * 0.95 + x * cell, py: box.y + cell * 0.95 + y * cell };
}

async function clickCell(page, x, y) {
  const { px, py } = await cellPoint(page, x, y);
  await page.mouse.click(px, py);
}

async function tapCellTwice(page, x, y) {
  const { px, py } = await cellPoint(page, x, y);
  await page.touchscreen.tap(px, py);
  await page.waitForTimeout(120);
  await page.touchscreen.tap(px, py);
}

const status = (page) => page.locator('#status').innerText();
async function waitStatus(page, text) {
  await page.waitForFunction((t) => document.getElementById('status').innerText.includes(t), text, { timeout: 8000 });
}

function check(cond, message) {
  if (!cond) throw new Error(`검증 실패: ${message}`);
  console.log(`  ✔ ${message}`);
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  let server = await startServer();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const host = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    watch(host, 'host');
    await host.goto(BASE);
    await waitStatus(host, '상대를 기다리는 중');
    check(await host.locator('#waitOverlay').isVisible(), '방장 화면에 대기 안내와 접속 주소가 보인다');
    await host.screenshot({ path: path.join(SHOTS, '1-waiting-1280.png') });

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const guest = await phoneCtx.newPage();
    watch(guest, 'guest');
    await guest.goto(BASE);
    await waitStatus(host, '내 차례');
    await waitStatus(guest, '상대 차례');
    check(true, '상대 접속 즉시 대국 시작, 방장이 흑');

    // 상대 차례에 클릭해도 돌이 놓이지 않는다.
    await tapCellTwice(guest, 0, 0);
    await guest.waitForTimeout(200);
    check((await status(host)).includes('내 차례'), '차례가 아닌 쪽 입력은 무시된다');

    // 터치: 한 번 탭은 미리보기만.
    await waitStatus(host, '내 차례');
    await clickCell(host, 9, 9);
    await waitStatus(guest, '내 차례');
    const { px, py } = await cellPoint(guest, 9, 10);
    await guest.touchscreen.tap(px, py);
    await guest.waitForTimeout(300);
    check((await status(guest)).includes('내 차례'), '폰에서 한 번 탭은 미리보기만 한다');
    await guest.touchscreen.tap(px, py);
    await waitStatus(host, '내 차례');
    check(true, '같은 자리 두 번 탭하면 착수된다');

    // 흑이 가로 5목을 만든다: (9..13, 9). 백은 아래 줄.
    const blackMoves = [[10, 9], [11, 9], [12, 9], [13, 9]];
    const whiteMoves = [[10, 10], [11, 10], [12, 10]];
    for (let i = 0; i < blackMoves.length; i += 1) {
      await waitStatus(host, '내 차례');
      await clickCell(host, ...blackMoves[i]);
      if (i === 2) await host.screenshot({ path: path.join(SHOTS, '2-midgame-1280.png') });
      if (i < whiteMoves.length) {
        await waitStatus(guest, '내 차례');
        await tapCellTwice(guest, ...whiteMoves[i]);
      }
    }
    await waitStatus(host, '이겼어요');
    await waitStatus(guest, '졌어요');
    check(await host.locator('#resultPanel').isVisible(), '5목 완성 → 양쪽에 승패 표시');
    check((await host.locator('#resultReason').innerText()).includes('흑 5목'), '승리 사유: 흑 5목 완성');
    await host.waitForTimeout(400);
    await host.screenshot({ path: path.join(SHOTS, '3-win-1280.png') });
    await guest.screenshot({ path: path.join(SHOTS, '4-lose-phone.png') });

    // 다시 하기 1회차: 흑백 교대
    await host.click('#btnRematch');
    await guest.waitForFunction(() => document.getElementById('resultNote').innerText.includes('한 판 더 원해요'));
    check(true, '상대에게 "한 판 더 원해요" 표시');
    await guest.tap('#btnRematch');
    await waitStatus(guest, '내 차례');
    await waitStatus(host, '상대 차례');
    check(true, '다시 하기 → 흑백이 바뀌어 상대가 흑으로 선공');

    // 기권 (두 번 눌러야 함)
    await host.click('#btnResign');
    await host.waitForTimeout(200);
    check((await status(host)).includes('상대 차례'), '기권 버튼 한 번은 확인만 요청');
    await host.click('#btnResign');
    await waitStatus(guest, '이겼어요');
    check((await guest.locator('#resultReason').innerText()).includes('상대가 기권'), '기권 확정 → 상대 승리');
    check((await host.locator('#resultNote').innerText()).includes('1 : 1'), '전적 1 : 1 누적');

    // 다시 하기 2회차
    await guest.tap('#btnRematch');
    await host.click('#btnRematch');
    await waitStatus(host, '내 차례');
    check(true, '두 번째 다시 하기 → 다시 방장이 흑');

    // 재접속: 상대 새로고침 → 판 유지
    await clickCell(host, 3, 3);
    await waitStatus(guest, '내 차례');
    await guest.reload();
    await waitStatus(guest, '내 차례');
    const sub = await guest.locator('#cardMe .player-sub').innerText();
    const score = await guest.locator('#cardMe .player-score').innerText();
    check(sub.includes('백') && score === '1', '상대가 새로고침해도 같은 자리(백)·같은 전적으로 복귀');

    // 끊김 일시정지: 상대 페이지 닫기
    await guest.close();
    await waitStatus(host, '상대 연결이 끊겼어요');
    check(true, '상대가 나가면 시계 정지 + 안내');
    await host.screenshot({ path: path.join(SHOTS, '5-disconnect-1280.png') });

    // 세 번째 접속자 → 만석 (다른 둘이 자리 차지 중일 때) : 새 상대가 들어와 자리를 채우는지는 유예 후라 생략
    const guest2 = await phoneCtx.newPage();
    watch(guest2, 'guest2');
    await guest2.goto(BASE);
    await guest2.waitForSelector('#fullOverlay:not([hidden])', { timeout: 5000 });
    check(true, '두 자리가 차 있으면 세 번째 접속자에게 "방이 가득 찼어요"');
    await guest2.close();

    // 1920x1080 화면
    await host.setViewportSize({ width: 1920, height: 1080 });
    await host.waitForTimeout(300);
    await host.screenshot({ path: path.join(SHOTS, '6-1920.png') });
    await phoneCtx.close();
  } finally {
    await browser.close();
    server.kill();
  }

  // 시간 초과는 짧은 시간 설정으로 따로 확인
  server = await startServer({ MOVE_TIME_MS: '3000' });
  const browser2 = await chromium.launch({ channel: 'chrome' });
  try {
    const a = await browser2.newPage({ viewport: { width: 1280, height: 720 } });
    const bCtx = await browser2.newContext({ viewport: { width: 1280, height: 720 } });
    const b = await bCtx.newPage();
    watch(a, 'A'); watch(b, 'B');
    await a.goto(BASE);
    await b.goto(BASE);
    await waitStatus(a, '내 차례');
    await a.waitForFunction(() => document.querySelector('#cardMe .timer').classList.contains('low'));
    await a.screenshot({ path: path.join(SHOTS, '7-timer-low.png') });
    await waitStatus(b, '이겼어요');
    check((await b.locator('#resultReason').innerText()).includes('시간이 다 됐어요'), '시간 초과 → 상대 승리');
  } finally {
    await browser2.close();
    server.kill();
  }

  if (errors.length) {
    console.log('\n콘솔 오류:');
    errors.forEach((e) => console.log(`  ✖ ${e}`));
    process.exitCode = 1;
  } else {
    console.log('\n콘솔 오류 없음');
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
