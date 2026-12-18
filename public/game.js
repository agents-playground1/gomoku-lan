'use strict';

// 화면 쪽 진행: 서버 상태(SSE)를 받아 그리고, 입력을 /api/* 로 보낸다. 판정과 시간은 모두 서버가 한다.
(function () {
  const SIZE = 19;
  const BLACK = 1;
  const TOKEN_KEY = 'omok.token';
  const NAME_KEY = 'omok.name';
  const RECONNECT_MS = 1500;
  const FULL_RETRY_MS = 4000;
  const URGENT_SECONDS = 10;
  const RESIGN_CONFIRM_MS = 3000;
  const EMPTY_BOARD = '0'.repeat(SIZE * SIZE);

  const $ = (id) => document.getElementById(id);
  const els = {
    canvas: $('board'), status: $('status'), cardMe: $('cardMe'), cardOpp: $('cardOpp'),
    waitOverlay: $('waitOverlay'), lanList: $('lanList'), fullOverlay: $('fullOverlay'),
    result: $('resultPanel'), resultTitle: $('resultTitle'), resultReason: $('resultReason'), resultNote: $('resultNote'),
    btnRematch: $('btnRematch'), btnResign: $('btnResign'), btnMute: $('btnMute'), nameInput: $('nameInput'), hint: $('hint'),
    controls: document.querySelector('.controls'),
  };
  const renderer = window.OmokRender.createRenderer(els.canvas, SIZE);
  const audio = window.OmokAudio;

  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let source = null;
  let state = null;
  let stateAt = 0;
  let lastMoveAt = 0;
  let hover = null;
  let pending = null;
  let cursor = null;
  let inFlight = false;
  let lastTickSecond = null;
  let resignArmedUntil = 0;
  let boardSize = 0;

  // ---------- 상태 해석 ----------

  const me = () => (state && state.you >= 0 ? state.seats[state.you] : null);
  const opp = () => (state && state.you >= 0 ? state.seats[1 - state.you] : null);
  const game = () => (state ? state.game : null);
  const colorName = (color) => (color === BLACK ? '흑' : '백');
  const seatName = (seat, index) => (seat && seat.name) || (index === 0 ? '방장' : '참가자');

  function remainingMs() {
    const g = game();
    if (!g || g.remainingMs === null) return null;
    return g.paused ? g.remainingMs : Math.max(0, g.remainingMs - (performance.now() - stateAt));
  }

  function canPlay() {
    const g = game();
    const mine = me();
    return Boolean(g && mine && opp() && g.status === 'playing' && !g.paused && g.toMove === mine.color && !inFlight);
  }

  function isEmptyCell(cell) {
    const g = game();
    return Boolean(cell && g && g.board[cell.y * SIZE + cell.x] === '0');
  }

  // ---------- 네트워크 ----------

  async function api(path, body = {}) {
    try {
      const res = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...body }),
      });
      return await res.json();
    } catch (error) {
      console.error('[오목] 요청 실패', path, error);
      return { ok: false, error: 'network' };
    }
  }

  async function connect() {
    setStatus('서버에 연결하는 중…', 'warn');
    const result = await api('/api/join', { name: localStorage.getItem(NAME_KEY) || '' });
    if (!result.ok) {
      const full = result.error === 'full';
      els.fullOverlay.hidden = !full;
      setTimeout(connect, full ? FULL_RETRY_MS : RECONNECT_MS);
      return;
    }
    els.fullOverlay.hidden = true;
    token = result.token;
    sessionStorage.setItem(TOKEN_KEY, token);
    openStream();
  }

  function openStream() {
    if (source) source.close();
    source = new EventSource(`/events?token=${encodeURIComponent(token)}`);
    source.onmessage = (event) => {
      try {
        applyState(JSON.parse(event.data));
      } catch (error) {
        console.error('[오목] 상태 해석 실패', error);
      }
    };
    source.onerror = () => {
      source.close();
      source = null;
      setStatus('연결이 끊겼어요 · 다시 연결하는 중…', 'warn');
      setTimeout(connect, RECONNECT_MS);
    };
  }

  // ---------- 상태 반영 ----------

  function playTransitionSounds(prev, next) {
    const pg = prev && prev.game;
    const ng = next.game;
    const newRound = Boolean(prev) && prev.round !== next.round;
    const myColor = next.you >= 0 && next.seats[next.you] ? next.seats[next.you].color : 0;
    if (prev && !prev.seats[1 - prev.you] && next.seats[1 - next.you]) audio.play('join');
    if (!ng) return;
    if (ng.lastMove && (!pg || newRound || ng.moveCount !== pg.moveCount)) {
      lastMoveAt = performance.now();
      if (pg && !newRound && ng.moveCount > pg.moveCount) audio.play(ng.lastMove.color === myColor ? 'place' : 'placeOpp');
    }
    if (newRound) audio.play('start');
    if (ng.status === 'over' && pg && (pg.status !== 'over' || newRound)) {
      const winner = ng.result.winnerSeat;
      if (winner === next.you) audio.play('win');
      else if (winner !== null) audio.play('lose');
    }
  }

  function applyState(next) {
    const prev = state;
    playTransitionSounds(prev, next);
    if (!prev || prev.round !== next.round) { pending = null; lastTickSecond = null; }
    state = next;
    stateAt = performance.now();
    if (pending && !isEmptyCell(pending)) pending = null;
    updateUI();
  }

  function setStatus(text, tone) {
    els.status.textContent = text;
    els.status.className = tone || '';
  }

  function resultReason(g) {
    const { winnerSeat, reason } = g.result;
    const iWon = winnerSeat === state.you;
    const winnerColor = winnerSeat === null ? 0 : state.seats[winnerSeat] ? state.seats[winnerSeat].color : 0;
    switch (reason) {
      case 'five': return `${colorName(winnerColor)} 5목 완성`;
      case 'timeout': return iWon ? '상대의 시간이 다 됐어요' : '시간이 다 됐어요';
      case 'resign': return iWon ? '상대가 기권했어요' : '기권했어요';
      case 'abandon':
        if (winnerSeat === null) return '두 사람 모두 연결이 끊겼어요';
        return iWon ? '상대가 돌아오지 않았어요' : '연결이 오래 끊겼어요';
      case 'draw': return '판이 가득 찼어요';
      default: return '';
    }
  }

  function updateResult() {
    const g = game();
    const over = Boolean(g && g.status === 'over' && g.result);
    els.result.hidden = !over;
    if (!over) return;
    const winner = g.result.winnerSeat;
    els.result.className = `result ${winner === state.you ? 'win' : winner === null ? 'draw' : 'lose'}`;
    els.resultTitle.textContent = winner === state.you ? '승리!' : winner === null ? '무승부' : '패배';
    els.resultReason.textContent = resultReason(g);
    const mineAsked = g.rematch[state.you];
    const oppAsked = g.rematch[1 - state.you];
    const nextColor = me() && me().color === BLACK ? '백' : '흑';
    if (!opp()) {
      els.btnRematch.disabled = true;
      els.resultNote.textContent = '상대가 나갔어요. 새 상대를 기다리는 중…';
    } else {
      els.btnRematch.disabled = mineAsked;
      els.btnRematch.textContent = mineAsked ? '상대 응답 기다리는 중…' : `한 판 더 (다음엔 내가 ${nextColor})`;
      els.resultNote.textContent = oppAsked && !mineAsked ? '상대가 한 판 더 원해요!' : `전적 ${state.score[state.you]} : ${state.score[1 - state.you]}`;
    }
  }

  function updateCard(card, seat, index) {
    const name = card.querySelector('.player-name');
    const sub = card.querySelector('.player-sub');
    const icon = card.querySelector('.stone-icon');
    const g = game();
    if (!seat) {
      name.textContent = '빈 자리';
      sub.textContent = '접속 대기';
      icon.className = 'stone-icon';
      card.classList.remove('active');
      card.classList.add('away');
      card.querySelector('.player-score').textContent = '0';
      return;
    }
    const isMe = index === state.you;
    name.textContent = `${seatName(seat, index)}${isMe ? ' (나)' : ''}`;
    const parts = [];
    if (seat.color) parts.push(seat.color === BLACK ? '흑 · 선공' : '백');
    if (!seat.connected) parts.push('연결 끊김');
    sub.textContent = parts.join(' · ') || '대기';
    icon.className = `stone-icon ${seat.color === BLACK ? 'black' : seat.color ? 'white' : ''}`;
    card.classList.toggle('active', Boolean(g && g.status === 'playing' && g.toMove === seat.color));
    card.classList.toggle('away', !seat.connected);
    card.querySelector('.player-score').textContent = String(state.score[index]);
  }

  function updateWaitOverlay() {
    const waiting = Boolean(state && state.you >= 0 && !opp());
    els.waitOverlay.hidden = !waiting;
    if (!waiting) return;
    const key = state.lan.join('|');
    if (els.lanList.dataset.key === key) return;
    els.lanList.dataset.key = key;
    els.lanList.replaceChildren();
    if (!state.lan.length) {
      const p = document.createElement('p');
      p.textContent = '네트워크 주소를 찾지 못했어요. 와이파이 연결을 확인하세요.';
      els.lanList.append(p);
      return;
    }
    for (const url of state.lan) {
      const row = document.createElement('div');
      row.className = 'lan-row';
      const text = document.createElement('span');
      text.className = 'lan-url';
      text.textContent = url.replace('http://', '');
      const copy = document.createElement('button');
      copy.textContent = '복사';
      copy.style.flex = '0 0 auto';
      copy.addEventListener('click', () => {
        const done = () => { copy.textContent = '복사됨'; setTimeout(() => { copy.textContent = '복사'; }, 1500); };
        if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => window.getSelection().selectAllChildren(text));
        else window.getSelection().selectAllChildren(text);
      });
      row.append(text, copy);
      els.lanList.append(row);
    }
  }

  function updateUI() {
    updateCard(els.cardMe, me(), state.you);
    updateCard(els.cardOpp, opp(), 1 - state.you);
    updateWaitOverlay();
    updateResult();
    const g = game();
    els.btnResign.disabled = !(g && g.status === 'playing' && opp());
    updateStatus();
    layout();
  }

  function updateStatus() {
    const g = game();
    const mine = me();
    const other = opp();
    if (!state || state.you < 0) return;
    if (!other) { setStatus('상대를 기다리는 중'); return; }
    if (!g) { setStatus('대국 준비 중…'); return; }
    if (g.status === 'over') {
      const w = g.result.winnerSeat;
      setStatus(w === state.you ? '이겼어요! 한 판 더 할까요?' : w === null ? '무승부' : '졌어요. 다시 도전!', w === state.you ? 'mine' : '');
      return;
    }
    if (g.paused) {
      const away = !other.connected ? other : mine;
      const secs = Math.ceil(Math.max(0, (away.graceRemainingMs || 0) - (performance.now() - stateAt)) / 1000);
      setStatus(away === other ? `상대 연결이 끊겼어요 · ${secs}초 안에 안 돌아오면 승리` : '재연결 중…', 'warn');
      return;
    }
    if (g.toMove === mine.color) setStatus(`내 차례 · ${colorName(mine.color)}돌을 두세요`, 'mine');
    else setStatus(`상대 차례 · ${colorName(other.color)}이 생각 중…`);
  }

  // ---------- 매 프레임 ----------

  function updateTimer(card, seat) {
    const timer = card.querySelector('.timer');
    const fill = card.querySelector('.timer-fill');
    const num = card.querySelector('.timer-num');
    const g = game();
    const active = Boolean(seat && g && g.status === 'playing' && g.toMove === seat.color);
    if (!active) {
      fill.style.transform = 'scaleX(0)';
      timer.classList.remove('low');
      num.textContent = g && g.status === 'playing' ? '대기' : '';
      return;
    }
    const ms = remainingMs();
    const secs = Math.ceil(ms / 1000);
    fill.style.transform = `scaleX(${(ms / state.moveTimeMs).toFixed(4)})`;
    timer.classList.toggle('low', secs <= URGENT_SECONDS);
    num.textContent = g.paused ? `일시정지 · ${secs}초` : `${secs}초`;
  }

  function tickSound() {
    const g = game();
    if (!g || g.status !== 'playing' || g.paused) { lastTickSecond = null; return; }
    const secs = Math.ceil(remainingMs() / 1000);
    if (secs <= URGENT_SECONDS && secs > 0 && secs !== lastTickSecond) {
      audio.play(me() && g.toMove === me().color ? 'tickUrgent' : 'tick');
    }
    lastTickSecond = secs;
  }

  function ghostView() {
    if (!canPlay()) return null;
    const color = me().color;
    if (pending && isEmptyCell(pending)) return { ...pending, color, pending: true };
    const target = hover || cursor;
    if (target && isEmptyCell(target)) return { ...target, color, pending: false };
    return null;
  }

  function frame() {
    const now = performance.now();
    if (state && state.you >= 0) {
      updateTimer(els.cardMe, me());
      updateTimer(els.cardOpp, opp());
      tickSound();
      const g = game();
      if (g && g.paused) updateStatus();
    }
    const g = game();
    renderer.draw({
      board: g ? g.board : EMPTY_BOARD,
      lastMove: g ? g.lastMove : null,
      lastMoveAt,
      winLine: g && g.status === 'over' && g.result ? g.result.line : null,
      ghost: ghostView(),
      cursor: cursor && canPlay() ? cursor : null,
      now,
    });
    requestAnimationFrame(frame);
  }

  // ---------- 입력 ----------

  async function place(cell) {
    if (!canPlay() || !isEmptyCell(cell)) return;
    inFlight = true;
    pending = null;
    const result = await api('/api/move', { x: cell.x, y: cell.y });
    inFlight = false;
    if (!result.ok) audio.play('error');
  }

  function cellFromEvent(event) {
    const rect = els.canvas.getBoundingClientRect();
    return renderer.cellFromPoint(event.clientX - rect.left, event.clientY - rect.top);
  }

  els.canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    hover = cellFromEvent(event);
    cursor = null;
    els.canvas.style.cursor = canPlay() && isEmptyCell(hover) ? 'pointer' : 'default';
  });
  els.canvas.addEventListener('pointerleave', () => { hover = null; });
  els.canvas.addEventListener('pointerdown', (event) => {
    audio.unlock();
    const cell = cellFromEvent(event);
    if (!canPlay() || !isEmptyCell(cell)) return;
    if (event.pointerType === 'mouse') { place(cell); return; }
    // 터치는 실수로 두지 않도록 같은 자리를 두 번 탭해야 둔다.
    if (pending && pending.x === cell.x && pending.y === cell.y) place(cell);
    else pending = cell;
  });

  const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
  window.addEventListener('keydown', (event) => {
    if (event.target === els.nameInput) return;
    audio.unlock();
    if (event.key === 'm' || event.key === 'M' || event.key === 'ㅡ') { toggleMute(); return; }
    if (ARROWS[event.key]) {
      event.preventDefault();
      hover = null;
      const g = game();
      const base = cursor || (g && g.lastMove) || { x: 9, y: 9 };
      const [dx, dy] = ARROWS[event.key];
      cursor = { x: Math.min(SIZE - 1, Math.max(0, base.x + (cursor ? dx : 0))), y: Math.min(SIZE - 1, Math.max(0, base.y + (cursor ? dy : 0))) };
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && cursor) {
      event.preventDefault();
      place(cursor);
    }
  });

  function toggleMute() {
    audio.setMuted(!audio.isMuted());
    renderMute();
  }
  function renderMute() {
    const muted = audio.isMuted();
    els.btnMute.textContent = muted ? '소리 끔' : '소리 켬';
    els.btnMute.setAttribute('aria-pressed', String(muted));
  }
  els.btnMute.addEventListener('click', () => { audio.unlock(); toggleMute(); });

  els.btnResign.addEventListener('click', () => {
    audio.unlock();
    if (performance.now() < resignArmedUntil) {
      resignArmedUntil = 0;
      els.btnResign.textContent = '기권';
      els.btnResign.classList.remove('danger');
      api('/api/resign');
      return;
    }
    resignArmedUntil = performance.now() + RESIGN_CONFIRM_MS;
    els.btnResign.textContent = '정말 기권? 한 번 더';
    els.btnResign.classList.add('danger');
    setTimeout(() => {
      if (performance.now() >= resignArmedUntil) {
        els.btnResign.textContent = '기권';
        els.btnResign.classList.remove('danger');
      }
    }, RESIGN_CONFIRM_MS + 50);
  });

  els.btnRematch.addEventListener('click', () => { audio.unlock(); api('/api/rematch'); });

  els.nameInput.value = localStorage.getItem(NAME_KEY) || '';
  function saveName() {
    const name = els.nameInput.value.trim();
    localStorage.setItem(NAME_KEY, name);
    if (token) api('/api/name', { name });
  }
  els.nameInput.addEventListener('change', saveName);
  els.nameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') els.nameInput.blur(); });

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  els.hint.textContent = coarse
    ? '빈 자리를 한 번 탭하면 미리보기, 같은 자리를 한 번 더 탭하면 둡니다.'
    : '클릭으로 착수 · 방향키로 고르고 Enter · M 소리 켜기/끄기';

  // ---------- 화면 크기 ----------

  function layout() {
    const narrow = window.matchMedia('(max-aspect-ratio: 5/4), (max-width: 760px)').matches;
    let size;
    if (narrow) {
      const used = els.cardMe.offsetHeight + els.status.offsetHeight + els.controls.offsetHeight + 8 * 3 + 16;
      size = Math.min(window.innerWidth - 16, window.innerHeight - used);
    } else {
      size = Math.min(window.innerHeight - 28, window.innerWidth - 2 * 210 - 56);
    }
    size = Math.max(240, Math.floor(size));
    if (size === boardSize) return;
    boardSize = size;
    renderer.resize(size);
  }

  window.addEventListener('resize', layout);
  window.addEventListener('blur', () => { hover = null; });

  renderMute();
  layout();
  requestAnimationFrame(frame);
  connect();
}());
