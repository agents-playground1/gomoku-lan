'use strict';

const crypto = require('crypto');
const { SIZE, BLACK, WHITE, createBoard, inBounds, cellAt, placeStone, findWinLine, isFull, opposite } = require('./logic');

const SEAT_COUNT = 2;
const MAX_NAME_LENGTH = 12;

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  // 제어 문자와 꺾쇠를 지우고 길이를 제한한다 (화면에는 textContent로만 넣지만 한 번 더 막는다).
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, MAX_NAME_LENGTH);
}

function fail(error) {
  return { ok: false, error };
}

/**
 * 2인 오목 방 하나의 상태. 시간은 주입한 now()로만 읽어 테스트에서 시계를 조작할 수 있다.
 * 상태가 바뀌면 onChange()를 호출한다.
 */
class Room {
  constructor({ moveTimeMs = 30000, reconnectGraceMs = 60000, now = Date.now, onChange = () => {} } = {}) {
    this.moveTimeMs = moveTimeMs;
    this.reconnectGraceMs = reconnectGraceMs;
    this.now = now;
    this.onChange = onChange;
    this.seats = [null, null];
    this.score = [0, 0];
    this.round = 0;
    this.game = null;
  }

  seatOf(token) {
    if (typeof token !== 'string' || token === '') return -1;
    return this.seats.findIndex((seat) => seat !== null && seat.token === token);
  }

  // ---------- 좌석 ----------

  join(token, name) {
    const existing = this.seatOf(token);
    if (existing !== -1) {
      const cleanName = sanitizeName(name);
      if (cleanName) this.updateSeat(existing, { name: cleanName });
      return { ok: true, token, seat: existing };
    }
    const free = this.seats.findIndex((seat) => seat === null);
    if (free === -1) return fail('full');

    const newToken = crypto.randomBytes(16).toString('hex');
    this.seats = this.seats.map((seat, i) => (i === free
      ? { token: newToken, name: sanitizeName(name), streams: 0, disconnectedAt: this.now() }
      : seat));
    // 새 상대가 들어오면 이전 상대와의 전적은 의미가 없으므로 초기화한다.
    this.score = [0, 0];
    this.round = 0;
    this.game = null;
    if (this.seats.every((seat) => seat !== null)) this.startGame();
    this.onChange();
    return { ok: true, token: newToken, seat: free };
  }

  updateSeat(index, patch) {
    this.seats = this.seats.map((seat, i) => (i === index ? { ...seat, ...patch } : seat));
  }

  connect(token) {
    const seat = this.seatOf(token);
    if (seat === -1) return false;
    const wasConnected = this.seats[seat].streams > 0;
    this.updateSeat(seat, { streams: this.seats[seat].streams + 1, disconnectedAt: null });
    if (!wasConnected) this.refreshPause();
    this.onChange();
    return true;
  }

  disconnect(token) {
    const seat = this.seatOf(token);
    if (seat === -1) return;
    const streams = Math.max(0, this.seats[seat].streams - 1);
    this.updateSeat(seat, { streams, disconnectedAt: streams === 0 ? this.now() : null });
    if (streams === 0) this.refreshPause();
    this.onChange();
  }

  setName(token, name) {
    const seat = this.seatOf(token);
    if (seat === -1) return fail('not-joined');
    this.updateSeat(seat, { name: sanitizeName(name) });
    this.onChange();
    return { ok: true };
  }

  allConnected() {
    return this.seats.every((seat) => seat !== null && seat.streams > 0);
  }

  // ---------- 대국 ----------

  colorOfSeat(seat) {
    if (!this.game) return 0;
    return seat === this.game.blackSeat ? BLACK : WHITE;
  }

  seatOfColor(color) {
    return color === BLACK ? this.game.blackSeat : 1 - this.game.blackSeat;
  }

  startGame() {
    // 판마다 흑을 바꿔 선공의 유리함을 나눈다. 첫 판은 0번 좌석(방장)이 흑.
    const blackSeat = this.round % 2;
    this.round += 1;
    this.game = {
      board: createBoard(),
      toMove: BLACK,
      blackSeat,
      moves: [],
      status: 'playing',
      result: null,
      deadline: null,
      pausedRemaining: this.moveTimeMs,
      rematch: [false, false],
    };
    this.refreshPause();
  }

  // 두 사람이 모두 연결되어 있을 때만 시계가 간다.
  refreshPause() {
    const game = this.game;
    if (!game || game.status !== 'playing') return;
    const connected = this.allConnected();
    if (connected && game.deadline === null) {
      this.game = { ...game, deadline: this.now() + game.pausedRemaining, pausedRemaining: null };
    } else if (!connected && game.deadline !== null) {
      this.game = { ...game, pausedRemaining: Math.max(0, game.deadline - this.now()), deadline: null };
    }
  }

