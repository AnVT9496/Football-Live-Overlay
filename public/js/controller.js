const socket = io();
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let currentState = {};
let toastTimer;
const lastTeamData = { A: null, B: null };
let playerRosters = {};
let activeRosterTeam = '';
let eventOptionsSignature = '';

function patchState(patch) { socket.emit('updateState', patch); }
function toast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
}
function safeNumber(value, min = 0, max = 999) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
}
function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Không đọc được ảnh'));
    reader.readAsDataURL(file);
  });
}
async function uploadImage(file) {
  const base64 = await readImage(file);
  const response = await fetch('/upload', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, base64 })
  });
  if (!response.ok) throw new Error('Tải ảnh lên thất bại');
  return (await response.json()).url;
}
function createPlayerRows(team) {
  const host = $(`[data-starters="${team}"]`);
  host.innerHTML = `<p class="eyebrow">5 CẦU THỦ ĐÁ CHÍNH</p>`;
  for (let i = 0; i < 5; i += 1) {
    const row = document.createElement('div'); row.className = 'player-row';
    row.innerHTML = `<input aria-label="Số áo cầu thủ ${i + 1}" data-player-num="${i}" placeholder="#" inputmode="numeric"><input aria-label="Tên cầu thủ ${i + 1}" data-player-name="${i}" placeholder="${i === 0 ? 'Thủ môn' : `Cầu thủ ${i + 1}`}" maxlength="40">`;
    host.appendChild(row);
  }
}
function createBenchRow(team, player = {}) {
  const row = document.createElement('div'); row.className = 'player-row';
  row.innerHTML = `<input aria-label="Số áo dự bị" data-bench-num placeholder="#" inputmode="numeric"><input aria-label="Tên cầu thủ dự bị" data-bench-name placeholder="Tên cầu thủ" maxlength="40">`;
  $('[data-bench-num]', row).value = player.num || '';
  $('[data-bench-name]', row).value = player.name || '';
  $(`[data-bench="${team}"]`).appendChild(row);
}
// Danh sách đội đã lưu: mỗi đội (nhà / khách) có một ô chọn riêng
function updatePresets(items = []) {
  $$('[data-preset]').forEach(select => {
    select.innerHTML = `<option value="">${select.dataset.preset === 'A' ? 'Chọn đội nhà' : 'Chọn đội khách'}</option>`;
    items.forEach((item, index) => {
      const option = document.createElement('option'); option.value = String(index);
      option.textContent = item.fullName || item.fullA || item.name || `Đội ${index + 1}`;
      select.appendChild(option);
    });
    select._items = items;
  });
}
async function loadPresets() {
  try { const response = await fetch('/presets'); if (response.ok) updatePresets((await response.json()).teams || []); }
  catch { toast('Không tải được danh sách đội đã lưu'); }
}
async function loadPlayerRosters() {
  try {
    const response = await fetch('/players');
    if (!response.ok) throw new Error('Roster unavailable');
    playerRosters = (await response.json()).teams || {};
    Object.keys(playerRosters).forEach(name => {
      if (Array.isArray(playerRosters[name])) playerRosters[name] = { coach: '', formation: '2-2', players: playerRosters[name] };
      playerRosters[name].players ||= [];
      playerRosters[name].formation ||= '2-2';
    });
    refreshRosterTeamSelect();
    refreshEventSelectors();
  } catch { toast('Không tải được data/players.json'); }
}
async function loadGoalStats() {
  const currentHost = $('#goalStatsList');
  const historyHost = $('#goalHistoryList');
  const render = (host, players, goalKey, emptyText) => {
    host.innerHTML = '';
    if (!players.length) { host.innerHTML = `<p class="hint">${emptyText}</p>`; return; }
    players.forEach(player => {
      const row = document.createElement('article'); row.className = 'goal-stat';
      const total = document.createElement('span'); total.className = 'goal-total'; total.textContent = player[goalKey];
      const content = document.createElement('div');
      const name = document.createElement('b'); name.textContent = player.player;
      const detail = document.createElement('small'); detail.textContent = goalKey === 'goals' ? player.team : `${player.team} · cập nhật trận ${player.lastMatch}`;
      content.append(name, detail); row.append(total, content); host.appendChild(row);
    });
  };
  try {
    const response = await fetch('/goal-stats');
    if (!response.ok) throw new Error('Stats unavailable');
    const { currentMatchNumber, currentMatch = [], history = [] } = await response.json();
    $('#statsMatchNumber').textContent = `· Trận ${currentMatchNumber}`;
    render(currentHost, currentMatch, 'goals', 'Chưa có bàn thắng trong trận này.');
    render(historyHost, history, 'totalGoals', 'Chưa có dữ liệu lịch sử.');
  } catch {
    currentHost.innerHTML = '<p class="hint">Không tải được thống kê trận hiện tại.</p>';
    historyHost.innerHTML = '<p class="hint">Không tải được lịch sử ghi bàn.</p>';
  }
}
function describeMatchEvent(event, match) {
  const team = (event.team === 'B' ? match.away : match.home)?.short || event.team;
  const when = `${event.period || ''} ${event.time || ''}`.trim();
  if (event.type === 'GOAL') return `⚽ ${when} · ${team} · ${event.player || 'Chưa rõ cầu thủ'}`;
  if (event.type === 'SUB') return `🔁 ${when} · ${team} · Vào: ${event.playerIn} / Ra: ${event.playerOut}`;
  if (event.type === 'CARD') return `${event.card === 'RED' ? '🟥' : '🟨'} ${when} · ${team} · ${event.player}`;
  return `${when} · ${event.type}`;
}
async function loadMatchHistory() {
  const host = $('#matchHistoryList');
  try {
    const response = await fetch('/matches');
    if (!response.ok) throw new Error('Matches unavailable');
    const { matches = [] } = await response.json();
    host.innerHTML = '';
    if (!matches.length) { host.innerHTML = '<p class="hint">Chưa có trận nào được lưu.</p>'; return; }
    matches.forEach(match => {
      const record = document.createElement('details'); record.className = 'match-record';
      const summary = document.createElement('summary');
      const score = document.createElement('span'); score.className = 'match-score';
      score.textContent = `${match.home.score} – ${match.away.score}`;
      const teams = document.createElement('b'); teams.textContent = `${match.home.name} vs ${match.away.name}`;
      const meta = document.createElement('small'); meta.className = 'match-meta';
      const date = new Date(match.endedAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
      meta.textContent = [`Trận ${match.matchNumber}`, match.competition, date].filter(Boolean).join(' · ');
      summary.append(score, teams, meta);
      const body = document.createElement('div'); body.className = 'match-body';
      const list = document.createElement('ul'); list.className = 'match-events';
      if (!match.events.length) { const li = document.createElement('li'); li.textContent = 'Không có sự kiện nào được ghi.'; list.appendChild(li); }
      match.events.forEach(event => { const li = document.createElement('li'); li.textContent = describeMatchEvent(event, match); list.appendChild(li); });
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'button danger'; remove.textContent = 'Xóa trận này';
      remove.addEventListener('click', async () => {
        if (!confirm(`Xóa kết quả trận ${match.matchNumber} (${match.home.name} vs ${match.away.name})?`)) return;
        const res = await fetch(`/matches/${encodeURIComponent(match.id)}`, { method: 'DELETE' });
        toast(res.ok ? 'Đã xóa trận' : 'Không xóa được trận'); loadMatchHistory();
      });
      body.append(list, remove); record.append(summary, body); host.appendChild(record);
    });
  } catch {
    host.innerHTML = '<p class="hint">Không tải được data/matches.json.</p>';
  }
}
function refreshRosterTeamSelect() {
  const select = $('#rosterTeam');
  const names = Object.keys(playerRosters).sort((a, b) => a.localeCompare(b, 'vi'));
  const previous = activeRosterTeam || select.value;
  select.innerHTML = '<option value="">Chọn đội để quản lý</option>';
  names.forEach(name => { const option = document.createElement('option'); option.value = name; option.textContent = name; select.appendChild(option); });
  ['A', 'B'].forEach(slot => {
    const lineupSelect = $(`[data-lineup-team="${slot}"]`);
    const selected = currentState[`full${slot}`] || '';
    lineupSelect.innerHTML = '<option value="">Chọn đội</option>';
    names.forEach(name => { const option = document.createElement('option'); option.value = name; option.textContent = name; lineupSelect.appendChild(option); });
    lineupSelect.value = names.includes(selected) ? selected : '';
  });
  const match = names.find(name => name === previous);
  if (match) { select.value = match; activeRosterTeam = match; }
  renderRosterPlayers();
}
function renderRosterPlayers() {
  const host = $('#rosterPlayers');
  const roster = playerRosters[activeRosterTeam] || { players: [] };
  const players = roster.players || [];
  host.innerHTML = '';
  if (!activeRosterTeam) { host.innerHTML = '<p class="hint">Chọn hoặc tạo đội để nhập roster.</p>'; return; }
  $('#rosterCoach').value = roster.coach || '';
  $('#rosterFormation').value = roster.formation || '2-2';
  if (!players.length) { host.innerHTML = '<p class="hint">Chưa có cầu thủ. Thêm cầu thủ ở phía trên hoặc lưu từ đội hình thi đấu.</p>'; return; }
  players.forEach((player, index) => {
    const row = document.createElement('div'); row.className = 'roster-player';
    row.innerHTML = `<b>#${player.num || '-'}</b><span>${player.name}</span><button type="button" aria-label="Xóa ${player.name}">×</button>`;
    $('button', row).addEventListener('click', () => { playerRosters[activeRosterTeam].players.splice(index, 1); renderRosterPlayers(); });
    host.appendChild(row);
  });
}
function loadDatabaseTeamIntoSlot(team, teamName) {
  const roster = playerRosters[teamName];
  if (!roster) return;
  const players = roster.players || [];
  const data = {
    coach: roster.coach || '',
    formation: roster.formation || '2-2',
    starters: players.slice(0, 5),
    bench: players.slice(5)
  };
  patchState({ [`full${team}`]: teamName, [`short${team}`]: teamName.split(/\s+/).map(word => word[0]).join('').slice(0, 6).toUpperCase(), [`team${team}Data`]: data });
  toast(`${teamName} đã nạp vào ${team === 'A' ? 'đội nhà' : 'đội khách'}`);
}
function applyTeamData(team, state) {
  const form = $(`.lineup-form[data-team="${team}"]`);
  const focusedEditor = document.activeElement.closest('.lineup-form') === form
    && document.activeElement.matches('[data-coach], [data-player-name], [data-player-num], [data-bench-name], [data-bench-num]');
  if (focusedEditor) return;
  const data = state[`team${team}Data`] || { starters: [], bench: [] };
  const signature = JSON.stringify(data);
  if (signature === lastTeamData[team]) return;
  lastTeamData[team] = signature;
  $(`[data-coach="${team}"]`).value = data.coach || '';
  $(`[data-formation="${team}"]`).value = data.formation || '2-2';
  const starters = data.starters || [];
  $$('[data-player-num]', $(`[data-starters="${team}"]`)).forEach((input, i) => { input.value = starters[i]?.num || ''; });
  $$('[data-player-name]', $(`[data-starters="${team}"]`)).forEach((input, i) => { input.value = starters[i]?.name || ''; });
  const benchHost = $(`[data-bench="${team}"]`); benchHost.innerHTML = '';
  (data.bench || []).forEach(player => createBenchRow(team, player));
}
function playersForTeamSlot(team) {
  const data = currentState[`team${team}Data`] || {};
  const teamName = String(currentState[`full${team}`] || '').trim().toLowerCase();
  const rosterName = Object.keys(playerRosters).find(name => name.trim().toLowerCase() === teamName);
  const savedPlayers = rosterName ? (playerRosters[rosterName].players || []) : [];
  return [...savedPlayers, ...(data.starters || []), ...(data.bench || [])]
    .filter(player => player && player.name)
    .filter((player, index, list) => list.findIndex(item => item.name.trim().toLowerCase() === player.name.trim().toLowerCase()) === index);
}
function populatePlayerSelect(id, players, placeholder) {
  const select = $(`#${id}`); const previous = select.value;
  select.innerHTML = '';
  const blank = document.createElement('option'); blank.value = ''; blank.textContent = placeholder; select.appendChild(blank);
  players.forEach(player => {
    const option = document.createElement('option');
    option.value = player.name; option.textContent = player.num ? `#${player.num} ${player.name}` : player.name;
    select.appendChild(option);
  });
  select.value = players.some(player => player.name === previous) ? previous : '';
}
function refreshEventSelectors() {
  populatePlayerSelect('eventPlayer', playersForTeamSlot($('#goalTeam').value), 'Chọn cầu thủ ghi bàn');
  const subPlayers = playersForTeamSlot($('#subTeam').value);
  populatePlayerSelect('playerIn', subPlayers, 'Chọn cầu thủ vào');
  populatePlayerSelect('playerOut', subPlayers, 'Chọn cầu thủ ra');
  populatePlayerSelect('cardPlayer', playersForTeamSlot($('#cardTeam').value), 'Chọn cầu thủ nhận thẻ');
}
function updateEventTeamLabels() {
  ['goalTeam', 'subTeam', 'cardTeam'].forEach(id => {
    const select = $(`#${id}`);
    select.querySelector('[value="A"]').textContent = currentState.fullA || 'Đội nhà';
    select.querySelector('[value="B"]').textContent = currentState.fullB || 'Đội khách';
  });
}

['A', 'B'].forEach(createPlayerRows);
socket.on('connect', () => { $('#connectionText').textContent = 'Đã kết nối'; $('.connection').className = 'connection online'; });
socket.on('disconnect', () => { $('#connectionText').textContent = 'Mất kết nối'; $('.connection').className = 'connection offline'; });
socket.on('stateUpdated', state => {
  currentState = state;
  $('#scoreDisplayA').textContent = state.scoreA ?? 0; $('#scoreDisplayB').textContent = state.scoreB ?? 0;
  $('#clockDisplay').textContent = state.timeStr || '00:00';
  if (!$('#setClockMin').matches(':focus') && !$('#setClockSec').matches(':focus')) {
    const [minutes = '0', seconds = '0'] = (state.timeStr || '00:00').split(':');
    $('#setClockMin').value = Number(minutes); $('#setClockSec').value = Number(seconds);
  }
  $('#clockToggle').textContent = state.clockRunning ? 'Tạm dừng' : 'Bắt đầu';
  $('#shortA').value = state.shortA || ''; $('#shortB').value = state.shortB || '';
  $('#period').value = state.period || 'H1';
  if (document.activeElement !== $('#extraTime')) $('#extraTime').value = state.extraTime || 0;
  if (document.activeElement !== $('#matchNumber')) $('#matchNumber').value = state.matchNumber || 1;
  $('#bannerStatus').value = state.bannerStatus || '';
  if (document.activeElement !== $('#competitionTitle')) $('#competitionTitle').value = state.competitionTitle || '';
  $('#showCompetitionTitle').checked = !!state.showCompetitionTitle;
  $('#showScorebug').checked = !!state.showScorebug; $('#showHorizBar').checked = !!state.showHorizBar;
  $('#showLineup').checked = !!state.showLineup; $('#lineupTeam').value = state.lineupTeam || 'A';
  $('#showTeamNames').checked = state.showTeamNames !== false;
  $('#teamNameMode').value = state.teamNameMode || 'short';
  $$('[data-field]').forEach(input => { if (document.activeElement !== input) input.value = state[input.dataset.field] || (input.type === 'color' ? input.defaultValue : ''); });
  applyTeamData('A', state); applyTeamData('B', state);
  const nextSignature = JSON.stringify([state.fullA, state.fullB, state.teamAData, state.teamBData]);
  if (nextSignature !== eventOptionsSignature) {
    eventOptionsSignature = nextSignature;
    updateEventTeamLabels();
    refreshEventSelectors();
    refreshRosterTeamSelect();
  }
});

// Khóa nút cộng bàn trong lúc overlay đang chạy hiệu ứng GOAL (server gửi 'goalLock')
let goalLockTimer = null;
const goalAddButtons = () => [...$$('[data-score][data-delta="1"]'), $('#goalEvent')];
function setGoalLock(ms) {
  clearInterval(goalLockTimer);
  const until = Date.now() + ms;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    goalAddButtons().forEach(button => {
      button.dataset.label ??= button.textContent;
      button.disabled = left > 0;
      button.textContent = left > 0 ? `${button.dataset.label} (${left}s)` : button.dataset.label;
    });
    if (left <= 0) clearInterval(goalLockTimer);
  };
  tick(); goalLockTimer = setInterval(tick, 250);
}
socket.on('goalLock', ({ ms }) => setGoalLock(ms));
const goalLocked = () => goalAddButtons().some(button => button.disabled);

