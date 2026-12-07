# Overview cards, plugin settings on the plugin's page, menu visibility, weather from Open-Meteo

Date: 2026-12-07. Repos: qodalis-console, cli-server-node (reference), cli-server-python, cli-server-dotnet.
Releases: Console 1.0.0-beta.39, servers 1.0.0-beta.42.

The user's request: "in plugins, the weather is not loading. Rethink the overview, should have max cards per row and
all cards should be clickable and redirect to the page. Each installed plugin should have the config in own details
page, same config page but limited to the plugin only, also should have a setting to show or not the plugin in the
left menu."

## 1. Weather from Open-Meteo (servers)

**Cause.** The weather plugin reads `https://wttr.in/<place>?format=j1`. wttr.in has been answering
`500 Internal Server Error` to every JSON request since at least 2026-12-07, and then refused connections from our
addresses entirely. The commands and `GET /api/v1/qcli/weather/*` therefore always fail, and the Console's Weather
page shows its error state. The free service is unreliable, so the plugin moves to Open-Meteo, which needs no key.

**Requests** (User-Agent `qodalis-cli/1.0`, both through the injectable `fetch`):

1. **Geocoding:** `https://geocoding-api.open-meteo.com/v1/search?name=<name>&count=10&language=en&format=json`.
   - The place as asked is split at its first comma: `name` is the part before it, trimmed; the rest, trimmed, is the
     *qualifier* (`Paris, France` → name `Paris`, qualifier `France`).
   - Without a qualifier, the first result is used.
   - With a qualifier, the first result whose `country`, `country_code` or `admin1` equals it (case-insensitive) is
     used, else the first result.
   - No `results` (or an empty list) is the error `place not found: <place as asked>`.
   - A place of the form `<lat>,<lon>` (two decimal numbers, optional spaces, lat in [-90, 90], lon in [-180, 180]) is
     not geocoded. Its name is the text as asked, without a country.
2. **Forecast:** `https://api.open-meteo.com/v1/forecast?latitude=<lat>&longitude=<lon>&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl,visibility&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3&wind_speed_unit=kmh`
   - Latitude and longitude are sent as the geocoder gave them (or as parsed).

**Failures.** A response that is not ok is the error `HTTP <status>: <statusText>`, as today. A forecast without
`current` or `daily.time` is the error `unexpected answer from Open-Meteo`. The API answers 502
`failed to fetch weather data: <message>` and the commands print `Error: failed to fetch weather data: <message>`,
both unchanged. Exception: a place that is not found is a **404** `{ "error": "place not found: <place>" }` from the
API. The commands print it the same way as other failures.

**Mapping.** The output shapes (`WeatherCurrent`, `WeatherForecast`, `WeatherForecastDay`) are unchanged.
- `location`: `<name>, <country>` from the geocoding result (`<name>` alone when it has no country; coordinates as asked).
- `condition`: the WMO `weather_code` as text, from this table. An unknown code is null.

  | Code | Text | Code | Text |
  |---|---|---|---|
  | 0 | Clear | 1 | Mainly clear |
  | 2 | Partly cloudy | 3 | Overcast |
  | 45 | Fog | 48 | Freezing fog |
  | 51 | Light drizzle | 53 | Drizzle |
  | 55 | Heavy drizzle | 56 | Light freezing drizzle |
  | 57 | Freezing drizzle | 61 | Light rain |
  | 63 | Rain | 65 | Heavy rain |
  | 66 | Light freezing rain | 67 | Freezing rain |
  | 71 | Light snow | 73 | Snow |
  | 75 | Heavy snow | 77 | Snow grains |
  | 80 | Light rain shower | 81 | Rain shower |
  | 82 | Heavy rain shower | 85 | Light snow shower |
  | 86 | Heavy snow shower | 95 | Thunderstorm |
  | 96 | Thunderstorm with light hail | 99 | Thunderstorm with heavy hail |

