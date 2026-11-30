# Greyless

Where can grey hydrogen turn green first?

Greyless sizes wind, solar and electrolyser capacity for existing hydrogen users (ammonia plants and refineries) in the six CECECO countries: Azerbaijan, Kazakhstan, Kyrgyzstan, Pakistan, Türkiye and Uzbekistan. For every site it works out the cheapest mix hour by hour, the cost of green hydrogen, the gas and CO2 it saves and how far it is from grey hydrogen.

Live demo: https://greyless.vercel.app

## Why existing plants

An ammonia plant already has a steam methane reformer that can turn down. If green hydrogen is blended in whenever wind and sun are available and the reformer covers the rest, no large hydrogen storage is needed. At the four case sites in this repo that is 27-56% cheaper than delivering the same yearly volume as a flat stream from storage.

## What is in here

```
engine/
  weather.py       download hourly weather from NASA POWER
  power.py         wind and solar capacity factors (power curve, pvlib tracking plant)
  optimise.py      least-cost sizing; blended mode and flat supply with storage (HiGHS)
  grid_points.py   regular screening grid inside the six countries
  screening.py     validation, 14 sites, case studies, regional grid
  figures.py       map and case study figures (written to figures/)
  export_web.py    packs profiles for the browser demo
data/
  sites.json       14 industrial hydrogen users and their coordinates
  processed/       results (JSON)
docs/              the web demo (static, no build step)
```

## Run it

```
pip install -r requirements.txt
python engine/weather.py data/sites.json data/raw 2019 2023
python engine/weather.py data/validation_sites.json data/raw 2019 2023
python engine/grid_points.py data/ne_50m_countries.geojson data/grid_points.json
python engine/weather.py data/grid_points.json data/raw_grid 2023 2023
python engine/screening.py
python engine/export_web.py
```

Raw weather files are not committed (about 220 MB); the weather commands download them again. Country outlines come from Natural Earth (`ne_50m_admin_0_countries.geojson`).

To view the demo locally: `python -m http.server --directory docs` and open http://localhost:8000.

## Method in short

- Weather: NASA POWER hourly data, 2019-2023 (MERRA-2 wind at 10 m and 50 m, CERES radiation).
- Wind: hourly shear to a 120 m hub, generic 4-5 MW power curve, 12% losses.
- Solar: single-axis tracking plant, DC/AC 1.3, pvlib.
- Electrolyser: 54 kWh/kg, hourly load = min(electrolyser size, wind + solar).
- Sizing: grid search over wind and solar capacity with local refinement; checked against a linear programme on the same data (within 0.1%).
- Flat supply: linear programme over 8,760 hours with hydrogen storage, HiGHS solver.
- Costs (base): wind 1,400 USD/kW (Khizi-Absheron), solar 1,140 USD/kW (Garadagh), electrolyser 1,950 USD/kW (IEA range for Chinese systems installed outside China), 8% cost of capital, 25/25/20 year lives.
- Grey hydrogen: 4.64 m3 gas and 8.86 kg CO2 per kg (76% reformer efficiency, IPCC factor 56.1 t CO2/TJ).

## Validation

Without calibration the model gives a 2019-2023 capacity factor of 40.4% at Khizi-Absheron wind farm (42.5% implied by the EBRD yield estimate of 893 GWh/yr) and 21.9% at Garadagh solar plant (24.8% implied by 500 GWh/yr). Both are a little low, so costs are on the conservative side.

## Limits

Screening level. Weather resolution is about 50 km; a plant study needs local measurements, grid and water connection, and the real turndown range of the reformer. Plant locations are approximate and taken from public sources.

## Author

Adam Mammadov, Baku Engineering University. Built for the CECECO Clean Energy Hackathon 2027 (green hydrogen track).

## License

MIT