$$('[data-score]').forEach(button => button.addEventListener('click', () => {
  const team = button.dataset.score; const key = `score${team}`;
  const delta = Number(button.dataset.delta);
  if (delta > 0 && goalLocked()) return toast('Đợi hiệu ứng GOAL chạy xong');
  const nextScore = safeNumber((currentState[key] || 0) + delta);
  patchState({ [key]: nextScore });
  if (delta > 0) {
    const teamName = currentState[`full${team}`] || currentState[`short${team}`] || (team === 'A' ? 'Đội nhà' : 'Đội khách');
    socket.emit('triggerEvent', { type: 'GOAL', team, teamName, scorer: '', detail: '' });
    toast(`GOAL ${teamName} · ${nextScore}`);
  }
}));
$('#shortA').addEventListener('change', event => patchState({ shortA: event.target.value.trim().slice(0, 6) }));
$('#shortB').addEventListener('change', event => patchState({ shortB: event.target.value.trim().slice(0, 6) }));
$('#period').addEventListener('change', event => patchState({ period: event.target.value }));
$('#applyExtraTime').addEventListener('click', () => {
  const extraTime = safeNumber($('#extraTime').value, 0, 99);
  $('#extraTime').value = extraTime;
  patchState({ extraTime });
  toast(`Đã xác nhận +${extraTime}'`);
});
$('#matchNumber').addEventListener('change', event => {
  patchState({ matchNumber: safeNumber(event.target.value, 1, 9999) });
  setTimeout(loadGoalStats, 150);
});
$('#bannerStatus').addEventListener('change', event => patchState({ bannerStatus: event.target.value.trim().slice(0, 40) }));
$('#clockToggle').addEventListener('click', () => socket.emit('clockControl', { action: currentState.clockRunning ? 'pause' : 'start' }));
$('#clockReset').addEventListener('click', () => socket.emit('clockControl', { action: 'reset' }));
$('#setClock').addEventListener('click', () => {
  const minutes = safeNumber($('#setClockMin').value, 0, 999);
  const seconds = safeNumber($('#setClockSec').value, 0, 59);
  $('#setClockMin').value = minutes; $('#setClockSec').value = seconds;
  socket.emit('clockControl', { action: 'set', value: minutes * 60 + seconds });
  toast(`Đã đặt đồng hồ ${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`);
});
$$('[data-clock]').forEach(button => button.addEventListener('click', () => socket.emit('clockControl', { action: 'adjust', value: Number(button.dataset.clock) })));
[['showScorebug', 'showScorebug'], ['showHorizBar', 'showHorizBar'], ['showLineup', 'showLineup']].forEach(([id, key]) => {
  $(`#${id}`).addEventListener('change', event => patchState({ [key]: event.target.checked }));
});
$('#lineupTeam').addEventListener('change', event => patchState({ lineupTeam: event.target.value }));
$('#showTeamNames').addEventListener('change', event => patchState({ showTeamNames: event.target.checked }));
$('#teamNameMode').addEventListener('change', event => patchState({ teamNameMode: event.target.value }));
$('#competitionTitle').addEventListener('change', event => patchState({ competitionTitle: event.target.value.trim().slice(0, 50) }));
$('#showCompetitionTitle').addEventListener('change', event => patchState({ showCompetitionTitle: event.target.checked }));

