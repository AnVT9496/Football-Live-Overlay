const socket = io();
  let ltTimer = null;
  let goalTimer = null;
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
    document.getElementById('sbScoreA').innerText = s.scoreA;
    document.getElementById('sbScoreB').innerText = s.scoreB;
    document.getElementById('sbPeriod').innerText = s.period;
    document.getElementById('sbClock').innerText = s.timeStr;
    document.getElementById('sbKitA').style.background = s.kitA;
    document.getElementById('sbKitB').style.background = s.kitB;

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
      const shutter = document.getElementById('goalShutter');
      const directionClass = ev.team === 'A' ? 'enter-from-left' : 'enter-from-right';
      shutter.classList.remove('active', 'enter-from-left', 'enter-from-right');
      shutter.classList.add(directionClass);
      document.getElementById('goalText').innerText = '⚽ GOAL!';
      void shutter.offsetWidth;
      shutter.classList.add('active');
      clearTimeout(goalTimer);
      goalTimer = setTimeout(() => shutter.classList.remove('active'), 4500);
      const [minuteText = '0'] = String(ev.timeStr || '00:00').split(':');
      const minute = Number(minuteText);
      const scorer = ev.scorer ? escapeHTML(ev.scorer) : 'Chưa cập nhật cầu thủ';
      showLowerThird(
        `GOAL • ${scorer}`,
        `<span>${escapeHTML(ev.period || '')} ${Number.isFinite(minute) ? minute : 0}'</span>`,
        '#00ff85',
        7000
      );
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
