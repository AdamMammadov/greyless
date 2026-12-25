# Greyless

Where can grey hydrogen turn green first?

Greyless sizes wind, solar and electrolyser capacity for existing hydrogen users (ammonia plants and refineries) in the six CECECO countries: Azerbaijan, Kazakhstan, Kyrgyzstan, Pakistan, Türkiye and Uzbekistan. For every site it finds the cheapest mix hour by hour and shows the cost of green hydrogen, the gas and CO2 it saves, and how far it is from grey hydrogen.

**Live demo: https://greyless-th.vercel.app**

![Greyless tool](figures/screenshot_tool.png)

## What the demo does

- Map of the six countries: 237 grid points and 14 industrial sites, coloured by the cost of green hydrogen. The colours follow your assumptions.
- Site analysis: least-cost wind and solar mix for any electrolyser size, cost per kg with its range over five weather years, capital cost, gas saved, CO2 avoided, gap to grey hydrogen and break-even carbon price.
- Blended or stand-alone: what the same yearly volume would cost as a flat supply with hydrogen storage.
- Path to parity: today, with 2030 equipment costs, and with 5% finance, against the grey hydrogen band.
- Hourly operation for any week and monthly output.
- Ranking of all 14 sites with your assumptions.
- One-page site report (print to PDF).
- English, Azerbaijani, Russian and Turkish; guided tour.

Everything runs in the browser; there is no server.

## Why existing plants

An ammonia plant already has a steam methane reformer that can turn down. If green hydrogen is blended in whenever wind and sun are available and the reformer covers the rest, no large hydrogen storage is needed. Across the 14 sites that is 17-45% cheaper than delivering the same yearly volume as a flat stream from storage.

## Results at base costs (20 MW electrolyser, 2019-2023 weather)

| Site | LCOH, USD/kg |
|---|---|
| Sumgait, Azerbaijan | 5.68 (5.0-6.4) |
| Baku, Azerbaijan | 5.75 (5.1-6.5) |
| Atyrau, Kazakhstan | 5.76 (5.1-6.5) |
| Port Qasim, Pakistan | 5.81 (5.1-6.5) |
| Aktau, Kazakhstan | 5.89 (5.2-6.6) |
| Navoi, Uzbekistan | 6.05 (5.4-6.8) |
| ... | ... |
| Fergana, Uzbekistan | 9.15 (8.1-10.3) |

In brackets: likely range, 8 cases in 10. The first five are too close to rank. The figures include the power line from the wind farm to the plant, about USD 0.4/kg at this size and much less for larger projects.

With 2030 equipment costs and 5% finance the best sites reach about USD 3.6/kg, against USD 2.15-2.61/kg for grey hydrogen with CO2 at USD 85/t.

## Repository

```
engine/
  weather.py       download hourly weather from NASA POWER
  atlas.py         long-term wind and solar levels (Global Wind Atlas, Global Solar Atlas)
  power.py         wind and solar capacity factors (power curve, pvlib tracking plant)
  optimise.py      least-cost sizing; blended mode and flat supply with storage (HiGHS)
  grid_points.py   regular screening grid inside the six countries
  screening.py     validation, 14 sites, case studies, regional grid
  surfaces.py      capacity-factor surfaces and stand-alone designs for the browser
  export_web.py    packs hourly profiles for the browser
  figures.py       map and case study figures (written to figures/)
data/
  sites.json       14 industrial hydrogen users and their coordinates
  processed/       results (JSON)
docs/              the web app (static: index.html, engine.js, app.js, i18n.js, tour.js)
tests/             engine tests (Node and Python)
```

## Run it

```
pip install -r requirements.txt
python engine/weather.py data/sites.json data/raw 2019 2023
python engine/weather.py data/validation_sites.json data/raw 2019 2023
python engine/grid_points.py data/ne_50m_countries.geojson data/grid_points.json
python engine/weather.py data/grid_points.json data/raw_grid 2023 2023
python engine/atlas.py data/sites.json data/validation_sites.json data/grid_points.json
python engine/screening.py
python engine/export_web.py
python engine/surfaces.py docs/data
```

Raw weather files are not committed (about 220 MB); the weather commands download them again. Country outlines come from Natural Earth.