$$('[data-field]').forEach(input => input.addEventListener('change', event => patchState({ [event.target.dataset.field]: event.target.value })));
$$('[data-logo]').forEach(input => input.addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try { patchState({ [`logo${event.target.dataset.logo}`]: await uploadImage(file) }); toast('Logo đội đã cập nhật'); }
  catch (error) { toast(error.message); } finally { event.target.value = ''; }
}));
$$('[data-clear-logo]').forEach(button => button.addEventListener('click', () => patchState({ [`logo${button.dataset.clearLogo}`]: '' })));
$('#sponsorFile').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try { patchState({ sponsorUrl: await uploadImage(file) }); toast('Logo tài trợ đã cập nhật'); }
  catch (error) { toast(error.message); } finally { event.target.value = ''; }
});
$('#clearSponsor').addEventListener('click', () => patchState({ sponsorUrl: '' }));
$('#competitionLogoFile').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try { patchState({ competitionLogo: await uploadImage(file) }); toast('Logo giải đấu đã cập nhật'); }
  catch (error) { toast(error.message); } finally { event.target.value = ''; }
});
$('#clearCompetitionLogo').addEventListener('click', () => patchState({ competitionLogo: '' }));

$('#rosterTeam').addEventListener('change', event => { activeRosterTeam = event.target.value; renderRosterPlayers(); });
$('#createRosterTeam').addEventListener('click', () => {
  const name = $('#newRosterTeam').value.trim();
  if (!name) return toast('Nhập tên đội cần tạo roster');
  const existing = Object.keys(playerRosters).find(team => team.toLowerCase() === name.toLowerCase());
  activeRosterTeam = existing || name;
  playerRosters[activeRosterTeam] ||= { coach: '', formation: '2-2', players: [] };
  $('#newRosterTeam').value = '';
  refreshRosterTeamSelect();
});
$('#addRosterPlayer').addEventListener('click', () => {
  const name = $('#rosterPlayerName').value.trim(); const num = $('#rosterPlayerNum').value.trim();
  if (!activeRosterTeam) return toast('Chọn hoặc tạo đội trước');
  if (!name) return toast('Nhập tên cầu thủ');
  const players = (playerRosters[activeRosterTeam] ||= { coach: '', formation: '2-2', players: [] }).players;
  if (players.some(player => player.name.toLowerCase() === name.toLowerCase())) return toast('Cầu thủ này đã có trong roster');
  players.push({ num, name });
  $('#rosterPlayerName').value = ''; $('#rosterPlayerNum').value = '';
  renderRosterPlayers();
});
$('#saveRosterDatabase').addEventListener('click', async () => {
  if (!activeRosterTeam) return toast('Chọn hoặc tạo đội trước khi lưu');
  playerRosters[activeRosterTeam].coach = $('#rosterCoach').value.trim();
  playerRosters[activeRosterTeam].formation = $('#rosterFormation').value;
  try {
    const response = await fetch('/players', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ teams: playerRosters }) });
    if (!response.ok) throw new Error('Không lưu được roster');
    eventOptionsSignature = '';
    refreshEventSelectors(); toast('Đã lưu database roster');
  } catch (error) { toast(error.message); }
});

