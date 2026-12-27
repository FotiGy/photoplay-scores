# Shared high scores: the server

A Cloudflare Worker with one small database. It fits the free plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/FotiGy/PeepeeBox/tree/shared-scores/scores-server)

1. Press the button and sign in to Cloudflare (or make a free account).
2. When it is done, open the address it shows and press **Make a group**.
3. The page that opens is your leaderboard. Copy its link and paste it in PeepeeBox:
   - iPhone and iPad: **Scores**, in the list of images
   - Android: the menu of the Machine Manager, **Shared scores**
   - Windows and macOS: **Tools > Shared scores**
4. Send the same link to the people you play against.

Whoever has the link can see and add scores; there are no accounts. What is stored: the
game, the score, the name typed on the cabinet, the day and the cabinet's language.

By hand: `npm install && npx wrangler deploy`. To try it here: `npx wrangler dev`.
