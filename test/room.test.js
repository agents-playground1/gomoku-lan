'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBoard, placeStone, findWinLine, BLACK, WHITE, SIZE } = require('../src/logic');
const { Room, sanitizeName } = require('../src/room');

function boardWith(stones) {
  return stones.reduce((b, [x, y, c]) => placeStone(b, x, y, c), createBoard());
}

function makeRoom() {
  let clock = 1000;
  const room = new Room({ moveTimeMs: 30000, reconnectGraceMs: 60000, now: () => clock });
  const advance = (ms) => { clock += ms; room.tick(); };
  const a = room.join('', '가').token;
  const b = room.join('', '나').token;
  room.connect(a);
  room.connect(b);
  return { room, a, b, advance };
}

test('logic: 가로 5목을 찾는다', () => {
  const board = boardWith([0, 1, 2, 3, 4].map((x) => [x, 7, BLACK]));
  assert.equal(findWinLine(board, 2, 7).length, 5);
});

test('logic: 4목은 승리가 아니다', () => {
  const board = boardWith([0, 1, 2, 3].map((x) => [x, 7, BLACK]));
  assert.equal(findWinLine(board, 3, 7), null);
});

test('logic: 자유 오목이라 6목도 승리', () => {
  const board = boardWith([5, 6, 7, 8, 9, 10].map((x) => [x, 0, WHITE]));
  assert.equal(findWinLine(board, 10, 0).length, 6);
});

test('logic: 역대각선 5목과 판 끝 경계', () => {
  const board = boardWith([0, 1, 2, 3, 4].map((i) => [SIZE - 1 - i, i, BLACK]));
  assert.ok(findWinLine(board, SIZE - 1, 0));
});

test('logic: placeStone은 원본을 바꾸지 않고 겹침을 거부한다', () => {
  const empty = createBoard();
  const next = placeStone(empty, 3, 3, BLACK);
  assert.equal(empty[3 * SIZE + 3], 0);
  assert.throws(() => placeStone(next, 3, 3, WHITE));
  assert.throws(() => placeStone(next, SIZE, 0, WHITE));
});

test('room: 두 명이 들어오면 시작, 세 번째는 만석', () => {
  const { room } = makeRoom();
  assert.equal(room.game.status, 'playing');
  assert.deepEqual(room.join('', '다'), { ok: false, error: 'full' });
});

test('room: 차례가 아니면 둘 수 없고, 5목이면 승리 + 점수', () => {
  const { room, a, b } = makeRoom();
  assert.equal(room.move(b, 0, 0).error, 'not-your-turn');
  for (let i = 0; i < 4; i += 1) {
    assert.ok(room.move(a, i, 0).ok);
    assert.ok(room.move(b, i, 5).ok);
  }
  assert.equal(room.move(b, 9, 9).error, 'not-your-turn');
  assert.ok(room.move(a, 4, 0).ok);
  assert.equal(room.game.status, 'over');
  assert.equal(room.game.result.winnerSeat, 0);
  assert.equal(room.game.result.reason, 'five');
  assert.deepEqual(room.score, [1, 0]);
  assert.equal(room.move(b, 10, 10).error, 'not-playing');
});

test('room: 같은 자리와 판 밖 좌표는 거부', () => {
  const { room, a, b } = makeRoom();
  room.move(a, 9, 9);
  assert.equal(room.move(b, 9, 9).error, 'occupied');
  assert.equal(room.move(b, 19, 0).error, 'out-of-bounds');
  assert.equal(room.move(b, '1', 0).error, 'out-of-bounds');
});

test('room: 30초가 지나면 차례인 쪽이 시간패', () => {
  const { room, a, advance } = makeRoom();
  room.move(a, 9, 9);
  advance(29999);
  assert.equal(room.game.status, 'playing');
  advance(2);
  assert.equal(room.game.status, 'over');
  assert.equal(room.game.result.reason, 'timeout');
  assert.equal(room.game.result.winnerSeat, 0);
});

test('room: 연결이 끊기면 시계가 멈추고, 돌아오면 남은 시간부터 이어진다', () => {
  const { room, b, advance } = makeRoom();
  advance(10000);
  room.disconnect(b);
  assert.ok(room.snapshot(0).game.paused);
  advance(50000);
  assert.equal(room.game.status, 'playing');
  room.connect(b);
  assert.equal(room.snapshot(0).game.remainingMs, 20000);
});

test('room: 60초 안에 안 돌아오면 끊긴 쪽 패배, 자리 비움', () => {
  const { room, b, advance } = makeRoom();
  room.disconnect(b);
  advance(60000);
  assert.equal(room.game.result.reason, 'abandon');
  assert.equal(room.game.result.winnerSeat, 0);
  assert.equal(room.seats[1], null);
  assert.ok(room.join('', '새 사람').ok);
  assert.deepEqual(room.score, [0, 0]);
});

test('room: 기권과 다시 하기 - 둘 다 눌러야 흑백을 바꿔 시작', () => {
  const { room, a, b } = makeRoom();
  assert.equal(room.game.blackSeat, 0);
  room.resign(a);
  assert.equal(room.game.result.winnerSeat, 1);
  room.rematch(a);
  assert.equal(room.game.status, 'over');
  room.rematch(b);
  assert.equal(room.game.status, 'playing');
  assert.equal(room.game.blackSeat, 1);
  assert.equal(room.move(a, 0, 0).error, 'not-your-turn');
  assert.ok(room.move(b, 0, 0).ok);
});

test('room: 마감이 지난 수는 tick 전이라도 거부하고 시간패', () => {
  const { room, a } = makeRoom();
  let clock = 0;
  room.now = () => 1000 + clock;
  clock = 30000;
  assert.equal(room.move(a, 9, 9).error, 'timeout');
  assert.equal(room.game.result.reason, 'timeout');
  assert.equal(room.game.result.winnerSeat, 1);
});

test('room: 두 사람 모두 끊긴 채 유예가 끝나면 승자 없음', () => {
  const { room, a, b, advance } = makeRoom();
  room.disconnect(a);
  advance(30000);
  room.disconnect(b);
  advance(30000);
  assert.equal(room.game.result.reason, 'abandon');
  assert.equal(room.game.result.winnerSeat, null);
  assert.deepEqual(room.score, [0, 0]);
});

test('room: 같은 토큰으로 재입장하면 같은 자리', () => {
  const { room, b } = makeRoom();
  assert.deepEqual(room.join(b, ''), { ok: true, token: b, seat: 1 });
});

test('sanitizeName: 제어문자·꺾쇠 제거와 길이 제한', () => {
  assert.equal(sanitizeName('  <b>철수</b>\n '), 'b철수/b');
  assert.equal(sanitizeName('가'.repeat(30)).length, 12);
  assert.equal(sanitizeName(42), '');
});