$$('[data-lineup-team]').forEach(select => select.addEventListener('change', event => {
  if (event.target.value) loadDatabaseTeamIntoSlot(event.target.dataset.lineupTeam, event.target.value);
}));
$$('[data-formation]').forEach(select => select.addEventListener('change', event => {
  const team = event.target.dataset.formation;
  patchState({ [`team${team}Data`]: { ...(currentState[`team${team}Data`] || {}), formation: event.target.value } });
}));
$$('[data-add-bench]').forEach(button => button.addEventListener('click', () => createBenchRow(button.dataset.addBench)));
$('#saveLineups').addEventListener('click', () => {
  const patch = collectAllTeamData();
  patchState(patch); toast('Đội hình đã cập nhật');
});
function collectAllTeamData() {
  const patch = {};
  ['A', 'B'].forEach(team => {
    const starters = $$('[data-player-name]', $(`[data-starters="${team}"]`)).map((input, i) => ({
      num: $$('[data-player-num]', $(`[data-starters="${team}"]`))[i].value.trim(), name: input.value.trim()
    }));
    const bench = $$('.player-row', $(`[data-bench="${team}"]`)).map(row => ({ num: $('[data-bench-num]', row).value.trim(), name: $('[data-bench-name]', row).value.trim() })).filter(player => player.name);
    patch[`team${team}Data`] = { coach: $(`[data-coach="${team}"]`).value.trim(), formation: $(`[data-formation="${team}"]`).value, starters: starters.filter(player => player.name), bench };
  });
  return patch;
}
function selectedTeam() {
  const key = $('#goalTeam').value;
  return { key, name: currentState[`full${key}`] || (key === 'A' ? 'Đội nhà' : 'Đội khách') };
}
$('#goalTeam').addEventListener('change', () => populatePlayerSelect('eventPlayer', playersForTeamSlot($('#goalTeam').value), 'Chọn cầu thủ ghi bàn'));
$('#subTeam').addEventListener('change', () => {
  const players = playersForTeamSlot($('#subTeam').value);
  populatePlayerSelect('playerIn', players, 'Chọn cầu thủ vào');
  populatePlayerSelect('playerOut', players, 'Chọn cầu thủ ra');
});
$('#cardTeam').addEventListener('change', () => populatePlayerSelect('cardPlayer', playersForTeamSlot($('#cardTeam').value), 'Chọn cầu thủ nhận thẻ'));
$('#goalEvent').addEventListener('click', () => {
  const { key, name } = selectedTeam(); const scorer = $('#eventPlayer').value.trim();
  if (goalLocked()) return toast('Đợi hiệu ứng GOAL chạy xong');
  if (!scorer) return toast('Chọn cầu thủ ghi bàn từ roster của đội');
  const scoreKey = `score${key}`;
  patchState({ [scoreKey]: safeNumber((currentState[scoreKey] || 0) + 1) });
  socket.emit('triggerEvent', { type: 'GOAL', team: key, teamName: name, scorer, detail: $('#goalDetail').value.trim() });
  $('#eventPlayer').value = ''; $('#goalDetail').value = '';
  setTimeout(loadGoalStats, 150);
  toast(`Ghi bàn cho ${name}; đã cộng tỉ số`);
});
$('#subEvent').addEventListener('click', () => {
  const key = $('#subTeam').value;
  const name = currentState[`full${key}`] || (key === 'A' ? 'Đội nhà' : 'Đội khách');
  const playerIn = $('#playerIn').value.trim(); const playerOut = $('#playerOut').value.trim();
  if (!playerIn || !playerOut) return toast('Nhập đủ cầu thủ vào và rời sân');
  const dataKey = `team${key}Data`;
  const teamData = currentState[dataKey] || { coach: '', starters: [], bench: [] };
  const starters = [...(teamData.starters || [])]; const bench = [...(teamData.bench || [])];
  const outIndex = starters.findIndex(player => player.name?.toLowerCase() === playerOut.toLowerCase());
  const inIndex = bench.findIndex(player => player.name?.toLowerCase() === playerIn.toLowerCase());
  if (outIndex >= 0 && inIndex >= 0) {
    [starters[outIndex], bench[inIndex]] = [bench[inIndex], starters[outIndex]];
    patchState({ [dataKey]: { ...teamData, starters, bench } });
  }
  socket.emit('triggerEvent', { type: 'SUB', team: key, teamName: name, playerIn, playerOut });
  $('#playerIn').value = ''; $('#playerOut').value = ''; toast('Đã phát bảng thay người');
});
$('#cardEvent').addEventListener('click', () => {
  const key = $('#cardTeam').value;
  const name = currentState[`full${key}`] || (key === 'A' ? 'Đội nhà' : 'Đội khách');
  const player = $('#cardPlayer').value.trim();
  if (!player) return toast('Chọn cầu thủ nhận thẻ');
  socket.emit('triggerEvent', { type: 'CARD', team: key, teamName: name, cardType: $('#cardType').value, player });
  $('#cardPlayer').value = ''; toast('Đã phát bảng thẻ phạt');
});
$('#officialEvent').addEventListener('click', () => {
  const type = $('#officialType').value;
  const preset = $('#varPreset').value;
  const detail = type === 'VAR' && preset !== 'CUSTOM' ? preset : $('#officialDetail').value.trim();
  if (!detail) return toast('Nhập nội dung thông báo');
  socket.emit('triggerEvent', type === 'VAR' ? { type, detail } : { type, title: 'MATCH OFFICIALS', detail });
  $('#officialDetail').value = ''; toast('Đã phát thông báo');
});
$('#replayEvent').addEventListener('click', () => {
  const { key, name } = selectedTeam();
  socket.emit('triggerEvent', { type: 'REPLAY', team: key, teamName: name, logoUrl: currentState[`logo${key}`] || '', detail: 'Pha bóng vừa diễn ra', duration: 8000 });
  toast('Đã hiện replay graphic kèm logo đội');
});
$('#refreshGoalStats').addEventListener('click', loadGoalStats);
$('#refreshMatches').addEventListener('click', loadMatchHistory);
socket.on('matchArchived', ({ matchNumber }) => { toast(`Đã lưu kết quả trận ${matchNumber}`); loadMatchHistory(); });
$('#clearGoalStats').addEventListener('click', async () => {
  if (!confirm('Xóa toàn bộ lịch sử bàn thắng và thống kê trận hiện tại? Thao tác này không thể hoàn tác.')) return;
  try {
    const response = await fetch('/goal-stats/clear', { method: 'POST' });
    if (!response.ok) throw new Error('Không xóa được thống kê');
    await loadGoalStats();
    toast('Đã xóa toàn bộ thống kê ghi bàn');
  } catch (error) { toast(error.message); }
});
$('#resetAll').addEventListener('click', () => {
  if (confirm('Bắt đầu trận mới? Tỉ số và đồng hồ sẽ về 0 (đội, logo, đội hình được giữ nguyên).')) {
    socket.emit('resetAll');
    setTimeout(loadGoalStats, 150);
  }
});

