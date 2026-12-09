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
| Statistics | `units` passed to `recorder/statistics_during_period`, part of the cache key | `src/statistics/fetch.ts`, `src/types.ts` |
| Release | Tag `v*` builds and attaches `echarts-live-card.js` to a GitHub release | `.github/workflows/release.yml` |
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
2. Merge to `main`.
3. Tag: `git tag v1.2.0 && git push origin v1.2.0`. Tags with a `-` (e.g. `v1.2.0-beta.1`) become
   pre-releases, which HACS only offers when "Show beta versions" is on.

## Notes

- If a merge to `main` does not start the Release workflow (GitHub sometimes skips the first run of
  a newly added workflow), any further push to `main`, or "Run workflow" on the Release workflow in
  the Actions tab, publishes the missing release. The workflow skips versions that already exist.