View the app locally with `python -m http.server --directory docs` and open http://localhost:8000. To deploy, serve the `docs` folder as a static site (on Vercel: Root Directory `docs`, framework preset Other).

## Tests

```
node --test tests/engine.test.js
pytest -q tests/
```

The Node tests check that the browser engine reproduces the Python results for every site, that the fast surface search stays within 1% of the hourly search, that without the power line the cost per kg does not depend on electrolyser size, and that the stand-alone designs re-costed in the browser match the linear programme.

## Method in short

- Weather: NASA POWER hourly data, 2019-2023 (MERRA-2 wind at 10 m and 50 m, CERES radiation).
- Level: wind scaled to the Global Wind Atlas (250 m; 75th percentile of land within 50 km of the plant), radiation scaled to the Global Solar Atlas.
- Wind: hourly shear to a 120 m hub, generic 4-5 MW power curve, 12% losses.
- Solar: single-axis tracking plant, DC/AC 1.3, pvlib.
- Electrolyser: 54 kWh/kg, hourly load = min(electrolyser size, wind + solar).
- Sizing: search over wind and solar capacity with local refinement; checked against a linear programme on the same data (within 0.1%). Because output is linear in plant size, the cost per kg depends, apart from the power line, only on the wind/electrolyser and solar/electrolyser ratios, which lets the map and ranking update instantly.
- Stand-alone supply: linear programme over 8,760 hours with hydrogen storage at USD 500/kg, HiGHS solver.
- Base costs: wind 1,400 USD/kW (Khizi-Absheron), solar 1,140 USD/kW (Garadagh), electrolyser 1,950 USD/kW (IEA range for Chinese systems installed outside China), 8% cost of capital, 25/25/20 year lives.
- Power line: two substations (USD 5 million) and USD 200,000/km, my assumption. Length: 1.3 times the distance to the nearest 3 x 3 km patch with 75th-percentile wind, at least 10 km.
- Likely range: 2,000 random variations of all uncertain inputs (triangular, equipment about 20% either way, cost of capital 2 points, yield 12%, line 50%).
- Grey hydrogen: 4.64 m3 gas and 8.86 kg CO2 per kg (76% reformer efficiency, IPCC factor 56.1 t CO2/TJ).

## Validation

Capacity factors, model against reference: Khizi-Absheron wind farm 40% against 42.5% expected; Zhanatas wind farm 37% against 40% expected. The Garadagh solar plant delivered about 1.0 TWh in its first two years; the model gives 0.92 TWh. In Jhimpir, Pakistan, the model gives about 39% for modern turbines, while the country's wind fleet delivered 24% in 2024-25: its turbines are older and the grid turned away about a quarter of the planned output. The sizing search agrees with a linear programme within 0.1%, and automated tests check this.

Sources: EBRD (893 GWh/yr for Khizi-Absheron), AIIB (350 GWh/yr for Zhanatas), Azerbaijan Ministry of Energy (1 TWh in two years for Garadagh), NEPRA data as reported by the Pakistani press.

## Limits

This is a screening tool. Water supply, land permits and the real turndown range of the reformer are not included. The electrolyser may run at any load; a 10% minimum would cut output by about 1% or less at the sites tested. Urea plants also use the CO₂ from their reformer, so there the CO₂ saving is an upper estimate. Narrow mountain valleys, such as Balykchy, are the least certain. Default costs come from recent projects in the region and the IEA range for electrolysers.

## Changes since the hackathon submission

Version 3, December 2026. (1) The first version said blending is 22-71% cheaper. That was the extra cost of the stand-alone design; put correctly, blending was 18-41% cheaper, and it is 17-45% now. (2) Wind and solar levels follow the finer atlases. Sumgait and Baku moved up to the best group, Kocaeli became more expensive, and Balykchy improved: the old data missed the wind there. (3) The power line to the plant is now included. It adds about USD 0.4/kg for a 20 MW project, so the best cost rose from USD 5.3 to 5.7/kg. (4) Each result now has a likely range.

## Author

Adam Mammadov, Baku Engineering University. Built for the CECECO Clean Energy Hackathon 2027 (green hydrogen track).

## License

MIT. Wind and solar levels: Global Wind Atlas and Global Solar Atlas, CC BY 4.0. Fonts: Inter and Space Grotesk (SIL Open Font License), see `docs/fonts/`.
