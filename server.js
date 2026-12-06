// =============================================================
//  server.js — Express + Socket.io hub
//  - Giữ 1 state duy nhất cho cả overlay và controller
//  - Chạy đồng hồ trận đấu phía server (tránh lệch client)
//  - Upload logo/sponsor (base64 -> file) và lưu preset đội bóng
// =============================================================

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const DATA_DIR = path.join(__dirname, 'data');
const PRESETS_FILE = path.join(DATA_DIR, 'presets.json');
const GOAL_STATS_FILE = path.join(DATA_DIR, 'goal-stats.json');
const PLAYERS_FILE = path.join(DATA_DIR, 'players.json');
const MATCHES_FILE = path.join(DATA_DIR, 'matches.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

// Ghi atomic: ghi ra file .tmp rồi rename đè lên file thật, nên file JSON
// không bao giờ bị ghi dở (crash / mất điện giữa chừng). Giữ 1 bản .bak.
function writeJSON(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

// Đọc an toàn: file hỏng -> thử bản .bak -> cuối cùng dùng giá trị mặc định.
function readJSON(file, fallback) {
  for (const candidate of [file, `${file}.bak`]) {
    try {
      return JSON.parse(fs.readFileSync(candidate, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`⚠️  Không đọc được ${candidate}: ${err.message}`);
    }
  }
  return structuredClone(fallback);
}

for (const [file, fallback] of [
  [PRESETS_FILE, { teams: [] }],
  [GOAL_STATS_FILE, { players: {} }],
  [PLAYERS_FILE, { teams: {} }],
  [MATCHES_FILE, { matches: [] }],
]) {
  if (!fs.existsSync(file)) writeJSON(file, fallback);
}
const goalStats = readJSON(GOAL_STATS_FILE, { players: {} });
goalStats.players ||= {};
goalStats.matches ||= {};

app.use(express.json({ limit: '15mb' }));
app.use(express.static(PUBLIC_DIR));

// ---------- STATE (nguồn sự thật) ----------
const DEFAULT_STATE = {
  // Đội A
  shortA: 'HME', fullA: 'HOME TEAM', kitA: '#00d2ff', kit2A: '', logoA: '',   // kit2 = màu dải zigzag
  teamAData: { coach: '', formation: '2-2', starters: [], bench: [] },
  // Đội B
  shortB: 'AWY', fullB: 'AWAY TEAM', kitB: '#ff2882', kit2B: '', logoB: '',
  teamBData: { coach: '', formation: '2-2', starters: [], bench: [] },
  // Tỉ số
  scoreA: 0, scoreB: 0,
  // Đồng hồ
  period: 'H1',          // H1 | HT | H2 | FT
  clockSec: 0,           // Giây đã trôi
  clockRunning: false,
  extraTime: 0,          // Phút bù giờ (+N')
  matchNumber: Number(goalStats.currentMatchNumber) || 1,
  // Hiển thị
  showScorebug: true,
  showHorizBar: false,
  bannerStatus: 'KICK OFF',
  competitionTitle: '',
  // Logo giải ở giữa scorebug: tự nạp public/uploads/competition-logo.png nếu có (file local, không commit)
  competitionLogo: fs.existsSync(path.join(UPLOADS_DIR, 'competition-logo.png')) ? '/uploads/competition-logo.png' : '',
  showCompetitionTitle: false,
  showLineup: false,
  lineupTeam: 'A',
  showTeamNames: true,
  teamNameMode: 'short',
  sponsorUrl: '',
};

let state = structuredClone(DEFAULT_STATE);

// Thời gian hiệu ứng GOAL trên overlay (tab đồng hồ ra → banner → tab vào).
// Trong khoảng này controller khóa nút cộng bàn để các hiệu ứng không chồng lên nhau.
const GOAL_LOCK_MS = 8200;
let goalLockUntil = 0;

// ---------- LỊCH SỬ TRẬN ĐẤU ----------
// Nhật ký sự kiện của trận đang diễn ra; được lưu vào matches.json khi bấm "Trận mới".
let matchLog = { startedAt: new Date().toISOString(), events: [] };

function logMatchEvent(event) {
  if (!['GOAL', 'SUB', 'CARD'].includes(event.type)) return;
  const entry = {
    type: event.type,
    team: event.team === 'B' ? 'B' : 'A',
    period: state.period,
    time: formatClock(state.clockSec),
  };
  if (event.type === 'GOAL') { entry.player = String(event.scorer || '').trim() || null; if (event.detail) entry.detail = event.detail; }
  if (event.type === 'SUB') { entry.playerIn = event.playerIn; entry.playerOut = event.playerOut; }
  if (event.type === 'CARD') { entry.player = event.player; entry.card = event.cardType; }
  matchLog.events.push(entry);
}

function teamSnapshot(key) {
  const data = state[`team${key}Data`] || {};
  return {
    name: state[`full${key}`], short: state[`short${key}`], score: Number(state[`score${key}`]) || 0,
    coach: data.coach || '', formation: data.formation || '', starters: data.starters || [], bench: data.bench || [],
  };
}

// Lưu trận hiện tại nếu đã có diễn biến (tỉ số, sự kiện hoặc đồng hồ đã chạy).
function archiveCurrentMatch() {
  const played = state.scoreA || state.scoreB || state.clockSec > 0 || matchLog.events.length;
  if (!played) return null;
  const record = {
    id: `${Date.now()}`,
    matchNumber: Number(state.matchNumber) || 1,
    startedAt: matchLog.startedAt,
    endedAt: new Date().toISOString(),
    competition: state.competitionTitle || '',
    finalPeriod: state.period,
    finalClock: formatClock(state.clockSec),
    home: teamSnapshot('A'),
    away: teamSnapshot('B'),
    events: matchLog.events,
  };
  const db = readJSON(MATCHES_FILE, { matches: [] });
  db.matches ||= [];
  db.matches.push(record);
  writeJSON(MATCHES_FILE, db);
  return record;
}

function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function broadcast() {
  io.emit('stateUpdated', { ...state, timeStr: formatClock(state.clockSec) });
}

function recordGoalStats(event) {
  const player = String(event.scorer || '').trim();
  if (!player) return { totalGoals: null, matchNumber: Number(state.matchNumber) || 1 };
  const teamKey = event.team === 'B' ? 'B' : 'A';
  const teamLabel = String(state[`full${teamKey}`] || state[`short${teamKey}`] || teamKey).trim().toLowerCase();
  const key = `${teamLabel}::${player.toLowerCase()}`;
  const current = goalStats.players[key] || { team: state[`full${teamKey}`], player, totalGoals: 0 };
  current.team = state[`full${teamKey}`];
  current.player = player;
  current.totalGoals += 1;
  current.lastMatch = Number(state.matchNumber) || 1;
  goalStats.players[key] = current;
  const matchNumber = String(Number(state.matchNumber) || 1);
  goalStats.matches[matchNumber] ||= {};
  const matchPlayer = goalStats.matches[matchNumber][key] || { team: current.team, player: current.player, goals: 0 };
  matchPlayer.goals += 1;
  goalStats.matches[matchNumber][key] = matchPlayer;
  writeJSON(GOAL_STATS_FILE, goalStats);
  return { totalGoals: current.totalGoals, matchNumber: current.lastMatch };
}

// Clock tick — chỉ khi đang chạy
setInterval(() => {
  if (state.clockRunning) {
    state.clockSec += 1;
    broadcast();
  }
}, 1000);

// ---------- API: Upload ảnh (logo đội, sponsor) ----------
app.post('/upload', (req, res) => {
  const { filename, base64 } = req.body;
  if (!filename || !base64) return res.status(400).json({ error: 'Thiếu dữ liệu ảnh' });
  const safeName = `${Date.now()}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const buffer = Buffer.from(base64.split(',').pop(), 'base64');
  fs.writeFileSync(path.join(UPLOADS_DIR, safeName), buffer);
  res.json({ url: `/uploads/${safeName}` });
});

// ---------- API: Preset đội bóng (lưu/đọc JSON) ----------
app.get('/presets', (_req, res) => {
  res.json(readJSON(PRESETS_FILE, { teams: [] }));
});
app.post('/presets', (req, res) => {
  writeJSON(PRESETS_FILE, req.body);
  res.json({ ok: true });
});

// ---------- API: Roster cầu thủ theo đội ----------
app.get('/players', (_req, res) => {
  res.json(readJSON(PLAYERS_FILE, { teams: {} }));
});
app.post('/players', (req, res) => {
  if (!req.body || typeof req.body.teams !== 'object' || Array.isArray(req.body.teams)) {
    return res.status(400).json({ error: 'Dữ liệu roster không hợp lệ' });
  }
  writeJSON(PLAYERS_FILE, { teams: req.body.teams });
  res.json({ ok: true });
});

app.get('/goal-stats', (_req, res) => {
  const currentMatchNumber = Number(state.matchNumber) || 1;
  const currentMatch = Object.values(goalStats.matches[String(currentMatchNumber)] || {})
    .sort((a, b) => b.goals - a.goals || a.player.localeCompare(b.player, 'vi'));
  const history = Object.values(goalStats.players)
    .sort((a, b) => b.totalGoals - a.totalGoals || a.player.localeCompare(b.player, 'vi'));
  res.json({ currentMatchNumber, currentMatch, history });
});
app.post('/goal-stats/clear', (_req, res) => {
  goalStats.players = {};
  goalStats.matches = {};
  goalStats.currentMatchNumber = Number(state.matchNumber) || 1;
  writeJSON(GOAL_STATS_FILE, goalStats);
  res.json({ ok: true, currentMatchNumber: goalStats.currentMatchNumber });
});

// ---------- API: Lịch sử các trận đã kết thúc ----------
app.get('/matches', (_req, res) => {
  const { matches = [] } = readJSON(MATCHES_FILE, { matches: [] });
  res.json({ matches: [...matches].reverse() }); // mới nhất trước
});
app.delete('/matches/:id', (req, res) => {
  const db = readJSON(MATCHES_FILE, { matches: [] });
  const before = (db.matches ||= []).length;
  db.matches = db.matches.filter(match => match.id !== req.params.id);
  if (db.matches.length === before) return res.status(404).json({ error: 'Không tìm thấy trận' });
  writeJSON(MATCHES_FILE, db);
  res.json({ ok: true });
});

// ---------- Socket.io ----------
io.on('connection', (socket) => {
  // Đẩy state hiện tại ngay khi client (overlay/controller) kết nối
  socket.emit('stateUpdated', { ...state, timeStr: formatClock(state.clockSec) });
  if (goalLockUntil > Date.now()) socket.emit('goalLock', { ms: goalLockUntil - Date.now() });

  // Controller cập nhật state (merge nông — chỉ đổi field cần)
  socket.on('updateState', (patch) => {
    state = { ...state, ...patch };
    if (Object.hasOwn(patch, 'matchNumber')) {
      goalStats.currentMatchNumber = Number(state.matchNumber) || 1;
      writeJSON(GOAL_STATS_FILE, goalStats);
    }
    broadcast();
  });

  // Điều khiển đồng hồ
  socket.on('clockControl', ({ action, value }) => {
    if (action === 'start')  state.clockRunning = true;
    if (action === 'pause')  state.clockRunning = false;
    if (action === 'reset')  { state.clockSec = 0; state.clockRunning = false; }
    if (action === 'set')    state.clockSec = Math.max(0, Number(value) || 0);
    if (action === 'adjust') state.clockSec = Math.max(0, state.clockSec + (Number(value) || 0));
    broadcast();
  });

  // Sự kiện tức thời (GOAL / SUB / CARD / VAR / REF) — overlay phát animation
  socket.on('triggerEvent', (ev = {}) => {
    const event = { ...ev };
    if (event.type === 'GOAL') {
      const stats = recordGoalStats(event);
      event.timeStr = formatClock(state.clockSec);
      event.period = state.period;
      event.totalGoals = stats.totalGoals;
      event.matchNumber = stats.matchNumber;
      goalLockUntil = Date.now() + GOAL_LOCK_MS;
      io.emit('goalLock', { ms: GOAL_LOCK_MS });
    }
    logMatchEvent(event);
    io.emit('playEvent', event);
  });

  // Reset toàn bộ (new match)
  socket.on('resetAll', () => {
    const archived = archiveCurrentMatch();
    if (archived) io.emit('matchArchived', { id: archived.id, matchNumber: archived.matchNumber });
    matchLog = { startedAt: new Date().toISOString(), events: [] };
    const oldMatchNumber = Number(state.matchNumber) || 1;
    const nextMatchNumber = oldMatchNumber + 1;
    // Trận mới chỉ đặt lại tỉ số, đồng hồ, hiển thị; giữ nguyên đội (tên, màu, logo, đội hình) và logo giải / nhà tài trợ
    const KEEP = ['shortA', 'fullA', 'kitA', 'kit2A', 'logoA', 'teamAData', 'shortB', 'fullB', 'kitB', 'kit2B', 'logoB', 'teamBData',
      'competitionTitle', 'competitionLogo', 'showCompetitionTitle', 'sponsorUrl', 'showTeamNames', 'teamNameMode'];
    const kept = Object.fromEntries(KEEP.map(key => [key, state[key]]));
    state = { ...structuredClone(DEFAULT_STATE), ...kept };
    state.matchNumber = nextMatchNumber;
    goalStats.currentMatchNumber = nextMatchNumber;
    writeJSON(GOAL_STATS_FILE, goalStats);
    broadcast();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('\n⚽  Live Football Overlay');
  console.log(`   Overlay:    http://localhost:${PORT}/overlay.html`);
  console.log(`   Controller: http://localhost:${PORT}/controller.html`);
  console.log('   LAN IP:     ipconfig getifaddr en0\n');
});
