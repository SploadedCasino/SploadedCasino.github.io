/* ===== Plinko — Sploaded Casino (fake money only) ===== */
(() => {
  // ---------- Config ----------
  const START_BALANCE = 1000;
  const RESET_BALANCE = 500;
  const STORAGE_KEY = 'plinkoGameState';

  // Multiplier tables (index 0..rows). Symmetric, per rows × risk.
  const MULTS = {
    8: {
      low:  [5.6, 2.1, 1.1, 1, 0.5, 1, 1.1, 2.1, 5.6],
      med:  [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
      high: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29]
    },
    12: {
      low:  [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
      med:  [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
      high: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170]
    },
    16: {
      low:  [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16],
      med:  [110, 41, 10, 5, 3, 1.5, 1, 0.5, 0.3, 0.5, 1, 1.5, 3, 5, 10, 41, 110],
      high: [1000, 130, 26, 9, 4, 2, 0.2, 0.2, 0.2, 0.2, 0.2, 2, 4, 9, 26, 130, 1000]
    }
  };

  // ---------- State ----------
  let balance = START_BALANCE;
  let highScore = START_BALANCE;
  let bet = 10;
  let rows = 12;
  let risk = 'med';
  let balls = [];
  let flashes = [];       // slot flash effects
  let history = [];
  let autoTimer = null;

  // ---------- DOM ----------
  const $ = id => document.getElementById(id);
  const canvas = $('plinkoCanvas');
  const ctx = canvas.getContext('2d');
  const betInput = $('betInput');
  const dropButton = $('dropButton');
  const autoButton = $('autoButton');

  // ---------- Sounds (reuse blackjack sounds) ----------
  const winSound = new Audio('../blackjack/sounds/win.mp3');
  const loseSound = new Audio('../blackjack/sounds/lose.mp3');
  const startSound = new Audio('../blackjack/sounds/start.mp3');
  function play(a) { try { a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {} }

  // ---------- Helpers ----------
  function fmt(n) {
    n = Math.round(n * 100) / 100;
    const s = Number.isInteger(n) ? n.toLocaleString('en-US') :
      n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return '$' + s;
  }
  function fmtMult(m) { return (m >= 100 ? Math.round(m) : m) + 'x'; }
  const round2 = n => Math.round(n * 100) / 100;

  function multColor(m) {
    // low payouts: blue-green, ~1x: yellow, high: orange -> red
    if (m < 1) return '#6ec6ff';
    if (m < 1.5) return '#ffe066';
    if (m < 3) return '#ffb347';
    if (m < 10) return '#ff7043';
    return '#ff3b3b';
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ balance, highScore, bet, rows, risk }));
    } catch (e) {}
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (s) {
        if (typeof s.balance === 'number' && isFinite(s.balance)) balance = s.balance;
        if (typeof s.highScore === 'number' && isFinite(s.highScore)) highScore = s.highScore;
        if (typeof s.bet === 'number' && s.bet >= 1) bet = s.bet;
        if (MULTS[s.rows]) rows = s.rows;
        if (['low', 'med', 'high'].includes(s.risk)) risk = s.risk;
      }
    } catch (e) {}
    highScore = Math.max(highScore, balance);
  }

  function updateUI() {
    $('playerBalance').textContent = 'Balance: ' + fmt(balance);
    $('playerBetAmount').textContent = 'Bet: ' + fmt(bet);
    $('highScore').textContent = 'High Score: ' + fmt(highScore);
    betInput.value = bet;
    document.querySelectorAll('[data-rows]').forEach(b => b.classList.toggle('active', +b.dataset.rows === rows));
    document.querySelectorAll('[data-risk]').forEach(b => b.classList.toggle('active', b.dataset.risk === risk));
    const locked = balls.length > 0;
    document.querySelectorAll('[data-rows],[data-risk]').forEach(b => b.disabled = locked);
    $('rtp').textContent = 'Return to player: ' + (rtp(rows, risk) * 100).toFixed(1) + '%';
  }

  // expected return (binomial), shown for transparency
  function rtp(r, k) {
    const m = MULTS[r][k];
    let c = 1, total = 0;
    for (let i = 0; i <= r; i++) {
      total += c * m[i];
      c = c * (r - i) / (i + 1);
    }
    return total / Math.pow(2, r);
  }

  // ---------- Board geometry ----------
  const W = 720, H = 640;
  let geo = {};
  function computeGeo() {
    const topY = 50;
    const slotH = 38;
    const bottomMargin = 12;
    const slotTop = H - bottomMargin - slotH;
    const lastPegY = slotTop - 34;
    const rowGap = (lastPegY - topY) / (rows - 1);
    // widest peg row has rows+2 pegs, slots occupy rows+1 gaps
    const margin = 30;
    const sp = (W - margin * 2) / (rows + 1);
    geo = { topY, slotH, slotTop, rowGap, sp, cx: W / 2, pegR: Math.max(3, Math.min(5, sp * 0.1)), ballR: Math.max(5, Math.min(8, sp * 0.17)) };
  }
  const pegX = (r, j) => geo.cx + (j - (r + 2) / 2) * geo.sp;
  const pegY = r => geo.topY + r * geo.rowGap;

  function setupCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------- Ball ----------
  // Decide the path up-front (fair 50/50 each peg), then animate it.
  function createBall(wager) {
    const path = [];
    let rights = 0;
    for (let i = 0; i < rows; i++) {
      const right = Math.random() < 0.5;
      path.push(right ? 1 : -1);
      if (right) rights++;
    }
    return {
      wager, rows, risk, path, slot: rights,
      mult: MULTS[rows][risk][rights],
      seg: 0, t: 0, x: geo.cx, y: 8,
      jitter: path.map(() => (Math.random() - 0.5) * 0.35),
      done: false
    };
  }

  // x offset (in half-spacings) after n decisions
  function ballPoints(ball) {
    // waypoints: above peg of each row (row r position depends on previous decisions)
    const pts = [{ x: geo.cx, y: pegY(0) - geo.pegR - geo.ballR }];
    let off = 0; // in half spacings
    for (let r = 0; r < ball.rows; r++) {
      off += ball.path[r];
      const nextY = r + 1 < ball.rows ? pegY(r + 1) - geo.pegR - geo.ballR : geo.slotTop + geo.ballR + 6;
      pts.push({ x: geo.cx + off * geo.sp / 2, y: nextY });
    }
    return pts;
  }

  function stepBall(ball, dt) {
    if (!ball.pts) {
      ball.pts = ballPoints(ball);
      // intro drop to first peg
      ball.intro = 0;
    }
    if (ball.intro !== undefined && ball.intro < 1) {
      ball.intro += dt / 0.28;
      const t = Math.min(ball.intro, 1);
      ball.x = geo.cx;
      ball.y = 8 + (ball.pts[0].y - 8) * t * t;
      return;
    }
    const dur = ball.seg === ball.rows - 1 ? 0.34 : 0.2;
    ball.t += dt / dur;
    while (ball.t >= 1 && !ball.done) {
      ball.t -= 1;
      ball.seg++;
      if (ball.seg >= ball.rows) { ball.done = true; ball.t = 1; ball.seg = ball.rows - 1; }
    }
    const a = ball.pts[ball.seg], b = ball.pts[ball.seg + 1];
    const t = Math.min(ball.t, 1);
    const hop = ball.seg === ball.rows - 1 ? 0.35 : 0.5;
    const ease = t * t * (3 - 2 * t);
    ball.x = a.x + (b.x - a.x) * ease + Math.sin(t * Math.PI) * ball.jitter[ball.seg] * geo.sp * 0.2;
    ball.y = a.y + (b.y - a.y) * t * t - Math.sin(t * Math.PI) * geo.rowGap * hop * (1 - t);
  }

  function landBall(ball) {
    const payout = round2(ball.wager * ball.mult);
    balance = round2(balance + payout);
    const profit = payout - ball.wager;
    if (balance > highScore) highScore = balance;
    flashes.push({ slot: ball.slot, rows: ball.rows, risk: ball.risk, t: 0 });
    history.unshift({ mult: ball.mult, profit });
    history = history.slice(0, 12);
    renderHistory();
    if (profit > 0) { play(winSound); }
    else if (profit < 0 && ball.mult < 0.5) { play(loseSound); }
    const msg = $('message');
    msg.textContent = (profit >= 0 ? '🤑 ' : '🥶 ') + fmtMult(ball.mult) + ' — ' + (profit >= 0 ? 'won ' : 'lost ') + fmt(Math.abs(profit));
    save();
    updateUI();
  }

  function renderHistory() {
    const h = $('history');
    h.innerHTML = '';
    history.forEach(e => {
      const c = document.createElement('span');
      c.className = 'hist-chip';
      c.style.background = multColor(e.mult);
      c.textContent = fmtMult(e.mult);
      h.appendChild(c);
    });
  }

  // ---------- Drawing ----------
  function drawBoard(now) {
    ctx.clearRect(0, 0, W, H);
    const mults = MULTS[rows][risk];

    // pegs
    ctx.fillStyle = '#fff';
    for (let r = 0; r < rows; r++) {
      for (let j = 0; j < r + 3; j++) {
        ctx.beginPath();
        ctx.arc(pegX(r, j), pegY(r), geo.pegR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // slots
    const slotW = geo.sp - 4;
    const fontSize = Math.max(9, Math.min(16, slotW * 0.38));
    ctx.font = `bold ${fontSize}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= rows; k++) {
      const x = geo.cx + (2 * k - rows) * geo.sp / 2;
      let col = multColor(mults[k]);
      const f = flashes.find(f => f.slot === k && f.rows === rows && f.risk === risk);
      let dy = 0;
      if (f) dy = Math.sin(Math.min(f.t / 0.35, 1) * Math.PI) * 8;
      ctx.fillStyle = col;
      ctx.globalAlpha = f ? 1 : 0.92;
      roundRect(ctx, x - slotW / 2, geo.slotTop + dy, slotW, geo.slotH, 6);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#111';
      ctx.fillText(fmtMult(mults[k]), x, geo.slotTop + dy + geo.slotH / 2);
    }

    // balls
    balls.forEach(b => {
      const grad = ctx.createRadialGradient(b.x - 2, b.y - 2, 1, b.x, b.y, geo.ballR);
      grad.addColorStop(0, '#fff6b0');
      grad.addColorStop(1, '#ffcc00');
      ctx.fillStyle = grad;
      ctx.shadowColor = 'rgba(255, 204, 0, .8)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(b.x, b.y, geo.ballR, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    });
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // ---------- Loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const hadBalls = balls.length > 0;
    balls.forEach(b => stepBall(b, dt));
    const finished = balls.filter(b => b.done);
    if (finished.length) {
      balls = balls.filter(b => !b.done);
      finished.forEach(landBall);
      afterBalance();
    }
    flashes.forEach(f => f.t += dt);
    flashes = flashes.filter(f => f.t < 0.4);
    if (hadBalls && balls.length === 0) updateUI();
    drawBoard(now);
    requestAnimationFrame(frame);
  }

  // ---------- Actions ----------
  function clampBet() {
    bet = Math.floor(Number(bet));
    if (!isFinite(bet) || bet < 1) bet = 1;
    if (bet > balance && balance >= 1) bet = Math.floor(balance);
  }

  function drop() {
    clampBet();
    if (balance < 1 || bet > balance) {
      stopAuto();
      if (balls.length === 0) checkBankruptcy();
      return false;
    }
    balance = round2(balance - bet);
    play(startSound);
    balls.push(createBall(bet));
    updateUI();
    save();
    return true;
  }

  function afterBalance() {
    if (balls.length === 0) checkBankruptcy();
  }

  function checkBankruptcy() {
    if (balance < 1 && balls.length === 0) {
      stopAuto();
      const msg = $('message');
      msg.textContent = 'You lost all your money! Play again? ';
      const yes = document.createElement('button');
      yes.textContent = 'Yes';
      yes.onclick = resetBalance;
      const no = document.createElement('button');
      no.textContent = 'No';
      no.onclick = resetBalance;
      msg.appendChild(yes);
      msg.appendChild(no);
    }
  }

  function resetBalance() {
    balance = RESET_BALANCE;
    bet = Math.min(bet, balance);
    $('message').textContent = '';
    save();
    updateUI();
  }

  function startAuto() {
    autoButton.classList.add('on');
    autoButton.textContent = 'Auto: On';
    drop();
    autoTimer = setInterval(() => { if (!drop()) stopAuto(); }, 450);
  }
  function stopAuto() {
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = null;
    autoButton.classList.remove('on');
    autoButton.textContent = 'Auto: Off';
  }

  // ---------- Wire up ----------
  dropButton.addEventListener('click', drop);
  autoButton.addEventListener('click', () => autoTimer ? stopAuto() : startAuto());

  betInput.addEventListener('change', () => { bet = Number(betInput.value); clampBet(); updateUI(); save(); });
  $('halfBet').addEventListener('click', () => { bet = Math.max(1, Math.floor(bet / 2)); updateUI(); save(); });
  $('doubleBet').addEventListener('click', () => { bet = bet * 2; clampBet(); updateUI(); save(); });
  $('maxBet').addEventListener('click', () => { bet = Math.max(1, Math.floor(balance)); updateUI(); save(); });

  document.querySelectorAll('[data-rows]').forEach(b => b.addEventListener('click', () => {
    if (balls.length) return;
    rows = +b.dataset.rows; computeGeo(); updateUI(); save();
  }));
  document.querySelectorAll('[data-risk]').forEach(b => b.addEventListener('click', () => {
    if (balls.length) return;
    risk = b.dataset.risk; updateUI(); save();
  }));

  window.openHelp = () => { $('helpModal').style.display = 'flex'; };
  window.closeHelpModal = () => { $('helpModal').style.display = 'none'; };
  window.addEventListener('click', e => { if (e.target === $('helpModal')) closeHelpModal(); });

  // Expose a tiny hook for automated testing
  window.__plinko = { get state() { return { balance, bet, rows, risk, balls: balls.length }; }, MULTS, rtp };

  load();
  clampBet();
  computeGeo();
  setupCanvas();
  updateUI();
  renderHistory();
  if (balance < 1) checkBankruptcy();
  requestAnimationFrame(frame);
})();