- `temperatureC`, `feelsLikeC`, `humidity`, `windKmh`, `pressureHpa`: `temperature_2m`, `apparent_temperature`,
  `relative_humidity_2m`, `wind_speed_10m` and `pressure_msl`, each rounded half away from zero to a whole number
  (wttr.in gave whole numbers). Null when missing or not a finite number.
- `visibilityKm`: `visibility` (metres) / 1000, rounded to one decimal. Null when missing.
- `windDirection`: `wind_direction_10m` in degrees as a 16-point compass name (`N`, `NNE`, `NE`, `ENE`, `E`, ...,
  `NNW`), `index = round(deg / 22.5) mod 16`. Null when missing.
- `observedAt`: `current.time` (local `YYYY-MM-DDTHH:MM`) minus `utc_offset_seconds`, as ISO 8601 UTC with whole
  seconds (`2026-12-07T10:15:00Z`). Null when `current.time` cannot be parsed.
- Forecast days, index `i` of `daily.time`: `date` = `daily.time[i]`; `condition` from `daily.weather_code[i]`; `minC`
  and `maxC` from `temperature_2m_min`/`max`, rounded; `rain` = `precipitation_probability_max[i]` (null when missing).
  At most `days` days, as today (1–3).

**Cache.** The cache stays as it is: per place as asked (trimmed, lower-cased), 10 minutes, 100 places, pending
requests shared, failures not kept. Its answer now holds the geocoding result and the forecast, and one entry serves
both routes.

**Docs and code.** The README, comments and docs (`docs/output-v2-commands.md`) name Open-Meteo instead of wttr.in.
Attribution goes in the README: "Weather data by Open-Meteo.com (CC BY 4.0)".

**Fixtures** (Node, `plugins/weather/fixtures/`):
- recorded-shape answers of both APIs for London, `Paris, France` (qualifier), a coordinate place, a place not found,
  and a forecast with missing values;
- the expected `/current` and `/forecast` JSON;
- the command transcripts in output v1 and v2.

Python and .NET copy the fixtures. Transcripts must match byte for byte; REST answers must match as parsed JSON.

## 2. Overview (Console)

- **Stat row.** The stat cards (the three built-in ones and every module card of size `stat`) go in a grid instead of
  a wrapping flex row, at most 4 per row: 2 columns below 640 px, 3 from 640 px, 4 from 1280 px. The skeletons use the
  same grid.
- **Panels.** The `half` and `full` panels keep their 2-column grid.
- **Every card is clickable** and opens its page:

  | Card | Opens |
  |---|---|
  | Uptime | `/logs` |
  | Commands | `/commands` |
  | WS clients | `/events` |
  | A module's stat, half or full card | its extension page `extensionPath(id)`, plus `card.path` when the card declares one (new optional `OverviewCard.path` in the kit, relative to the module's page) |

  - Server info goes to `/plugins`, from a "Plugins" link in its header (it isn't a card, but it gets the link).
    Resources and Needs attention keep their own links.
  - A built-in card whose page the user may not open (by `useVisibleNavItems`, the same permission rules as the
    sidebar) is not clickable.
  - A card is clickable as a whole: a click anywhere on it navigates. Exception: when the click starts on, or inside,
    an interactive element of the card's own content (`a`, `button`, `input`, `select`, `textarea`, `[role=button]`,
    `[contenteditable]`), the card does not navigate.
  - Keyboard: the card has `role="link"` and `tabIndex=0`, Enter opens it, and an `aria-label` gives its title. Hover
    and focus get the same treatment as the other clickable surfaces (`hover:border-primary/40`, focus ring).
  - Middle-click and Ctrl/Cmd+click open the page in a new tab (`window.open` of the full URL with the Console's base).
- **Module cards that already navigate** (the weather card is a `<button>` that opens its page) keep working. Their
  inner button is an interactive element, so it handles the click itself.

## 3. Plugin settings on the plugin's page (Console)

- **ConfigEditor.** The Config page's body (the providers' sections, their entries, the change diff and confirmation,
  save per section with version conflicts, live refresh on `config:changed`, unsaved-edit warnings) becomes a
  component, `ConfigEditor`. It takes `providers` to show (a filter on provider ids) and `layout: 'page' | 'embedded'`.
  - `page` is today's Config page, unchanged in behaviour: the provider list, the search, the store notes, and the
    `?provider=&section=` deep links.
  - `embedded` has no provider list and no search. It shows the given providers' sections one after the other (a
    provider title above each when there is more than one), with the same save bar.
