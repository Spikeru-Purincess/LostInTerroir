# Lost in Terroir 🍷

A live map quiz for wine nights. Teams join on their phones, read the question, and drop a pin on a world map before the timer runs out (60 seconds by default). Every team scores up to 1000 points per round depending on how close the pin is (about 900 at 100 km, 600 at 500 km, 370 at 1000 km). After three rounds everyone sees the final leaderboard.

## Pages

- **Players:** `/` on any phone. Enter a team name and wait for the round to start.
- **Moderator:** `/host` on a laptop. Log in with the moderator password.

## Running a quiz

1. Open `/host`, go to **Questions**, write each question and the answer, then click **Set location** and click the correct spot on the map (or search for the place). Click **Save questions**.
2. Share the player link. Teams show up under **Run the game** as they join.
3. Click **Start round 1**. Players have 60 seconds by default. While a round runs you can add or remove time with **+15 s**, **+30 s** and **−15 s**, or end it with **End round now**. Change **Seconds per round** to set the length of the next rounds.
4. After each round the correct spot is shown on every phone, and your laptop shows every pin with a ranked list.
5. After the last round, click **Show final results to everyone**.

**Restart game** keeps the teams and sets scores to 0. **New game** removes all teams.

## Settings

| Environment variable | Default | What it does |
| --- | --- | --- |
| `MOD_PASSWORD` | `vin` | Password for the moderator page |
| `ROUND_SECONDS` | `60` | Default seconds per round (the moderator can change it in the game) |
| `POINTS_SCALE_KM` | `1000` | Smaller makes scoring stricter (points drop faster with distance) |
| `PORT` | `3000` | Port the server listens on |

## Run it on your own computer

```bash
npm install
npm start
```

Then open http://localhost:3000 and http://localhost:3000/host.

## Hosting

The repository includes `render.yaml` for [Render](https://render.com)'s free plan. Create a new Blueprint from this repository and set `MOD_PASSWORD`.

The free plan sleeps after about 15 minutes without visitors and forgets the game when it does. Open the moderator page a minute before the quiz to wake it. Your saved questions come back automatically from the laptop you saved them on.

Map styles (chosen on the moderator page): OpenStreetMap (default), Esri Topographic, Esri Satellite, OpenTopoMap terrain, Esri National Geographic, a vintage atlas look (National Geographic with a sepia filter) and Esri Light Gray. If a style can't load, the map falls back to OpenStreetMap.
