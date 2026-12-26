# Beacon

Beacon is a Persian, right-to-left dashboard for managing HTTP monitors and viewing their status, daily statistics, and alerts.

## Run locally

Use a current browser, Node.js 24.18 or newer with npm for Prism, and Python 3 for the local web server. From the repository, start the mock API and frontend in separate terminals.

```sh
npx @stoplight/prism-cli mock http-monitor.yaml --port 4010
```

```sh
python3 -m http.server 4178 --bind 127.0.0.1
```

Open [Beacon](http://127.0.0.1:4178/) and sign in with `demo_user` and `example-password` to explore the OpenAPI examples.

Register or sign in, add up to 20 monitored URLs, and edit each monitor’s interval and failure threshold. Select a row to inspect its latest check, request statistics for a UTC date, or retrieve alert history. Reports are requested manually and belong to the selected monitor. Use `2026-12-05` to match the mock’s statistics example.

Beacon uses `http://localhost:4010` by default. To connect a different API, open **تنظیمات سرور** in the header and save its base URL. The assignment's Go backend uses `http://localhost:8080`.

Prism returns fixed OpenAPI examples and does not persist monitor changes, perform checks, or generate alerts. A successful add can show a receipt for a monitor that is absent from the refreshed list. Refreshing after an edit loads the original example values.

The [published UI review](https://bahramemami.github.io/beacon-ui-review/) is a separate snapshot with in-browser sample data. This submission uses the configured API through Fetch and does not include that preview adapter.

## Fonts

The dashboard serves [Vazirmatn](https://github.com/rastikerdar/vazirmatn), [Inter](https://github.com/rsms/inter), and [IBM Plex Mono](https://github.com/IBM/plex) locally. Their SIL Open Font License texts are in [fonts](fonts/).

## AI assistance

OpenAI Codex assisted with frontend code and API integration, visual design and branding, accessibility and responsive refinements, debugging, and writing and running browser and API regression tests. It also helped prepare the separate UI preview and this documentation.
