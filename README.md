# ECharts Live Card (Home Assistant)

[![CI](https://github.com/MiLeX84/echarts-live-card/actions/workflows/ci.yml/badge.svg)](https://github.com/MiLeX84/echarts-live-card/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![HACS](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz)

> **Fork of [rsr5/lovelace-echarts-raw-card](https://github.com/rsr5/lovelace-echarts-raw-card)** by Robin Ridler.
> Same raw-ECharts card and the same token system (`$entity`, `$data`, `$history`, `$statistics`),
> plus **live, never-blank rendering**: no loading overlay, the chart survives view switches, the
> last chart is drawn instantly on reload, and refreshes only swap the data. See
> [Live options](#live-options) and [FORK.md](FORK.md).

A **power-user Home Assistant dashboard card** that renders **raw Apache ECharts options**, with **native Home Assistant entity binding**, **history queries**, **statistics aggregation**, **transforms**, and **automatic dark-mode support**.

Unlike most chart cards, this one does **not** invent a DSL for charts — you write **real ECharts `option` objects**, and this card resolves Home Assistant data into them.

<p align="center">
  <img src="docs/images/hero.png" alt="ECharts Raw Card demos" width="720" />
</p>

<p align="center">
  <a href="https://rsr5.github.io/lovelace-echarts-raw-card/">📖 Upstream documentation &amp; examples (use <code>custom:echarts-live-card</code>)</a> ·
  <a href="https://echarts.apache.org/examples/">ECharts Gallery ↗</a>
</p>

---

## Features

- ✅ Full **Apache ECharts** `option` support (no abstraction layer)
- ✅ Live entity binding via `$entity` tokens
- ✅ Bulk entity extraction via `$data`
- ✅ Historical data via `$history`
- ✅ Aggregated statistics via `$statistics` (daily/hourly/weekly totals, means, deltas)
- ✅ Built-in transforms (log, scale, clamp, round, etc.)
- ✅ Attribute reading via `$attr`
- ✅ Efficient LRU caching + throttling for history queries
- ✅ Automatic dark/light mode switching (uses ECharts `dark` theme)
- ✅ Canvas or SVG renderer
- ✅ **Never blank:** no loading overlay, chart kept on view switch, last chart cached per browser
- ✅ **Smooth refreshes:** updates replace only the series data
- ✅ `$statistics` unit conversion (`units: { energy: kWh }`)
- ✅ Zero external dependencies beyond ECharts

---

## Installation (HACS)

Requires Home Assistant **2023.8+**.

1. Open the **HACS** panel in Home Assistant
2. Open the **⋮** menu (top right) → **Custom repositories**
3. Add `https://github.com/MiLeX84/echarts-live-card` — Type: **Dashboard**
4. Search for **ECharts Live Card** and download it

If your dashboards are managed in the UI (storage mode — the default), HACS registers the
resource automatically and you're done. For YAML-mode dashboards, add it manually under
**Settings → Dashboards → Resources**:

```yaml
url: /hacsfiles/echarts-live-card/echarts-live-card.js
type: module
```

### Manual installation

Download `echarts-live-card.js` from the
[Releases](https://github.com/MiLeX84/echarts-live-card/releases) page, copy it to
`/config/www/`, and add `/local/echarts-live-card.js` as a JavaScript module resource.

### Moving from ECharts Raw Card

Change `type: custom:echarts-live-card` to `type: custom:echarts-live-card`. Everything else in the
card config stays the same. Both cards can be installed side by side while you migrate.

---

## Demo Gallery

<table>
  <tr>
    <td align="center"><strong>🕸️ Radar</strong><br/>Room Climate<br/><img src="docs/images/radar.png" width="280" /></td>
    <td align="center"><strong>🌡️ Gauges</strong><br/>System Health<br/><img src="docs/images/gauges.png" width="280" /></td>
  </tr>
  <tr>
    <td align="center"><strong>🍩 Donut</strong><br/>Power Sources<br/><img src="docs/images/donut.png" width="280" /></td>
    <td align="center"><strong>🌸 Nightingale</strong><br/>Energy Today<br/><img src="docs/images/nightingale.png" width="280" /></td>
  </tr>
  <tr>
    <td align="center"><strong>⚡ Agile Pricing</strong><br/>Octopus half-hourly rates with dynamic average<br/><img src="docs/images/prices.png" width="280" /></td>
    <td align="center"><strong>🔋 Battery Bubbles</strong><br/>Force-clustered battery levels with size &amp; colour by charge<br/><img src="docs/images/battery-bubbles.png" width="280" /></td>
  </tr>
</table>

> All charts are **live** — data comes from real Home Assistant entities via `$entity` and `$attr` tokens. See the [full documentation](https://rsr5.github.io/lovelace-echarts-raw-card/) for complete YAML configs.

---

## Quick Start

```yaml
type: custom:echarts-live-card
title: Weekly Example
height: 320px
option:
  tooltip: {}
  xAxis:
    type: category
    data: [Mon, Tue, Wed, Thu, Fri, Sat, Sun]
  yAxis:
    type: value
  series:
    - type: line
      data: [150, 230, 224, 218, 135, 147, 260]
```

---

## Debugging

Add `debug` at the **top level of the card config** (a sibling of `option`, not inside it).

### Quick enable

```yaml
type: custom:echarts-live-card
debug: true
option:
  ...
```

### Fine-grained debug

```yaml
type: custom:echarts-live-card
debug:
  show_resolved_option: true
  log_resolved_option: true
  max_chars: 20000
option:
  ...
```

### Where the output goes

- **In-card panel**: when `show_resolved_option` is enabled, the card shows an expandable
  "Debug: resolved ECharts option" section.
- **Browser console**: when `log_resolved_option` is enabled, the card logs the resolved
  option with `console.debug`.

Notes:

- Some browsers hide `console.debug(...)` unless the console log level includes **Verbose**.
- The card only produces "resolved option" debug after it can render (the container must have
  a non-zero size). During Lovelace layout/view transitions the card can temporarily be 0×0, in
  which case option application (and debug) is deferred.

---

## Entity Tokens (`$entity`)

You can bind **any Home Assistant entity** directly into the chart.

```yaml
option:
  series:
    - type: gauge
      min: 0
      max: 100
      data:
        - value:
            $entity: sensor.living_room_humidity
            $coerce: number
            $round: 1
```

### Token fields

| Field | Purpose |
|------|---------|
| `$entity` | Entity ID |
| `$attr` | Attribute instead of state |
| `$coerce` | `auto` \| `number` \| `string` \| `bool` |
| `$default` | Fallback if unavailable |
| `$abs` | Absolute value |
| `$scale` | Multiply |
| `$offset` | Add |
| `$min` / `$max` | Clamp bounds |
| `$clamp` | `[min, max]` |
| `$round` | Decimal places |
| `$map` | `log`, `sqrt`, or `pow` |

---

## `$data`: Bulk Entity Extraction

Use `$data` when you want **multiple entities turned into chart data automatically**.

```yaml
option:
  series:
    - type: pie
      radius: 60%
      data:
        $data:
          entities:
            - sensor.power_kitchen
            - sensor.power_living_room
            - sensor.power_office
          mode: pairs
          name_from: friendly_name
          coerce: number
          exclude_zero: true
          sort: desc
```

### `$data` modes

| Mode | Output |
|------|--------|
| `pairs` | `{ name, value }[]` |
| `names` | `string[]` |
| `values` | `unknown[]` (use `coerce: number` to ensure numeric output) |

### `$data` notes

- Unavailable/unknown entities are **excluded by default** (`exclude_unavailable: true`).
- `include_unavailable` exists for backwards compatibility, but `exclude_unavailable` is the preferred flag.

---

## `$history`: Historical Data

Fetch Home Assistant history **directly into ECharts**.

### Single-entity history

```yaml
option:
  xAxis:
    type: time
  yAxis:
    type: value
  series:
    - type: line
      showSymbol: false
      data:
        $history:
          entities:
            - sensor.outdoor_temperature
          hours: 24
          coerce: number
```

---

### Multi-entity history → series

```yaml
option:
  xAxis:
    type: time
  yAxis:
    type: value
  series:
    $history:
      entities:
        - sensor.power_kitchen
        - sensor.power_living_room
      hours: 12
      mode: series
      series_type: line
      show_symbol: false
```

> If `mode` is omitted, it defaults to `values` for one entity or `series` for multiple.
> If `coerce` is omitted for `$history`, it behaves as `number`.

---

### Downsampling

```yaml
$history:
  entities:
    - sensor.energy_usage
  hours: 48
  sample:
    max_points: 300
    method: mean
    round: 1 # decimals applied after averaging (avoids 21.433333333 in tooltips)
```

---

### Per-series overrides

```yaml
$history:
  entities:
    - sensor.solar_power
    - sensor.grid_power
  series_overrides:
    Solar:
      areaStyle: {}
      smooth: true
```

Overrides may target **friendly name or entity ID**.

---

## `$statistics`: Aggregated Statistics

Fetch **pre-computed statistics** from Home Assistant's long-term statistics API — perfect for daily totals, weekly averages, monthly costs, and anything where raw history is too noisy or accumulative.

Unlike `$history` (which returns every recorded state change), `$statistics` returns **aggregated buckets** (e.g. one value per day) with proper delta handling via `stat_type: change`.

### Daily bar chart

```yaml
option:
  xAxis:
    type: time
  yAxis:
    type: value
  series:
    - type: bar
      data:
        $statistics:
          entities:
            - sensor.daily_energy_cost
          period: day
          stat_type: change
          days: 14
```

### Multi-entity series

```yaml
option:
  xAxis:
    type: time
  yAxis:
    type: value
  series:
    $statistics:
      entities:
        - sensor.solar_production
        - sensor.grid_import
      period: day
      stat_type: change
      days: 30
      mode: series
      series_type: bar
```

### Pie / donut aggregation

```yaml
option:
  series:
    - type: pie
      data:
        $statistics:
          entities:
            - sensor.power_kitchen
            - sensor.power_office
            - sensor.power_hvac
          period: day
          stat_type: sum
          days: 7
          mode: pairs
```

### `$statistics` options

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `entities` | string[] | *(required)* | Entity IDs |
| `period` | string | `day` | `5minute` · `hour` · `day` · `week` · `month` |
| `stat_type` | string | `change` | `mean` · `min` · `max` · `sum` · `change` · `state` |
| `days` | number | `14` | How many days of statistics to fetch |
| `start` / `end` | string \| number | — | Explicit time range (ISO string or epoch ms) |
| `mode` | string | auto | `values` (1 entity → `[ts, val][]`), `series` (→ ECharts series[]), `pairs` (→ `{name, value}[]`) |
| `name_from` | string | `friendly_name` | `friendly_name` or `entity_id` |
| `series_type` | string | `bar` | `line` · `bar` · `scatter` (used in `series` mode) |
| `cache_seconds` | number | `300` | Cache TTL (statistics don't change fast) |
| `round` | number | `2` | Decimals of the values, 0-10 |
| `series_overrides` | object | — | Per-series ECharts overrides keyed by name |

> **When to use `$statistics` vs `$history`:**  
> Use `$statistics` for **aggregated/bucketed data** (daily totals, hourly averages, cost deltas).  
> Use `$history` for **raw time-series** (live traces, minute-by-minute readings).

---

## Live options

Top-level card options (next to `option`). The defaults give the "never blank" behaviour; each can
be switched back to the original ECharts Raw Card behaviour.

| Option | Default | Effect |
| --- | --- | --- |
| `show_loading` | `false` | Show the dimmed "Loading…" overlay while `$history`/`$statistics` load. |
| `keep_chart_on_detach` | `true` | Keep the chart when the card is detached (view or tab switch) and reuse it on return. A chart that stays detached for 10 minutes is disposed. |
| `cache_last_chart` | `true` | Store the last resolved option in `localStorage` (max 400 kB per card) and draw it without animation as soon as the card loads, before fresh data arrives. |
| `cache_key` | _(hash of `option`)_ | Explicit storage key, e.g. to keep the snapshot when you edit the card. |
| `cache_max_kb` | `400` | Size limit per cached chart (max 4096). Larger options are simply not cached. |
| `cache_storage` | `local` | `local`: survives app/browser restarts. `session`: only for the current tab. |
| `update_mode` | `merge` | `merge`: refreshes replace only `series` (`replaceMerge`), so the chart does not redraw from scratch. `replace`: full `setOption` every time. |
| `keep_tooltip` | `true` | An open tooltip stays open through a data refresh and shows the new values (it is re-opened at the same pointer position, i.e. the same time/category). |
| `touch_emphasis` | `default` | `hold`: a highlight (e.g. sankey adjacency focus) lasts only while the finger is on the chart (cleared on lift, scroll, or after 3 s). `off`: never highlight. `default`: ECharts behaviour. |
| `frameless` | `false` | No card background, border, shadow or blur (the chart floats on the dashboard). |
| `variables` | — | CSS custom properties set on the card, e.g. `--ha-card-border-radius: 18px`. |

```yaml
type: custom:echarts-live-card
show_loading: false
keep_chart_on_detach: true
cache_last_chart: true
update_mode: merge
option:
  series:
    - type: line
      data:
        $history:
          entities: [sensor.house_power]
          hours: 24
```

The cached snapshot lives only in the browser that drew the chart. A changed `option` gets a new
key, so an edited card never shows a stale layout.

`$statistics` also accepts `units`, passed straight to Home Assistant's
`recorder/statistics_during_period` for conversion:

```yaml
$statistics:
  entities: [sensor.solar_energy_total]
  period: month
  stat_type: change
  units:
    energy: kWh
```

---

## Live Style Card

`custom:live-style-card` ships in the same file. It wraps **any** card and styles it only through CSS
custom properties, which inherit into the wrapped card. No internals of the inner card are touched,
so it keeps working across Home Assistant frontend updates. A replacement for the common card-mod
uses that only change variables.

```yaml
type: custom:live-style-card
frameless: true # no background, border, shadow, blur
variables: # any --name: value pairs
  --mush-card-primary-font-size: 18px
  --mush-card-primary-font-weight: 800
  --ha-card-border-radius: 18px
card:
  type: picture-elements
  image: /local/house.svg
  elements: []
```

| Option | Default | Effect |
| --- | --- | --- |
| `card` | required | The card to wrap (any built-in or custom card). |
| `frameless` | `false` | Sets `--ha-card-background`, `--card-background-color`, `--ha-card-border-width/-color`, `--ha-card-box-shadow` and `--ha-card-backdrop-filter` to transparent / none. |
| `variables` | — | Extra CSS custom properties (names without `--` get it added; values with `;`, `{` or `}` are ignored). They win over `frameless`. A value may be a Jinja template (see below). |
| `bar` | — | Progress bar drawn by the wrapper over the bottom of the card: `value` (0-100, required), `color` (CSS background, default `var(--primary-color)`), `track` (default `rgba(255,255,255,.10)`), `opacity` (0-1), `height` (6), `inset` (16, px from left/right), `bottom` (10), `radius` (3). `value`, `color`, `track` and `opacity` may be templates. |
| `template_setup` | — | Jinja run once before all templates of this card (shared `{% set %}` lines). |

Useful variables: `--ha-card-background`, `--ha-card-border-radius`, `--ha-card-border-width`,
`--ha-card-border-color`, `--ha-card-box-shadow`, `--primary-background-color` (e.g. logbook date
headers), Mushroom's `--mush-card-primary-font-size`, `--mush-card-primary-font-weight`,
`--mush-card-secondary-font-size`, `--mush-icon-size`, `--mush-spacing`.

### Templates

Any variable value or `bar` field containing `{{ }}` or `{% %}` is rendered by Home Assistant. All
templates of one card are combined into **one** `render_template` subscription, open only while the
card is on screen (closed when it is hidden, e.g. inside a `conditional` card). HA re-renders only
when an entity used in the template changes, or once a minute when it uses `now()`. A rendered value
that is empty removes the variable, so the theme value applies again.

```yaml
type: custom:live-style-card
template_setup: >
  {% set offline = is_state('sensor.cooker_mode', 'unavailable') %}
  {% set pct = states('sensor.cooker_progress') | float(0) %}
variables:
  --ha-card-border-color: "{{ 'rgba(255,90,90,.75)' if offline else 'rgba(255,255,255,.12)' }}"
  --secondary-text-color: "{{ '#ff8a80' if offline else '' }}"
bar:
  value: "{{ pct }}"
  color: "{{ 'linear-gradient(90deg,#2ee6c5,#3aa0ff)' }}"
  opacity: "{{ 0.5 if offline else 1 }}"
card:
  type: custom:mushroom-template-card
  primary: Cooker
```

Limits: only what a card exposes as a CSS variable can be changed (no arbitrary CSS selectors);
templates live in `live-style-card` only (the chart card takes static `variables`).

---

## Windy Live Card

`custom:windy-live-card` shows the free [Windy.com](https://www.windy.com) embed map with two
buttons on the right edge:

- **Lock** (padlock): locked, a see-through layer covers the map, so touch scrolling moves the
  page instead of the map. Unlock to pan, zoom or use the timeline.
- **Reset** (crosshair): reloads the map at the configured centre, zoom, layer and "now", and locks
  it again.

The map runs on windy.com, so the card cannot read or move it; reset reloads it (about 1-2 s).

```yaml
type: custom:windy-live-card
location: zone.home # or latitude: / longitude:
zoom: 7
overlay: wind # rain, temp, clouds, gust, radar, ...
product: ecmwf
metric_wind: km/h
metric_temp: °C
metric_rain: mm
auto_reset_minutes: 5 # reset + lock 5 min after unlocking (0 = never)
show_open_link: true # extra button: open the same view on windy.com
grid_options:
  columns: full
  rows: 10
```

| Option | Default | Notes |
| --- | --- | --- |
| `location` | `zone.home` | Any entity with `latitude`/`longitude` attributes (zone, person, device_tracker) |
| `latitude`, `longitude` | – | Override `location`; set both |
| `zoom` | `7` | 3-17 |
| `overlay`, `product`, `level` | `wind`, `ecmwf`, `surface` | Windy embed parameters |
| `metric_wind`, `metric_temp`, `metric_rain` | `default` | e.g. `km/h`, `°C`, `mm` |
| `marker` | `true` | Marker at the centre |
| `height` | `450` | px; masonry height and default sections rows. In sections views the card fills its rows |
| `locked` | `true` | Start locked |
| `auto_reset_minutes` | `0` | Reset and lock this long after unlocking |
| `show_open_link` | `false` | Open-on-windy.com button |
| `location_precision` | `2` | Decimals of the coordinates sent to windy.com (0-4). 2 is about 1 km |

Limits of the free embed: no 1-hour forecast steps, no account login. Double-tap on the locked map
also unlocks it.

## Met Éireann Live Card

`custom:met-eireann-live-card` shows a met.ie-style forecast for any weather entity (built for the
core Met Éireann integration):

- **Day row**: colour weather icon, high/low and a warning triangle (highest level, with a count
  when several warnings touch the day). A "Today" tile is built from the remaining hours when the
  daily forecast starts tomorrow (as the Met Éireann integration's does).
- **Hourly strip** (scrolls sideways, labels stay put): time, warning, weather (night icons from
  `sun.sun`), rain, wind with direction arrow, gust and temperature, all in colour.
- **Day pop-up**: tap a day or an hour for that day's hourly forecast, with a temperature curve and
  rain bars. Hours the entity does not cover (the Met Éireann integration gives 24) come from
  [Open-Meteo](https://open-meteo.com/) and are labelled.
- **Warnings**: current and upcoming Met Éireann warnings for your region, colour-coded, with
  start/end times; tap one for the full text. Any number of warnings; the card grows to fit
  (sections views: `rows: auto`).

Forecasts arrive through Home Assistant's `weather/subscribe_forecast` (pushed when they change,
no polling). Warnings are fetched by the browser from Met Éireann's open-data feed
(`https://www.met.ie/Open_Data/json/warning_<region>.json`, cross-origin reads allowed) every
`refresh_minutes`, only while the card is on screen.

**Privacy:** opening a day that needs extra hours makes the browser call `api.open-meteo.com` with
Home Assistant's home location rounded to 2 decimals (about 1 km); the answer is kept for 30 minutes.
Set `extra_hours: none` to never call it. Open-Meteo is free for non-commercial use, data CC BY 4.0.

```yaml
type: custom:met-eireann-live-card
entity: weather.met_eireann
region: EI07 # your county's code
title: Weather
```

| Option | Default | Notes |
| --- | --- | --- |
| `entity` | – | Required. Weather entity with hourly forecasts |
| `region` | – | Met Éireann warning region, e.g. `EI07`. Without it (and without the two below) no warnings are shown |
| `warnings_url` | – | Full feed URL; overrides `region` (e.g. `.../warning_IRELAND.json` for all counties) |
| `warnings_entity` | – | Read warnings from this entity's `warnings` attribute instead of fetching |
| `refresh_minutes` | `10` | Warnings fetch interval |
| `hours` | all | Hours in the strip (the Met Éireann integration gives 24) |
| `days` | `7` | Days in the day row; `0` hides it |
| `show_warnings` | `true` | Warnings list and markers |
| `show_upcoming` | `true` | Include warnings that have not started yet |
| `expand_warnings` | `false` | Show warning texts open |
| `gust_colors` | `true` | Colour gusts: 20+ teal, 35+ green, 50+ lime, 70+ pale yellow, 90+ amber, 110+ orange, 130+ red km/h (the top three are Met Éireann's yellow/orange/red gust criteria) |
| `day_popup` | `true` | Tap a day or an hour for that day's hourly forecast |
| `extra_hours` | `open-meteo` | Source for pop-up hours the entity lacks; `none` = only the entity's hours |
| `title` | – | Card heading |

Region codes follow Met Éireann's feed (`EI` plus two digits; the `warning_IRELAND.json` feed lists every
code in each warning's `regions`). A missing county file (HTTP 404, which Met Éireann serves while a county has no warnings) shows as "No active warnings". If the feed can't be reached, the last list stays on screen with
a note. Theme variables: `--met-tile-background` (day tiles, warnings) and `--met-label-background`
(row labels), `--met-dialog-background` (day pop-up). Data: Met Éireann, under its open-data licence (attribution shown on the card).

## Aurora Cards

Three cards and one view type that share colours, number formats and actions. All are configured in YAML.

### `live-flow-view`

A view type with the same `sections:` as Home Assistant's sections view. Each section goes under the shortest column, so short sections leave no holes. Sections are never moved in the DOM, so maps and charts keep their state. Edit mode uses the native sections view.

```yaml
type: custom:live-flow-view
max_columns: 4
column_min_width: 340
sections:
  - type: grid
    column_span: 2
    min_grid_span: 2 # optional: 24 grid columns even on a phone
    cards: []
```

### `live-glance-card`

```yaml
type: custom:live-glance-card
greeting: true # or title: Energy
ok_text: House is fine
items:
  - entity: sensor.battery_soc
    name: Battery
    icon: mdi:home-battery
    color: battery
    sub: { entity: input_number.target, prefix: "Target " }
    tap: { navigate: /dashboard/energy }
alerts:
  - { entity: lock.front, state_not: locked, tone: alert, name: Front door, text: "{}", icon: mdi:lock-alert }
  - { entities: [sensor.a_battery, sensor.b_battery], below: 30, tone: warn, text: "{}%", icon: mdi:battery-alert }
```

`ok_text` shows only when no alert is active and every `tone: alert` entity can be read.

### `live-rooms-card`

```yaml
type: custom:live-rooms-card
comfort: [18, 24]
humidity_max: 65
rooms:
  - name: Office
    icon: mdi:desk
    temperature: sensor.office_temperature
    humidity: sensor.office_humidity
    lights: [light.desk, light.ceiling]
    navigate: "#office"
```

Tap a room to navigate. Tap the lit-lights button to turn off only the lights that are on. Use `status:` (a value) for rooms without lights and `comfort: false` for places that should not be judged.

### `live-tiles-card`

```yaml
type: custom:live-tiles-card
title: Battery
layout: tiles # or compact
lock_entity: input_boolean.settings_unlocked
items:
  - { entity: sensor.soc, name: Charge, bar: { target: input_number.target }, spark: true, wide: true }
  - { kind: toggle, entity: fan.office, name: Fan, details: true }
  - { kind: setting, entity: input_number.reserve, name: Reserve }
  - { kind: select, entity: input_select.mode, name: Mode }
  - { kind: action, name: Unlock, icon: mdi:lock-open, tap: { service: lock.unlock, data: { entity_id: lock.front }, confirm: true } }
```

`lock_entity` is a guard against accidental taps, not access control. Actions with `confirm` need a second tap within 4 seconds. Press and hold opens the entity dialog.

### Values

Every value (`items`, `sub`, `status`) accepts:

| Option | Meaning |
| --- | --- |
| `entity`, `attribute` | Source. MWh is shown as kWh. |
| `template` | Jinja template instead of a state |
| `unit`, `precision`, `map` | Display |
| `format` | `time`, `day`, `datetime` or `relative` for dates |
| `thresholds` | First match wins: `above`, `below`, `state`, `state_not`, with `tone` (`ok`, `warn`, `alert`, `info`, `off`) and optional `label` |
| `stale_after`, `stale_attribute` | Hours after which the value is marked old |

Colour names: `solar`, `battery`, `home`, `import`, `export`, `car`, `heat`, `water`, `light`, or any CSS colour.

## Recipes

Settings that make charts behave well on phones and narrow cards.

```yaml
option:
  tooltip:
    trigger: axis
    confine: true # keep the tooltip inside the card
  grid:
    containLabel: true # axis labels never cut off
  xAxis:
    type: time
    splitNumber: 5
    axisLabel:
      hideOverlap: true
      # month/day labels instead of "29 Nov1 Dec"
      formatter:
        year: "{yyyy}"
        month: "{MMM}"
        day: "{d}"
```

- **Monthly bars:** `xAxis.minInterval: 2419200000` (28 days) stops repeated month labels.
- **Wind rose (polar bars):** `angleAxis.startAngle: 101.25` with 16 categories puts N at the top.
- **Heatmap tooltip:** `{@[2]}` is not filled in for heatmap cells; put the label and value into each
  data item's `name` and use `tooltip.formatter: "{b}"`.
- **Gauge marker dot:** `pointer.offsetCenter: [0, "-88%"]`, `length: "8%"` sits on the ring.
- **Sankey on phones:** `touch_emphasis: hold` (card option) instead of `emphasis.disabled`.
- **Sections view height:** the card reports rows from `height`; use `grid_options.rows` to override.
- **No JavaScript functions:** YAML cannot carry functions; use ECharts string templates (`{b}`,
  `{c}`, `{@[n]}`) and the formatter objects above.

---

## Caching & Performance

- History requests are cached (`cache_seconds`, default 30s)
- Statistics requests are cached (`cache_seconds`, default 300s)
- Card throttles re-fetches automatically
- HA state churn does **not** spam history queries
- Multiple `$history` / `$statistics` blocks use the **minimum cache window**

```yaml
$history:
  entities: [sensor.foo]
  cache_seconds: 120
```

---

## Dark Mode

The card automatically switches ECharts theme based on Home Assistant UI mode:

- Light → default
- Dark → `dark` theme

No config required.

---

## Renderer

```yaml
renderer: canvas   # default
# or
renderer: svg
```

---

## Documentation

For **complete reference**, chart recipes, and full YAML configs, see the **[documentation site](https://rsr5.github.io/lovelace-echarts-raw-card/)**.

Complete, copy-paste-ready card configs live in the [`examples/`](examples/) directory —
solar production, electricity cost, battery bubbles, a full infra-health dashboard, and more.

---

## Troubleshooting

**Blank chart?** The #1 cause: JavaScript functions in the YAML (`formatter: (p) => ...`).
Home Assistant YAML can't express real functions — ECharts fails silently. The card shows a
warning listing where they are; replace them with ECharts string templates
(e.g. `formatter: "{b}: {c} W"`). For everything else, enable `debug: true` and inspect the
resolved option, or see the
[troubleshooting guide](https://rsr5.github.io/lovelace-echarts-raw-card/#troubleshooting).

---

## Error Handling

- Errors are rendered inline
- Non-fatal problems (e.g. an invalid `$history` time range) render as warnings while the rest of the chart still draws
- Unavailable history states become chart gaps (or `default`, if configured), never fake zeros
- Resize/update loops are prevented

---

## License

MIT
Copyright © 2026 Robin Ridler (original ECharts Raw Card)
Copyright © 2026 MiLeX84 (echarts-live-card changes)