  finish(winnerSeat, reason, line = null) {
    this.game = { ...this.game, status: 'over', result: { winnerSeat, reason, line }, deadline: null, pausedRemaining: null };
    if (winnerSeat !== null) {
      this.score = this.score.map((value, i) => (i === winnerSeat ? value + 1 : value));
    }
  }

  move(token, x, y) {
    const seat = this.seatOf(token);
    const game = this.game;
    if (seat === -1) return fail('not-joined');
    if (!game || game.status !== 'playing') return fail('not-playing');
    if (game.deadline === null) return fail('paused');
    if (this.colorOfSeat(seat) !== game.toMove) return fail('not-your-turn');
    if (this.now() >= game.deadline) {
      // tick() 주기 사이에 마감이 지난 수는 받지 않고 바로 시간패 처리한다.
      this.tick();
      return fail('timeout');
    }
    if (!inBounds(x, y)) return fail('out-of-bounds');
    if (cellAt(game.board, x, y) !== 0) return fail('occupied');

    const board = placeStone(game.board, x, y, game.toMove);
    const moves = [...game.moves, { x, y, color: game.toMove }];
    this.game = { ...game, board, moves };

    const line = findWinLine(board, x, y);
    if (line) {
      this.finish(seat, 'five', line);
    } else if (isFull(board)) {
      this.finish(null, 'draw');
    } else {
      this.game = { ...this.game, toMove: opposite(game.toMove), deadline: this.now() + this.moveTimeMs };
    }
    this.onChange();
    return { ok: true };
  }

  resign(token) {
    const seat = this.seatOf(token);
    if (seat === -1) return fail('not-joined');
    if (!this.game || this.game.status !== 'playing') return fail('not-playing');
    this.finish(1 - seat, 'resign');
    this.onChange();
    return { ok: true };
  }

  rematch(token) {
    const seat = this.seatOf(token);
    if (seat === -1) return fail('not-joined');
    if (!this.game || this.game.status !== 'over') return fail('not-over');
    if (this.seats.some((s) => s === null)) return fail('no-opponent');
    const rematch = this.game.rematch.map((value, i) => (i === seat ? true : value));
    this.game = { ...this.game, rematch };
    if (rematch.every(Boolean)) this.startGame();
    this.onChange();
    return { ok: true };
  }

  // 서버가 주기적으로 호출: 시간 초과와 재접속 유예 만료를 처리한다.
  tick() {
    let changed = false;
    const now = this.now();
    const game = this.game;
    if (game && game.status === 'playing' && game.deadline !== null && now >= game.deadline) {
      this.finish(1 - this.seatOfColor(game.toMove), 'timeout');
      changed = true;
    }
    this.seats.forEach((seat, i) => {
      if (!seat || seat.streams > 0 || seat.disconnectedAt === null) return;
      if (now - seat.disconnectedAt < this.reconnectGraceMs) return;
      if (this.game && this.game.status === 'playing') {
        // 상대도 끊겨 있으면 누구에게도 승리를 주지 않는다.
        const other = this.seats[1 - i];
        const otherPresent = other !== null && other.streams > 0;
        this.finish(otherPresent ? 1 - i : null, 'abandon');
      }
      this.seats = this.seats.map((s, j) => (j === i ? null : s));
      changed = true;
    });
    if (changed) this.onChange();
  }

  // ---------- 화면에 보낼 상태 ----------

  snapshot(viewerSeat, extra = {}) {
    const now = this.now();
    const game = this.game;
    return {
      you: viewerSeat,
      size: SIZE,
      moveTimeMs: this.moveTimeMs,
      reconnectGraceMs: this.reconnectGraceMs,
      score: this.score,
      round: this.round,
      seats: this.seats.map((seat, i) => (seat === null ? null : {
        name: seat.name,
        connected: seat.streams > 0,
        graceRemainingMs: seat.streams > 0 ? null : Math.max(0, this.reconnectGraceMs - (now - seat.disconnectedAt)),
        color: this.colorOfSeat(i),
      })),
      game: game === null ? null : {
        board: game.board.join(''),
        toMove: game.toMove,
        moveCount: game.moves.length,
        lastMove: game.moves.length ? game.moves[game.moves.length - 1] : null,
        status: game.status,
        result: game.result,
        paused: game.status === 'playing' && game.deadline === null,
        remainingMs: game.status !== 'playing' ? null
          : (game.deadline === null ? game.pausedRemaining : Math.max(0, game.deadline - now)),
        rematch: game.rematch,
      },
      ...extra,
    };
  }
}

module.exports = { Room, sanitizeName, MAX_NAME_LENGTH };
