const socket = io();
  let ltTimer = null;
  let goalTimers = [];
  let replayTimer = null;

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  const FORMATION_COORDS = {
    '2-2': [{ left: '11%', top: '50%' }, { left: '34%', top: '28%' }, { left: '34%', top: '72%' }, { left: '68%', top: '30%' }, { left: '68%', top: '70%' }],
    '1-2-1': [{ left: '11%', top: '50%' }, { left: '32%', top: '50%' }, { left: '58%', top: '28%' }, { left: '58%', top: '72%' }, { left: '82%', top: '50%' }],
    '3-1': [{ left: '11%', top: '50%' }, { left: '34%', top: '20%' }, { left: '34%', top: '50%' }, { left: '34%', top: '80%' }, { left: '72%', top: '50%' }]
  };

  function renderPitch5(starters, kitColor, formation = '2-2') {
    const pitch = document.getElementById('pitch5');
    pitch.querySelectorAll('.player-node').forEach(el => el.remove());
    const positions = FORMATION_COORDS[formation] || FORMATION_COORDS['2-2'];

    starters.slice(0, 5).forEach((p, idx) => {
      const coord = positions[idx];
      const node = document.createElement('div');
      node.className = 'player-node';
      node.style.left = coord.left;
      node.style.top = coord.top;
      node.innerHTML = `
        <div class="jersey-badge" style="background:${kitColor}; color:${getContrastColor(kitColor)}">${p.num || (idx + 1)}</div>
        <div class="player-label">${p.name || 'Cầu thủ ' + (idx + 1)}</div>
      `;
      pitch.appendChild(node);
    });
  }

  function getContrastColor(hex) {
    if (!hex || !hex.startsWith('#')) return '#fff';
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.6 ? '#070b24' : '#ffffff';
  }

  let lastState = {};
  const shownScores = {};

  // Màu phụ cho sọc: màu người dùng chọn, nếu không có thì navy (áo sáng) hoặc màu áo tối đi 45%
  function secondaryKit(color, color2) {
    if (color2) return color2;
    if (!color || !color.startsWith('#') || color.length < 7) return '#0b1030';
    if (getContrastColor(color) === '#070b24') return '#0b1030';
    const dark = i => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.55).toString(16).padStart(2, '0');
    return `#${dark(1)}${dark(3)}${dark(5)}`;
  }

  function setKit(el, color, color2) {
    el.style.setProperty('--kit2', secondaryKit(color, color2));
    el.style.setProperty('--kit', color || '#00d2ff');
    el.style.setProperty('--kit-ink', getContrastColor(color));
    el.classList.toggle('light-kit', getContrastColor(color) === '#070b24');
  }

  // Cập nhật tỉ số; nếu tỉ số tăng thì chạy hiệu ứng "bump" cho chữ số.
  // Khi tăng, đợi 250ms xem có sự kiện GOAL không: nếu có, tỉ số mới chỉ hiện khi thanh GOAL rút đi.
  let goalSequenceActive = false;
  const pendingScores = {};

  function showScore(id, next, bump) {
    const el = document.getElementById(id);
    el.innerText = next;
    if (bump) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  }

  function flushPendingScores() {
    Object.entries(pendingScores).forEach(([id, value]) => { showScore(id, value, true); delete pendingScores[id]; });
  }

  function setScore(id, value) {
    const next = Number(value) || 0;
    const prev = shownScores[id];
    shownScores[id] = next;
    if (prev === next) return;
    if (prev === undefined || next < prev) { delete pendingScores[id]; showScore(id, next, false); return; }
    pendingScores[id] = next;
    setTimeout(() => { if (!goalSequenceActive && id in pendingScores) flushPendingScores(); }, 250);
  }

  function playGoalBanner(ev) {
    const isB = ev.team === 'B';
    const banner = document.getElementById('goalBanner');
    const teamEl = document.getElementById(isB ? 'sbTeamB' : 'sbTeamA');
    const kit = isB ? lastState.kitB : lastState.kitA;
    const logo = isB ? lastState.logoB : lastState.logoA;

    // Logo đội cho huy hiệu giữa: ảnh logo nếu có, nếu không thì tên viết tắt trên màu áo
    const emblem = document.querySelector('.sb-emblem');
    const emblemTeam = document.getElementById('sbEmblemTeam');
    const emblemTeamImg = document.getElementById('sbEmblemTeamImg');
    setKit(emblemTeam, kit);
    emblemTeamImg.src = logo || '';
    emblemTeam.classList.toggle('has-logo', !!logo);
    document.getElementById('sbEmblemTeamText').textContent = (isB ? lastState.shortB : lastState.shortA) || '';
    emblem.classList.remove('team-mode');
    const [minuteText = '0'] = String(ev.timeStr || '00:00').split(':');
    const minute = (Number(minuteText) || 0) + 1; // 12:34 -> 13' (cách hiển thị phút trên truyền hình)

    setKit(banner, kit);
    const gbLogo = document.getElementById('gbLogo');
    gbLogo.src = logo || ''; gbLogo.classList.toggle('has-logo', !!logo);
    document.getElementById('gbTeam').textContent = (isB ? lastState.fullB : lastState.fullA) || ev.teamName || '';
    document.getElementById('gbScorer').textContent = ev.scorer || '';
    document.getElementById('gbMinute').textContent = `${minute}'`;
    banner.classList.toggle('no-scorer', !ev.scorer);

    // Thanh GOAL phủ scorebug
    const goalBar = document.getElementById('sbGoal');
    setKit(goalBar, kit, isB ? lastState.kit2B : lastState.kit2A);
    goalBar.classList.toggle('from-b', isB);
    document.getElementById('sbgTeam').textContent = (isB ? lastState.shortB : lastState.shortA) || '';

    // Trình tự (tổng ~8s, khớp GOAL_LOCK_MS ở server.js):
    //   0ms    thanh GOAL quét vào từ phía đội ghi bàn, logo đội lật vào ô giữa
    //   300ms  banner chi tiết (cầu thủ, phút) trượt vào ở góc dưới trái
    //   5000ms thanh GOAL quét ra, logo giải lật lại, tỉ số mới hiện (bump)
    //   7300ms banner chi tiết trượt ra
    goalTimers.forEach(clearTimeout);
    goalSequenceActive = true;
    teamEl.classList.remove('scoring');
    banner.classList.remove('show'); goalBar.classList.remove('show');
    void goalBar.offsetWidth;
    goalBar.classList.add('show');
    emblem.classList.add('team-mode');
    goalTimers = [
      setTimeout(() => { banner.classList.add('show'); }, 300),
      setTimeout(() => {
        goalBar.classList.remove('show'); emblem.classList.remove('team-mode');
        goalSequenceActive = false;
      }, 5000),
      setTimeout(() => { flushPendingScores(); teamEl.classList.add('scoring'); }, 5350),
      setTimeout(() => { banner.classList.remove('show'); teamEl.classList.remove('scoring'); }, 7300),
    ];
  }

  function showLowerThird(tag, html, accentColor = '#00d2ff', duration = 6000, variant = '') {
    const wrap = document.getElementById('ltWrap');
    wrap.className = `lt-wrap${variant ? ` ${variant}` : ''}`;
    document.getElementById('ltAccent').style.background = accentColor;
    document.getElementById('ltTag').style.color = accentColor;
    document.getElementById('ltTag').innerText = tag;
    document.getElementById('ltMain').innerHTML = html;

    clearTimeout(ltTimer);
    wrap.classList.add('show');
    ltTimer = setTimeout(() => wrap.classList.remove('show'), duration);
  }

  socket.on('stateUpdated', (s) => {
    // Scorebug
    const nameA = s.teamNameMode === 'full' ? s.fullA : s.shortA;
    const nameB = s.teamNameMode === 'full' ? s.fullB : s.shortB;
    document.getElementById('sbShortA').innerText = nameA;
    document.getElementById('sbShortB').innerText = nameB;
    setScore('sbScoreA', s.scoreA);
    setScore('sbScoreB', s.scoreB);
    const digits = Math.max(String(Number(s.scoreA) || 0).length, String(Number(s.scoreB) || 0).length);
    document.getElementById('scorebug').style.setProperty('--digits', digits);
    document.getElementById('sbPeriod').innerText = s.period;
    document.getElementById('sbClock').innerText = s.timeStr;
    setKit(document.getElementById('sbTeamA'), s.kitA, s.kit2A);
    setKit(document.getElementById('sbTeamB'), s.kitB, s.kit2B);
    // Màu chớp khi tỉ số tăng: màu áo đội, hoặc navy nếu áo quá sáng (không thấy trên nền trắng)
    document.getElementById('sbScoreA').style.setProperty('--flash', s.kitA || '#fff');
    document.getElementById('sbScoreB').style.setProperty('--flash', s.kitB || '#fff');
    lastState = s;
    const emblemImg = document.getElementById('sbEmblemImg');
    if (emblemImg.getAttribute('src') !== (s.competitionLogo || '')) emblemImg.src = s.competitionLogo || '';
    emblemImg.parentElement.classList.toggle('has-logo', !!s.competitionLogo);

    const sbLogoA = document.getElementById('sbLogoA');
    const sbLogoB = document.getElementById('sbLogoB');
    sbLogoA.src = s.logoA || ''; sbLogoA.style.display = s.logoA ? 'block' : 'none';
    sbLogoB.src = s.logoB || ''; sbLogoB.style.display = s.logoB ? 'block' : 'none';

    const extraEl = document.getElementById('sbExtra');
    if (s.extraTime > 0) {
      extraEl.style.display = 'flex';
      extraEl.innerText = `+${s.extraTime}'`;
    } else {
      extraEl.style.display = 'none';
    }

    document.getElementById('scorebug').classList.toggle('off', !s.showScorebug);
    document.body.classList.toggle('team-names-hidden', !s.showTeamNames);

    // Horizontal Bar
    document.getElementById('hbNameA').innerText = s.fullA || '';
    document.getElementById('hbNameB').innerText = s.fullB || '';
    document.getElementById('hbScoreA').innerText = s.scoreA;
    document.getElementById('hbScoreB').innerText = s.scoreB;
    document.getElementById('hbStatus').innerText = s.bannerStatus || 'MATCHDAY';
    const competition = document.getElementById('hbCompetition');
    competition.innerText = s.competitionTitle || '';
    competition.classList.toggle('hidden', !s.showCompetitionTitle || !s.competitionTitle);
    document.getElementById('hbPeriod').innerText = s.period || 'H1';
    document.getElementById('hbTime').innerText = s.timeStr || '00:00';
    document.getElementById('hbExtra').innerText = s.extraTime > 0 ? `+${s.extraTime}'` : '';
    document.getElementById('hbKitA').style.background = s.kitA;
    document.getElementById('hbKitB').style.background = s.kitB;

    const hbLogoA = document.getElementById('hbLogoA');
    const hbLogoB = document.getElementById('hbLogoB');
    hbLogoA.src = s.logoA || ''; hbLogoA.style.display = s.logoA ? 'block' : 'none';
    hbLogoB.src = s.logoB || ''; hbLogoB.style.display = s.logoB ? 'block' : 'none';

    document.getElementById('horizBar').classList.toggle('show', s.showHorizBar);

    // Sponsor
    const spWrap = document.getElementById('sponsorWrap');
    const spImg = document.getElementById('sponsorImg');
    if (s.sponsorUrl) {
      spWrap.style.display = 'flex';
      spImg.src = s.sponsorUrl;
    } else {
      spWrap.style.display = 'none';
    }

    // Lineup modal
    const modal = document.getElementById('lineupModal');
    modal.classList.toggle('show', !!s.showLineup);
    if (s.showLineup) {
      const isA = s.lineupTeam === 'A';
      const teamData = isA ? s.teamAData : s.teamBData;
      const kit = isA ? s.kitA : s.kitB;
      const name = isA ? s.fullA : s.fullB;

      document.getElementById('luTeamName').innerText = name;
      document.getElementById('luCoach').innerText = teamData.coach || 'Chưa cập nhật';
      renderPitch5(teamData.starters || [], kit, teamData.formation || '2-2');

      const benchUl = document.getElementById('benchList');
      benchUl.innerHTML = '';
      (teamData.bench || []).forEach((b) => {
        if (!b.name) return;
        const li = document.createElement('li');
        li.className = 'bench-item';
        li.innerHTML = `<span class="bench-num">#${b.num || '-'}</span><span>${b.name}</span>`;
        benchUl.appendChild(li);
      });
    }
  });

  socket.on('playEvent', (ev) => {
    if (ev.type === 'GOAL') {
      playGoalBanner(ev);
    } else if (ev.type === 'SUB') {
      showLowerThird(
        `SUBSTITUTION • ${ev.teamName}`,
        `<div class="sub-list"><div class="sub-player in"><span class="sub-arrow">▲</span><span>IN:</span><strong>${escapeHTML(ev.playerIn)}</strong></div><div class="sub-player out"><span class="sub-arrow">▼</span><span>OUT:</span><strong>${escapeHTML(ev.playerOut)}</strong></div></div>`,
        '#00ff85',
        5500,
        'is-sub'
      );
    } else if (ev.type === 'CARD') {
      const isRed = ev.cardType === 'RED';
      const badgeClass = isRed ? 'card-red' : 'card-yellow';
      const label = isRed ? 'RED CARD • THẺ ĐỎ' : 'YELLOW CARD • THẺ VÀNG';
      showLowerThird(
        `${label} • ${ev.teamName}`,
        `<span class="card-badge ${badgeClass}"></span>${escapeHTML(ev.player || 'Cầu thủ')}`,
        isRed ? '#ef4444' : '#facc15',
        6000
      );
    } else if (ev.type === 'VAR') {
      showLowerThird(
        'VIDEO ASSISTANT REFEREE',
        `📺 <span style="color:#fbbf24;">VAR CHECK — ${escapeHTML(ev.detail || 'Đang kiểm tra tình huống')}</span>`,
        '#fbbf24',
        7000
      );
    } else if (ev.type === 'REF') {
      showLowerThird(
        ev.title || 'MATCH OFFICIALS',
        escapeHTML(ev.detail || ''),
        '#38bdf8',
        6500
      );
    } else if (ev.type === 'REPLAY') {
      const wrap = document.getElementById('replayOverlay');
      const logo = document.getElementById('replayLogo');
      logo.src = ev.logoUrl || '';
      logo.classList.toggle('has-logo', !!ev.logoUrl);
      document.getElementById('replayTeam').innerText = ev.teamName || 'REPLAY';
      document.getElementById('replayDetail').innerText = ev.detail || '';
      wrap.classList.add('show');
      clearTimeout(replayTimer);
      replayTimer = setTimeout(() => wrap.classList.remove('show'), Math.max(1000, Number(ev.duration) || 8000));
    }
  });