- **The plugin's details page** (`/plugins/:id`): the "Configuration" section shows `ConfigEditor` embedded with this
  plugin's providers (the same matching as today's `ConfigLinks`: `pluginKey(provider.id) === key`, or the package's
  `settings` provider). This replaces the links. An "Open in Config" link to `/config?provider=<id>` stays for the
  full page.
  - Users without `config:read` see no section, as today.
  - Without `config:write` the entries are read-only, the same as on the Config page.
- **Leaving with unsaved edits.** Leaving the details page with unsaved edits asks first, the same way the Config page
  does.

## 4. Show the plugin in the left menu (servers and Console)

**Server**, in the admin plugin (all three servers):
- **New config provider** `console`: title `Qodalis Console`, description `Settings of the Qodalis Console for every
  user`, order 85, stored in the server's config store like `logs`. It has one section, `navigation` (title
  `Navigation`), with one entry: `hiddenPages`, type `string[]`, label `Pages hidden from the menu`, description
  `Console pages (plugin ids) left out of the left menu for every user; they stay reachable from the Plugins page and
  by their address`, default `[]`.
  - Validation: at most 100 ids, each 1 to 100 characters, matching `^[A-Za-z0-9._-]+$`. Duplicates are removed when
    the value is applied.
- **Extensions list.** `GET /api/v1/qcli/console/extensions` (and `/dashboard/extensions`) adds `"menu": false` to
  every extension whose id is in `hiddenPages`. Others get no `menu` field, so the answer stays byte-identical when
  nothing is hidden.
- **Notification.** A change of `hiddenPages` already publishes `config:changed` (provider `console`, section
  `navigation`), as every config change does.

**Kit.** `ConsoleExtensionInfo.menu?: boolean` (false: not in the sidebar or drawer).

**Console:**
- `withExtensions` leaves out extensions with `menu === false`. They stay in the command palette, on the Plugins page
  and at their address, and the Overview still shows their cards.
- On `config:changed` for provider `console`, the Console fetches the extensions list again so the menu updates without
  a reload.
- **Plugin details page:** for a plugin that has Console pages (`providedModules`/extensions of this plugin), a
  "Show in the left menu" switch (the existing `PluginToggle` style). It sits at the top of the "Console pages"
  section, one per page when the plugin has several. It reads `menu` from the extensions list and writes `hiddenPages`
  through `PUT /config/console/navigation` with the section's version (add or remove the id). It shows a toast on
  success and the server's error otherwise.
  - Shown only when the server has the `console` provider (else: older server, no switch).
  - Disabled without `config:write`, with the title `Needs the config:write permission`.
- **Config page.** The Config page lists the `console` provider like any other.

## 5. Tests and checks

- **Servers:**
  - The weather fixtures (§1), routes and commands, including the 404, a qualifier match, the coordinate form and
    rounding.
  - The `console` provider: defaults, validation, duplicates, `menu: false` in the extensions list (and its absence
    when nothing is hidden), a `config:changed` event.
- **Console** (vitest):
  - The stat grid holds at most 4 columns.
  - Each built-in card navigates, a card without permission doesn't, and a module card navigates to its page and
    `card.path`.
  - Inner buttons don't double-navigate, and Enter on a focused card opens it.
  - `ConfigEditor` embedded on the details page saves a section.
  - The menu switch writes `hiddenPages`, the sidebar hides the page, the palette still lists it, and the switch is
    hidden without the provider.
- **i18n:** the new texts in all 11 languages.
