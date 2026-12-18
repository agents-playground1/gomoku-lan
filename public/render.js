'use strict';

// 오목판 그리기 전담: 나무판·격자는 크기가 바뀔 때만 미리 그려 두고, 매 프레임에는 돌과 표시만 얹는다.
(function () {
  const MARGIN_CELLS = 0.95;
  const STONE_RATIO = 0.47;
  const DROP_MS = 170;

  function mulberry32(seed) {
    let a = seed;
    return function rand() {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function starPoints(size) {
    if (size !== 19) return [[Math.floor(size / 2), Math.floor(size / 2)]];
    const pts = [3, 9, 15];
    return pts.flatMap((x) => pts.map((y) => [x, y]));
  }

  function paintWood(ctx, px) {
    const base = ctx.createLinearGradient(0, 0, px, px);
    base.addColorStop(0, '#e0ae66');
    base.addColorStop(0.5, '#d29c52');
    base.addColorStop(1, '#c38a43');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, px, px);

    // 결: 가로로 흐르는 얇은 물결선을 무작위 굵기·농도로 겹친다.
    const rand = mulberry32(7);
    for (let i = 0; i < 140; i += 1) {
      const y0 = rand() * px;
      const amp = 2 + rand() * px * 0.012;
      const freq = 0.004 + rand() * 0.01;
      const phase = rand() * Math.PI * 2;
      ctx.strokeStyle = rand() < 0.5 ? `rgba(120, 70, 25, ${0.04 + rand() * 0.08})` : `rgba(255, 220, 160, ${0.03 + rand() * 0.06})`;
      ctx.lineWidth = 0.6 + rand() * 2.2;
      ctx.beginPath();
      for (let x = 0; x <= px; x += 8) {
        const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1 + phase) * amp * 0.25;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // 가장자리를 살짝 어둡게.
    const vignette = ctx.createRadialGradient(px / 2, px / 2, px * 0.3, px / 2, px / 2, px * 0.75);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(60,30,5,0.28)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, px, px);
  }

  function paintGrid(ctx, size, geo, dpr) {
    ctx.strokeStyle = 'rgba(48, 28, 10, 0.82)';
    ctx.lineWidth = Math.max(1, dpr);
    ctx.beginPath();
    for (let i = 0; i < size; i += 1) {
      const p = Math.round(geo.pos(i)) + 0.5;
      ctx.moveTo(geo.pos(0), p); ctx.lineTo(geo.pos(size - 1), p);
      ctx.moveTo(p, geo.pos(0)); ctx.lineTo(p, geo.pos(size - 1));
    }
    ctx.stroke();
    ctx.lineWidth = Math.max(2, dpr * 2);
    ctx.strokeRect(geo.pos(0), geo.pos(0), geo.cell * (size - 1), geo.cell * (size - 1));
    ctx.fillStyle = 'rgba(40, 22, 6, 0.9)';
    for (const [x, y] of starPoints(size)) {
      ctx.beginPath();
      ctx.arc(geo.pos(x), geo.pos(y), Math.max(2.5, geo.cell * 0.11), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function makeStoneSprite(color, radius) {
    const pad = Math.ceil(radius * 0.2);
    const dim = Math.ceil(radius * 2 + pad * 2);
    const canvas = document.createElement('canvas');
    canvas.width = dim; canvas.height = dim;
    const ctx = canvas.getContext('2d');
    const c = dim / 2;
    const g = ctx.createRadialGradient(c - radius * 0.38, c - radius * 0.42, radius * 0.05, c, c, radius);
    if (color === 1) {
      g.addColorStop(0, '#7a7a7a'); g.addColorStop(0.25, '#2c2c2c'); g.addColorStop(0.8, '#0c0c0c'); g.addColorStop(1, '#000');
    } else {
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, '#f1eee8'); g.addColorStop(0.85, '#d3ccc0'); g.addColorStop(1, '#a9a092');
    }
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(c, c, radius, 0, Math.PI * 2); ctx.fill();
    // 아래쪽 반사광으로 둥근 두께감을 준다.
    const rim = ctx.createRadialGradient(c + radius * 0.2, c + radius * 0.45, 0, c + radius * 0.2, c + radius * 0.45, radius * 0.7);
    rim.addColorStop(0, color === 1 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.35)');
    rim.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rim;
    ctx.beginPath(); ctx.arc(c, c, radius, 0, Math.PI * 2); ctx.fill();
    return canvas;
  }

  function createRenderer(canvas, size) {
    const ctx = canvas.getContext('2d');
    let geo = null;
    let background = null;
    let sprites = null;
    let dpr = 1;

    function resize(cssSize) {
      dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const px = Math.round(cssSize * dpr);
      canvas.style.width = `${cssSize}px`;
      canvas.style.height = `${cssSize}px`;
      canvas.width = px; canvas.height = px;
      const cell = px / (size - 1 + MARGIN_CELLS * 2);
      const margin = cell * MARGIN_CELLS;
      geo = { px, cell, margin, pos: (i) => margin + i * cell };

      background = document.createElement('canvas');
      background.width = px; background.height = px;
      const bctx = background.getContext('2d');
      paintWood(bctx, px);
      paintGrid(bctx, size, geo, dpr);

      const radius = cell * STONE_RATIO;
      sprites = { 1: makeStoneSprite(1, radius), 2: makeStoneSprite(2, radius), radius };
    }

    // CSS 좌표 → 판 칸. 칸에서 너무 멀면 null.
    function cellFromPoint(cssX, cssY) {
      if (!geo) return null;
      const x = Math.round((cssX * dpr - geo.margin) / geo.cell);
      const y = Math.round((cssY * dpr - geo.margin) / geo.cell);
      if (x < 0 || y < 0 || x >= size || y >= size) return null;
      return { x, y };
    }

    function drawStone(color, x, y, scale, alpha, lift) {
      const sprite = sprites[color];
      const r = sprites.radius * scale;
      const cx = geo.pos(x);
      const cy = geo.pos(y);
      ctx.globalAlpha = alpha * 0.38;
      ctx.fillStyle = '#1a0d02';
      ctx.beginPath();
      ctx.ellipse(cx + r * (0.12 + lift), cy + r * (0.18 + lift * 1.4), r * 1.0, r * 0.95, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      const dim = sprite.width * scale;
      ctx.drawImage(sprite, cx - dim / 2, cy - dim / 2, dim, dim);
      ctx.globalAlpha = 1;
    }

    function drawWinLine(line, now) {
      const pulse = 0.55 + 0.45 * Math.sin(now / 180);
      const first = line[0];
      const last = line[line.length - 1];
      ctx.save();
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(255, 180, 60, 0.9)';
      ctx.shadowBlur = geo.cell * 0.6;
      ctx.strokeStyle = `rgba(255, 196, 92, ${0.55 + pulse * 0.35})`;
      ctx.lineWidth = geo.cell * 0.16;
      ctx.beginPath();
      ctx.moveTo(geo.pos(first[0]), geo.pos(first[1]));
      ctx.lineTo(geo.pos(last[0]), geo.pos(last[1]));
      ctx.stroke();
      ctx.lineWidth = Math.max(2, geo.cell * 0.06);
      for (const [x, y] of line) {
        ctx.beginPath();
        ctx.arc(geo.pos(x), geo.pos(y), sprites.radius * (1.06 + pulse * 0.06), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawCursor(x, y) {
      const cx = geo.pos(x);
      const cy = geo.pos(y);
      const h = geo.cell * 0.5;
      const l = geo.cell * 0.18;
      ctx.strokeStyle = '#fff3d6';
      ctx.lineWidth = Math.max(2, dpr * 1.5);
      ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.moveTo(cx + sx * h, cy + sy * (h - l)); ctx.lineTo(cx + sx * h, cy + sy * h); ctx.lineTo(cx + sx * (h - l), cy + sy * h);
      }
      ctx.stroke();
    }

    /**
     * @param {{board:string, lastMove:?{x:number,y:number}, lastMoveAt:number, winLine:?number[][],
     *          ghost:?{x:number,y:number,color:number,pending:boolean}, cursor:?{x:number,y:number}, now:number}} view
     */
    function draw(view) {
      if (!geo) return;
      ctx.drawImage(background, 0, 0);
      const { board, lastMove, lastMoveAt, now } = view;
      for (let i = 0; i < board.length; i += 1) {
        const color = board.charCodeAt(i) - 48;
        if (color !== 1 && color !== 2) continue;
        const x = i % size;
        const y = Math.floor(i / size);
        const isLast = lastMove && lastMove.x === x && lastMove.y === y;
        let scale = 1;
        let lift = 0;
        if (isLast) {
          const t = Math.min(1, (now - lastMoveAt) / DROP_MS);
          const ease = 1 - Math.pow(1 - t, 3);
          scale = 1 + 0.2 * (1 - ease);
          lift = 0.35 * (1 - ease);
        }
        drawStone(color, x, y, scale, 1, lift);
      }
      if (lastMove && !view.winLine) {
        ctx.fillStyle = '#e2553f';
        ctx.beginPath();
        ctx.arc(geo.pos(lastMove.x), geo.pos(lastMove.y), geo.cell * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      if (view.ghost) {
        const { x, y, color, pending } = view.ghost;
        drawStone(color, x, y, 1, pending ? 0.7 : 0.42, 0);
        if (pending) {
          const pulse = 0.5 + 0.5 * Math.sin(now / 120);
          ctx.strokeStyle = `rgba(232, 171, 79, ${0.6 + pulse * 0.4})`;
          ctx.lineWidth = Math.max(2, geo.cell * 0.07);
          ctx.beginPath();
          ctx.arc(geo.pos(x), geo.pos(y), sprites.radius * (1.15 + pulse * 0.1), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (view.cursor) drawCursor(view.cursor.x, view.cursor.y);
      if (view.winLine) drawWinLine(view.winLine, now);
    }

    return { resize, draw, cellFromPoint };
  }

  window.OmokRender = { createRenderer };
}());
