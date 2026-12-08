# oluwadamme.github.io

Portfolio of Damilola Adeniyi, electrical engineer: interactive results from two power-system studies.

- **[Solar mini-grid](minigrid.html)**: [village-minigrid](https://github.com/oluwadamme/village-minigrid), a PyPSA least-cost design for an off-grid Nigerian village. Hourly dispatch explorer, cost comparison, foresight check and sensitivity runs.
- **[meter-trust](meter-trust.html)**: [meter-trust](https://github.com/oluwadamme/meter-trust), a pandapower LV-feeder study of meter faults, communication loss, real load changes and false-data attacks. Feeder replay and detector scoreboard.

A static site: plain HTML, CSS and JavaScript, with [Plotly.js](https://github.com/plotly/plotly.js) 4.1.1 (MIT licence) in `assets/js/`. No build step.

## Where the numbers come from

Every figure on the project pages is read at run time from `data/`, which is exported from the projects' own code and outputs:

| Data | Exported by | From |
|---|---|---|
| `data/minigrid/*.json` | `tools/export_minigrid.py` | village-minigrid @ 52e1d3c: results tables, sensitivity runs; hourly dispatch re-solved with the project's own model |
| `data/metertrust/*.json` | `tools/export_metertrust.py` | meter-trust @ cbba94e: feeder, detection results, example days |

Each JSON file records its source repo, commit and files. `tools/check_site.py` recomputes the home-page figures from `data/`, cross-checks the hourly files against the summary tables, and fails on any number in the page text without a declared source.

## Run locally

```bash
python3 -m http.server 8000
python3 tools/check_site.py
```

To regenerate the data, check out both projects next to this repo and run each export with that project's environment:

```bash
../village-minigrid/.venv/bin/python tools/export_minigrid.py
../meter-trust/.venv/bin/python tools/export_metertrust.py
```
