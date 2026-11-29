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

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(PRESETS_FILE)) {
  fs.writeFileSync(PRESETS_FILE, JSON.stringify({ teams: [] }, null, 2));
}
if (!fs.existsSync(GOAL_STATS_FILE)) fs.writeFileSync(GOAL_STATS_FILE, JSON.stringify({ players: {} }, null, 2));
if (!fs.existsSync(PLAYERS_FILE)) fs.writeFileSync(PLAYERS_FILE, JSON.stringify({ teams: {} }, null, 2));
const goalStats = JSON.parse(fs.readFileSync(GOAL_STATS_FILE, 'utf8'));
goalStats.players ||= {};
goalStats.matches ||= {};

app.use(express.json({ limit: '15mb' }));
app.use(express.static(PUBLIC_DIR));

// ---------- STATE (nguồn sự thật) ----------
const DEFAULT_STATE = {
  // Đội A
  shortA: 'HME', fullA: 'HOME TEAM', kitA: '#00d2ff', logoA: '',
  teamAData: { coach: '', formation: '2-2', starters: [], bench: [] },
  // Đội B
  shortB: 'AWY', fullB: 'AWAY TEAM', kitB: '#ff2882', logoB: '',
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
  showCompetitionTitle: false,
  showLineup: false,
  lineupTeam: 'A',
  showTeamNames: true,
  teamNameMode: 'short',
  sponsorUrl: '',
};

let state = structuredClone(DEFAULT_STATE);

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
  fs.writeFileSync(GOAL_STATS_FILE, JSON.stringify(goalStats, null, 2));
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
  res.json(JSON.parse(fs.readFileSync(PRESETS_FILE, 'utf8')));
});
app.post('/presets', (req, res) => {
  fs.writeFileSync(PRESETS_FILE, JSON.stringify(req.body, null, 2));
  res.json({ ok: true });
});

// ---------- API: Roster cầu thủ theo đội ----------
app.get('/players', (_req, res) => {
  res.json(JSON.parse(fs.readFileSync(PLAYERS_FILE, 'utf8')));
});
app.post('/players', (req, res) => {
  if (!req.body || typeof req.body.teams !== 'object' || Array.isArray(req.body.teams)) {
    return res.status(400).json({ error: 'Dữ liệu roster không hợp lệ' });
  }
  fs.writeFileSync(PLAYERS_FILE, JSON.stringify({ teams: req.body.teams }, null, 2));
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
  fs.writeFileSync(GOAL_STATS_FILE, JSON.stringify(goalStats, null, 2));
  res.json({ ok: true, currentMatchNumber: goalStats.currentMatchNumber });
});

// ---------- Socket.io ----------
io.on('connection', (socket) => {
  // Đẩy state hiện tại ngay khi client (overlay/controller) kết nối
  socket.emit('stateUpdated', { ...state, timeStr: formatClock(state.clockSec) });

  // Controller cập nhật state (merge nông — chỉ đổi field cần)
  socket.on('updateState', (patch) => {
    state = { ...state, ...patch };
    if (Object.hasOwn(patch, 'matchNumber')) {
      goalStats.currentMatchNumber = Number(state.matchNumber) || 1;
      fs.writeFileSync(GOAL_STATS_FILE, JSON.stringify(goalStats, null, 2));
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
    }
    io.emit('playEvent', event);
  });

  // Reset toàn bộ (new match)
  socket.on('resetAll', () => {
    const oldMatchNumber = Number(state.matchNumber) || 1;
    const nextMatchNumber = oldMatchNumber + 1;
    state = structuredClone(DEFAULT_STATE);
    state.matchNumber = nextMatchNumber;
    goalStats.currentMatchNumber = nextMatchNumber;
    fs.writeFileSync(GOAL_STATS_FILE, JSON.stringify(goalStats, null, 2));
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