$('#savePreset').addEventListener('click', async () => {
  const form = $('.team-form[data-team="A"]');
  const team = { fullName: $('[data-field="fullA"]', form).value.trim(), short: $('#shortA').value.trim(), kit: $('[data-field="kitA"]', form).value, kit2: currentState.kit2A || '', logo: currentState.logoA || '', data: currentState.teamAData || { coach: '', starters: [], bench: [] } };
  if (!team.fullName) return toast('Nhập tên đội trước khi lưu');
  try {
    const response = await fetch('/presets'); const body = await response.json(); body.teams ||= []; body.teams.push(team);
    await fetch('/presets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    updatePresets(body.teams); toast('Đã lưu preset đội nhà');
  } catch { toast('Không lưu được preset'); }
});
$$('[data-preset]').forEach(select => select.addEventListener('change', event => {
  const team = event.target._items?.[Number(event.target.value)]; if (!team) return;
  const k = event.target.dataset.preset;
  const patch = { [`full${k}`]: team.fullName || team.fullA || '', [`short${k}`]: team.short || team.shortA || '',
    [`kit${k}`]: team.kit || team.kitA || (k === 'A' ? '#00d2ff' : '#ff2882'), [`kit2${k}`]: team.kit2 || team.kit2A || '',
    [`logo${k}`]: team.logo || team.logoA || '', [`team${k}Data`]: team.data || team.teamAData || { coach: '', starters: [], bench: [] } };
  patchState(patch); toast(`Đã nạp ${patch[`full${k}`]} vào ${k === 'A' ? 'đội nhà' : 'đội khách'}`);
  event.target.value = '';
}));
loadPresets();
loadGoalStats();
loadPlayerRosters();
loadMatchHistory();
