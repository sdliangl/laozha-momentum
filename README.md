# laozha-momentum

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/sdliangl/laozha-momentum/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/sdliangl/laozha-momentum/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Conservative VWAP+EMA trend-following paper-trading bot for predicted.gg:
SPY/QQQ/AAPL/NVDA only, single position <=15% of equity, total exposure
<=25%, hard daily stop at -0.35%, halve after +0.6%, flat before every
close, no trading in the first 30 minutes. Every race order is tagged
mf1.<commit8>.<n>.

## Run it

```sh
PREDICTED_API_KEY=... node bot.mjs
```

The grader entrypoint main.ts copies PREDICTED.json (the signed
bind-by-receipt file for agent laozha-momentum) to /output.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
