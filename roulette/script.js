/* ===== Roulette (European, single zero) — Sploaded Casino (fake money only) ===== */
(() => {
  const START_BALANCE = 1000;
  const RESET_BALANCE = 500;
  const STORAGE_KEY = 'rouletteGameState';

  // Physical order of pockets on a European wheel (clockwise)
  const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
  const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const colorOf = n => n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black';

  // Bet definitions: id -> { label, test(n) -> bool, pays (x-to-1) }
  const BETS = {};
  for (let n = 0; n <= 36; n++) BETS['n' + n] = { label: 'Number ' + n, test: x => x === n, pays: 35 };
  BETS.red = { label: 'Red', test: n => n > 0 && REDS.has(n), pays: 1 };
  BETS.black = { label: 'Black', test: n => n > 0 && !REDS.has(n), pays: 1 };
  BETS.odd = { label: 'Odd', test: n => n > 0 && n % 2 === 1, pays: 1 };
  BETS.even = { label: 'Even', test: n => n > 0 && n % 2 === 0, pays: 1 };
  BETS.low = { label: '1-18', test: n => n >= 1 && n <= 18, pays: 1 };
  BETS.high = { label: '19-36', test: n => n >= 19, pays: 1 };
  BETS.d1 = { label: '1st 12', test: n => n >= 1 && n <= 12, pays: 2 };
  BETS.d2 = { label: '2nd 12', test: n => n >= 13 && n <= 24, pays: 2 };
  BETS.d3 = { label: '3rd 12', test: n => n >= 25, pays: 2 };
  BETS.c1 = { label: 'Column 1', test: n => n > 0 && n % 3 === 1, pays: 2 };
  BETS.c2 = { label: 'Column 2', test: n => n > 0 && n % 3 === 2, pays: 2 };
  BETS.c3 = { label: 'Column 3', test: n => n > 0 && n % 3 === 0, pays: 2 };

  // ---------- State ----------
  let balance = START_BALANCE;
  let highScore = START_BALANCE;
  let chip = 5;
  let bets = {};          // id -> amount (current, unplaced-on-wheel)
  let lastBets = null;    // for Rebet
  let spinning = false;
  let history = [];
  let wheelAngle = 0;     // rotation of wheel (rad)
  let ball = null;        // {angle, radius} while spinning / resting

  const $ = id => document.getElementById(id);
  const canvas = $('wheelCanvas');
  const ctx = canvas.getContext('2d');

  // sounds
  const winSound = new Audio('../blackjack/sounds/win.mp3');
  const loseSound = new Audio('../blackjack/sounds/lose.mp3');
  const startSound = new Audio('../blackjack/sounds/start.mp3');
  function play(a) { try { a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {} }

  const round2 = n => Math.round(n * 100) / 100;
  function fmt(n) {
    n = round2(n);
    return '$' + (Number.isInteger(n) ? n.toLocaleString('en-US') :
      n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  }
  const totalBet = () => Object.values(bets).reduce((a, b) => a + b, 0);

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ balance, highScore, chip, history })); } catch (e) {}
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (s) {
        if (typeof s.balance === 'number' && isFinite(s.balance)) balance = s.balance;
        if (typeof s.highScore === 'number' && isFinite(s.highScore)) highScore = s.highScore;
        if ([1, 5, 25, 100, 500].includes(s.chip)) chip = s.chip;
        if (Array.isArray(s.history)) history = s.history.filter(n => Number.isInteger(n) && n >= 0 && n <= 36).slice(0, 15);
      }
    } catch (e) {}
    highScore = Math.max(highScore, balance);
  }

  // ---------- Table build ----------
  function buildTable() {
    const t = $('betTable');
    t.innerHTML = '';
    const add = (id, text, cls, col, row, colSpan = 1) => {
      const d = document.createElement('div');
      d.className = 'cell ' + cls;
      d.dataset.bet = id;
      d.textContent = text;
      d.style.gridColumn = `${col} / span ${colSpan}`;
      d.style.gridRow = row;
      d.setAttribute('role', 'button');
      d.setAttribute('aria-label', BETS[id].label);
      t.appendChild(d);
    };
    // zero spans rows 1-3
    const z = document.createElement('div');
    z.className = 'cell green'; z.dataset.bet = 'n0'; z.textContent = '0';
    z.style.gridColumn = '1'; z.style.gridRow = '1 / span 3';
    z.setAttribute('role', 'button'); z.setAttribute('aria-label', 'Number 0');
    t.appendChild(z);
    // numbers: columns 2..13; top row is 3,6,..36
    for (let c = 0; c < 12; c++) {
      for (let r = 0; r < 3; r++) {
        const n = c * 3 + (3 - r);
        add('n' + n, n, colorOf(n), c + 2, r + 1);
      }
    }
    add('c3', '2:1', 'out', 14, 1);
    add('c2', '2:1', 'out', 14, 2);
    add('c1', '2:1', 'out', 14, 3);
    add('d1', '1st 12', 'out', 2, 4, 4);
    add('d2', '2nd 12', 'out', 6, 4, 4);
    add('d3', '3rd 12', 'out', 10, 4, 4);
    add('low', '1-18', 'out', 2, 5, 2);
    add('even', 'EVEN', 'out', 4, 5, 2);
    add('red', 'RED', 'red', 6, 5, 2);
    add('black', 'BLACK', 'black', 8, 5, 2);
    add('odd', 'ODD', 'out', 10, 5, 2);
    add('high', '19-36', 'out', 12, 5, 2);
  }

  function renderStacks() {
    document.querySelectorAll('#betTable .cell').forEach(c => {
      const old = c.querySelector('.stack');
      if (old) old.remove();
      const amt = bets[c.dataset.bet];
      if (amt) {
        const s = document.createElement('span');
        s.className = 'stack';
        s.textContent = amt >= 10000 ? Math.round(amt / 1000) + 'k' : amt;
        c.appendChild(s);
      }
    });
  }

  function badge(n, extra) {
    const b = document.createElement('span');
    b.className = 'num-badge c-' + colorOf(n);
    b.textContent = n;
    if (extra) b.title = extra;
    return b;
  }

  function updateUI() {
    $('playerBalance').textContent = 'Balance: ' + fmt(balance);
    $('playerBetAmount').textContent = 'Bet: ' + fmt(totalBet());
    $('highScore').textContent = 'High Score: ' + fmt(highScore);
    document.querySelectorAll('.chip').forEach(c => {
      c.classList.toggle('selected', +c.dataset.chip === chip);
      c.disabled = spinning;
    });
    $('betTable').classList.toggle('disabled', spinning);
    const hasBets = totalBet() > 0;
    $('spinButton').disabled = spinning || !hasBets;
    $('clearButton').disabled = spinning || !hasBets;
    $('undoButton').disabled = spinning || !hasBets;
    $('rebetButton').disabled = spinning || hasBets || !lastBets || sum(lastBets) > balance;
    $('doubleButton').disabled = spinning || !hasBets || totalBet() > balance;
    renderStacks();
    const h = $('history');
    h.innerHTML = '';
    history.forEach(n => h.appendChild(badge(n)));
  }
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);

  // ---------- Betting actions ----------
  let betOrder = []; // stack for undo (ids)
  function placeChip(id) {
    if (spinning) return;
    const amt = Math.min(chip, Math.floor(balance));
    if (amt < 1 || chip > balance) {
      $('message').textContent = "You stupid brokie 🤡😂";
      return;
    }
    $('message').textContent = '';
    clearWinHighlights();
    bets[id] = (bets[id] || 0) + chip;
    balance = round2(balance - chip);
    betOrder.push({ id, amt: chip });
    updateUI();
  }
  function undo() {
    if (spinning || !betOrder.length) return;
    const { id, amt } = betOrder.pop();
    bets[id] -= amt;
    if (bets[id] <= 0) delete bets[id];
    balance = round2(balance + amt);
    updateUI();
  }
  function clearBets() {
    if (spinning) return;
    balance = round2(balance + totalBet());
    bets = {}; betOrder = [];
    updateUI();
  }
  function rebet() {
    if (spinning || !lastBets || totalBet() > 0) return;
    if (sum(lastBets) > balance) return;
    clearWinHighlights();
    Object.entries(lastBets).forEach(([id, a]) => { bets[id] = a; betOrder.push({ id, amt: a }); });
    balance = round2(balance - sum(lastBets));
    $('message').textContent = '';
    updateUI();
  }
  function doubleBets() {
    if (spinning || !totalBet() || totalBet() > balance) return;
    const cur = { ...bets };
    Object.entries(cur).forEach(([id, a]) => { bets[id] += a; betOrder.push({ id, amt: a }); });
    balance = round2(balance - sum(cur));
    updateUI();
  }
  function clearWinHighlights() {
    document.querySelectorAll('.win-cell').forEach(c => c.classList.remove('win-cell'));
  }

  // ---------- Wheel drawing ----------
  const SIZE = 400;
  const CX = SIZE / 2, CY = SIZE / 2;
  const R_OUT = 190, R_NUM = 172, R_POCKET = 150, R_INNER = 112, R_HUB = 40;
  const SLICE = Math.PI * 2 / WHEEL.length;

  function setupCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = SIZE * dpr; canvas.height = SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Pocket i centered at angle (wheelAngle + i*SLICE) measured from top (-90deg)
  const pocketAngle = i => wheelAngle + i * SLICE - Math.PI / 2;

  function drawWheel() {
    ctx.clearRect(0, 0, SIZE, SIZE);
    // outer wooden rim
    let g = ctx.createRadialGradient(CX, CY, R_OUT - 20, CX, CY, R_OUT + 8);
    g.addColorStop(0, '#6b3e1b'); g.addColorStop(1, '#2d1809');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(CX, CY, R_OUT + 8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(CX, CY, R_OUT + 8, 0, Math.PI * 2); ctx.stroke();

    // pockets
    for (let i = 0; i < WHEEL.length; i++) {
      const a0 = pocketAngle(i) - SLICE / 2, a1 = pocketAngle(i) + SLICE / 2;
      const n = WHEEL[i];
      ctx.fillStyle = n === 0 ? '#0a8a3a' : REDS.has(n) ? '#c8102e' : '#161616';
      ctx.beginPath();
      ctx.arc(CX, CY, R_OUT, a0, a1);
      ctx.arc(CX, CY, R_POCKET, a1, a0, true);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 1;
      ctx.stroke();
      // number
      ctx.save();
      ctx.translate(CX, CY);
      ctx.rotate(pocketAngle(i) + Math.PI / 2);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 13px Arial';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(n, 0, -R_NUM);
      ctx.restore();
    }
    // pocket floor ring
    ctx.fillStyle = '#2b1a0c';
    ctx.beginPath(); ctx.arc(CX, CY, R_POCKET, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 2; ctx.stroke();
    // inner cone
    g = ctx.createRadialGradient(CX, CY, 10, CX, CY, R_INNER);
    g.addColorStop(0, '#e8c66a'); g.addColorStop(1, '#7a5a1c');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(CX, CY, R_INNER, 0, Math.PI * 2); ctx.fill();
    // spokes
    ctx.strokeStyle = 'rgba(60,40,10,.7)'; ctx.lineWidth = 4;
    for (let k = 0; k < 4; k++) {
      const a = wheelAngle + k * Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(CX, CY);
      ctx.lineTo(CX + Math.cos(a) * R_INNER, CY + Math.sin(a) * R_INNER); ctx.stroke();
    }
    ctx.fillStyle = '#d4af37';
    ctx.beginPath(); ctx.arc(CX, CY, R_HUB, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#7a5a1c';
    ctx.beginPath(); ctx.arc(CX, CY, R_HUB - 12, 0, Math.PI * 2); ctx.fill();

    // pointer (fixed at top)
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(CX, CY - R_OUT + 10);
    ctx.lineTo(CX - 8, CY - R_OUT - 14);
    ctx.lineTo(CX + 8, CY - R_OUT - 14);
    ctx.closePath(); ctx.fill();

    // ball
    if (ball) {
      const bx = CX + Math.cos(ball.angle) * ball.radius;
      const by = CY + Math.sin(ball.angle) * ball.radius;
      const bg = ctx.createRadialGradient(bx - 2, by - 2, 1, bx, by, 7);
      bg.addColorStop(0, '#fff'); bg.addColorStop(1, '#bbb');
      ctx.fillStyle = bg;
      ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 5;
      ctx.beginPath(); ctx.arc(bx, by, 7, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  // ---------- Spin ----------
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);

  function spin() {
    if (spinning || totalBet() <= 0) return;
    spinning = true;
    clearWinHighlights();
    $('message').textContent = '';
    $('resultBadge').textContent = 'No more bets!';
    lastBets = { ...bets };
    play(startSound);
    updateUI();

    // Outcome decided up front with a fair random pick.
    const result = Math.floor(Math.random() * 37);
    const idx = WHEEL.indexOf(result);

    const DURATION = 6500;
    const startWheel = wheelAngle;
    const wheelSpins = 3 + Math.random() * 1.5; // wheel turns clockwise
    const wheelEnd = startWheel + wheelSpins * Math.PI * 2;
    // Ball travels counter-clockwise, then settles into the pocket (angle relative to wheel).
    // Ball angle is tracked relative to the wheel so it always ends inside the right pocket
    // and rides with the wheel. It starts many laps "behind" and decelerates into the pocket.
    const ballLaps = 7 + Math.floor(Math.random() * 3);
    const pocketRel = idx * SLICE - Math.PI / 2;
    const t0 = performance.now();
    ball = { angle: 0, radius: R_OUT - 10 };

    function tick(now) {
      const p = Math.min((now - t0) / DURATION, 1);
      wheelAngle = startWheel + (wheelEnd - startWheel) * easeOutCubic(p);
      ball.angle = wheelAngle + pocketRel + ballLaps * Math.PI * 2 * Math.pow(1 - p, 3.2);
      // radius: stays on the rim, then drops toward the pockets in the last 30%
      const drop = Math.max(0, (p - 0.65) / 0.35);
      const bounce = p > 0.8 && p < 1 ? Math.sin((p - 0.8) * 40) * (1 - p) * 20 : 0;
      ball.radius = (R_OUT - 10) - ((R_OUT - 10) - (R_POCKET - 16)) * easeOutCubic(drop) + bounce * 0.4;
      drawWheel();
      if (p < 1) requestAnimationFrame(tick);
      else {
        // lock the ball into the pocket, then keep it riding with the wheel while resolving
        ball.radius = R_POCKET - 16;
        wheelAngle = wheelEnd;
        ball.angle = wheelEnd + pocketRel;
        drawWheel();
        settle(result);
      }
    }
    requestAnimationFrame(tick);
  }

  function settle(result) {
    // Resolve bets
    let payout = 0;
    const wagered = totalBet();
    const winningIds = [];
    Object.entries(bets).forEach(([id, amt]) => {
      const def = BETS[id];
      if (def.test(result)) {
        payout += amt * (def.pays + 1);
        winningIds.push(id);
      }
    });
    payout = round2(payout);
    balance = round2(balance + payout);
    const net = round2(payout - wagered);
    if (balance > highScore) highScore = balance;

    history.unshift(result);
    history = history.slice(0, 15);

    const rb = $('resultBadge');
    rb.innerHTML = '';
    rb.appendChild(document.createTextNode('Result: '));
    rb.appendChild(badge(result));
    rb.appendChild(document.createTextNode(' ' + colorOf(result).toUpperCase()));

    const msg = $('message');
    if (net > 0) { msg.textContent = '🤑 You won ' + fmt(net) + '!'; play(winSound); }
    else if (net === 0) { msg.textContent = '🤝 You broke even.'; }
    else { msg.textContent = '🥶 You lost ' + fmt(-net) + '.'; play(loseSound); }

    bets = {}; betOrder = [];
    spinning = false;
    updateUI();
    winningIds.forEach(id => {
      const el = document.querySelector(`#betTable [data-bet="${id}"]`);
      if (el) el.classList.add('win-cell');
    });
    // winning number always glows on table
    const numEl = document.querySelector(`#betTable [data-bet="n${result}"]`);
    if (numEl) numEl.classList.add('win-cell');
    save();
    if (balance < 1) bankrupt();
  }

  function bankrupt() {
    const msg = $('message');
    msg.textContent = 'You lost all your money! Play again? ';
    ['Yes', 'No'].forEach(label => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => { play(startSound); balance = RESET_BALANCE; msg.textContent = ''; save(); updateUI(); };
      msg.appendChild(b);
    });
  }

  // ---------- Wire up ----------
  $('betTable').addEventListener('click', e => {
    const cell = e.target.closest('.cell');
    if (cell) placeChip(cell.dataset.bet);
  });
  document.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => {
    chip = +c.dataset.chip; updateUI(); save();
  }));
  $('spinButton').addEventListener('click', spin);
  $('clearButton').addEventListener('click', clearBets);
  $('undoButton').addEventListener('click', undo);
  $('rebetButton').addEventListener('click', rebet);
  $('doubleButton').addEventListener('click', doubleBets);

  window.openHelp = () => { $('helpModal').style.display = 'flex'; };
  window.closeHelpModal = () => { $('helpModal').style.display = 'none'; };
  window.addEventListener('click', e => { if (e.target === $('helpModal')) closeHelpModal(); });

  window.__roulette = { get state() { return { balance, bets: { ...bets }, spinning, history: [...history] }; }, BETS, WHEEL };

  load();
  buildTable();
  setupCanvas();
  drawWheel();
  updateUI();
  if (balance < 1) bankrupt();
})();
