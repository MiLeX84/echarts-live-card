# Fork notes — echarts-live-card

Fork of [rsr5/lovelace-echarts-raw-card](https://github.com/rsr5/lovelace-echarts-raw-card)
(MIT, © Robin Ridler), forked at upstream v1.0.5 (commit `0d6d8f6`).

## What differs from upstream

| Area | Change | Where |
| --- | --- | --- |
| Name | Element `echarts-live-card`, build `dist/echarts-live-card.js`, card picker "ECharts Live Card" | `src/echarts-raw-card.ts` (`CARD_TAG`), `src/index.ts`, `vite.config.ts`, `hacs.json`, `package.json` |
| Loading overlay | Hidden unless `show_loading: true` | `render()` |
| Detach | Chart kept on `disconnectedCallback`, disposed after 10 min detached (`keep_chart_on_detach`) | `disconnectedCallback`, `connectedCallback` |
| Snapshot | Last resolved option saved to `localStorage`, redrawn without animation before fresh data (`cache_last_chart`, `cache_key`) | `src/card/last-option-cache.ts`, `_restoreLastOption`, `_applyOptionAsync` |
| Refresh | `replaceMerge: ["series"]` once the instance shows the current config (`update_mode`) | `_applyOptionAsync` |
| Tooltip | Open tooltip re-shown at the same pointer position after a merge refresh (`keep_tooltip`, upstream issue #2) | `_wireChart`, `_applyOptionAsync` |
| Touch | `touch_emphasis: hold \| off \| default` | `src/card/interaction.ts`, `_wireHoldEmphasis` |
| Sampling | `sample.round` rounds after averaging | `src/history/downsample.ts` (`roundPoints`), `src/history/fetch.ts` |
| Cache | `cache_max_kb`, `cache_storage: local \| session` | `src/card/interaction.ts`, `src/card/last-option-cache.ts` |
| Styling | `live-style-card` wrapper (any card) + `frameless` / `variables` on the chart card: CSS custom properties only; wrapper variables and its `bar` overlay can be Jinja templates (one `render_template` subscription per card, only while on screen) | `src/style-card.ts`, `src/card/style-vars.ts`, `src/card/style-templates.ts` |
| Windy | `windy-live-card`: Windy embed map with lock and reset buttons; URL built from config | `src/windy-card.ts`, `src/card/windy-url.ts` |
| Met Éireann | `met-eireann-live-card`: met.ie-style day row, hourly strip and warnings (feed fetched in the browser), day pop-up with Open-Meteo for hours the entity lacks | `src/met-eireann-card.ts`, `src/card/met-eireann.ts`, `src/card/open-meteo.ts` |
| Aurora | `live-flow-view` (view type), `live-glance-card`, `live-rooms-card`, `live-tiles-card`; shared logic DOM-free and tested | `src/flow-view.ts`, `src/*-card.ts`, `src/card/aurora-*.ts` |
| Source maps | Release builds use hidden source maps; `.map` attached to the release (upstream issue #1) | `vite.config.ts`, `release.yml` |
| Statistics | `units` passed to `recorder/statistics_during_period`, part of the cache key | `src/statistics/fetch.ts`, `src/types.ts` |
| Release | Version-driven: push to `main` publishes `v<version>`, push to `beta/**` a pre-release; `echarts-live-card.js` attached | `.github/workflows/release.yml` |
| `dist/` | Not committed; HACS installs the release asset | `.gitignore` |

Source file names are unchanged on purpose, so upstream commits merge with few conflicts.

## Pulling upstream changes

```bash
git remote add upstream https://github.com/rsr5/lovelace-echarts-raw-card.git
git fetch upstream main
git checkout -b sync-upstream
git merge upstream/main
# resolve conflicts (expect: src/echarts-raw-card.ts, README.md, package.json)
npm ci && npm run lint && npm run typecheck && npm test && npm run build
```

Then PR `sync-upstream` into `main` and tag a new version.

## Releasing

1. Bump `version` in `package.json` (and the root entries in `package-lock.json`).
2. Merge to `main`. The Release workflow creates the tag `v<version>` and the GitHub release with
   `echarts-live-card.js` attached. If that release already exists, nothing happens.
3. To try a build first, push the branch to `beta/<anything>`: it becomes the pre-release
   `v<version>-beta.<run>`, which HACS only offers when "Show beta versions" is on.

## Notes

- Releases are driven by the `version` in `package.json`, not by pushed tags, so they also work
  from environments that cannot push tags. The workflow skips versions that already exist; "Run
  workflow" on the Release workflow in the Actions tab re-runs it by hand.
