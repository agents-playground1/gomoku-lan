'use strict';

// 자유 오목 판 규칙: 금수 없음, 같은 색 5알 이상 일렬이면 승리.
const SIZE = 19;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;
const WIN_LENGTH = 5;
const DIRECTIONS = [[1, 0], [0, 1], [1, 1], [1, -1]];

function createBoard() {
  return new Array(SIZE * SIZE).fill(EMPTY);
}

function inBounds(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIZE && y < SIZE;
}

function cellAt(board, x, y) {
  return board[y * SIZE + x];
}

function placeStone(board, x, y, color) {
  if (!inBounds(x, y)) throw new RangeError('판 밖의 좌표입니다.');
  if (cellAt(board, x, y) !== EMPTY) throw new Error('이미 돌이 있는 자리입니다.');
  const next = board.slice();
  next[y * SIZE + x] = color;
  return next;
}

function collectRun(board, x, y, dx, dy, color) {
  const run = [];
  let cx = x + dx;
  let cy = y + dy;
  while (inBounds(cx, cy) && cellAt(board, cx, cy) === color) {
    run.push([cx, cy]);
    cx += dx;
    cy += dy;
  }
  return run;
}

// (x, y)에 놓인 돌을 지나는 5목 이상 줄을 찾아 좌표 배열로 돌려준다. 없으면 null.
function findWinLine(board, x, y) {
  if (!inBounds(x, y)) return null;
  const color = cellAt(board, x, y);
  if (color === EMPTY) return null;
  for (const [dx, dy] of DIRECTIONS) {
    const before = collectRun(board, x, y, -dx, -dy, color).reverse();
    const after = collectRun(board, x, y, dx, dy, color);
    const line = [...before, [x, y], ...after];
    if (line.length >= WIN_LENGTH) return line;
  }
  return null;
}

function isFull(board) {
  return board.every((cell) => cell !== EMPTY);
}

function opposite(color) {
  return color === BLACK ? WHITE : BLACK;
}

module.exports = { SIZE, EMPTY, BLACK, WHITE, WIN_LENGTH, createBoard, inBounds, cellAt, placeStone, findWinLine, isFull, opposite };
