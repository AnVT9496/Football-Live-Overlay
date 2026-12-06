# Football OBS Broadcast System

Simple live football score and graphics controller for OBS Browser Source.

## Run

```bash
npm install
npm start
```

Open the controller at <http://localhost:3000/controller.html>.

In OBS, add a **Browser Source** with this URL:

```text
http://localhost:3000/overlay.html
```

Set the Browser Source size to **1920 × 1080**. Keep the overlay page open while streaming.

## Basic use

1. Enter the two team names and short names in the controller.
2. Set the match clock and period, then press **Bắt đầu**.
3. Use **+** to add a goal and show the GOAL animation. Use **−** to correct the score without an animation.
4. Turn on the horizontal score bar or lineup from the **Hiển thị** section when needed.
5. Use the Live Moments forms for goals, substitutions, cards, VAR, referee notices, and replay graphics.

## Team and player data

Create a team in the **Player Database** section, add its coach and players, then press **Lưu roster**. The database team selector edits a saved team. The separate selectors in **Đội hình & ban huấn luyện** load a saved team as the home or away team for the current match.

Roster data is stored locally in `data/players.json`. Each team name is a key under `teams`; team details include its coach, default formation, and players:

```json
{
  "teams": {
    "Team A": {
      "coach": "Coach name",
      "formation": "2-2",
      "players": [
        { "num": "10", "name": "Player One" },
        { "num": "7", "name": "Player Two" }
      ]
    },
    "Team B": { "coach": "", "formation": "3-1", "players": [] }
  }
}
```

Available five-a-side formations describe outfield players only; the goalkeeper is placed separately. The controller supports `2-2`, `1-2-1`, and `3-1`.

Local rosters, presets, goal history, and uploaded media are ignored by Git. Keep a backup of `data/players.json` and `data/goal-stats.json` if you need to preserve them.

Goal history is stored in `data/goal-stats.json`. When you press **Trận mới**, the finished match (final score, teams, lineups, and every goal, card and substitution) is saved to `data/matches.json` and listed in the controller's **Kết quả các trận đã đấu** panel. Back up the `data` folder to keep rosters and match records.

All JSON files are written atomically (via a temporary file) with a `.bak` copy of the previous version; if a file is corrupted, the server falls back to the backup on startup.
