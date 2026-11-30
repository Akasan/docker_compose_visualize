# Compose Visualizer

English | [日本語](README.ja.md)

A browser-based tool that loads a docker compose file and visualizes its services, their configuration, and the dependencies and communication paths between them. Everything runs inside the browser; your file is never sent anywhere.

## Usage

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # outputs static files to dist/ (can be served by any static host)
npm test
```

You can load a compose file in any of the following ways:

- The "Open file" button (「ファイルを開く」)
- Drag and drop onto the page
- Paste into or edit directly in the editor on the left (the graph re-renders as you type)

Click a node to show that service's configuration and its connections in the right panel. Click an edge to show the evidence used to infer that relationship.

## Visualized relationships

| Type | Source |
| --- | --- |
| Communication (inferred) | Another service's hostname appears in an `environment` value or in `command` / `entrypoint`. URLs (`postgres://db:5432`), `host:port`, and values of hostname-like keys (`*_HOST`, `*_URL`, `*_SERVER`, etc.) are matched against service names, `container_name`, `hostname`, network aliases, and `links` aliases |
| depends_on | `depends_on` (short and long syntax; `condition` is shown as a label) |
| links | `links` |
| network_mode | `network_mode: service:<name>` |
| volumes_from | `volumes_from` |
| Published ports | Ports published to the host via `ports` (from the HOST node) |
| Same network | Services that belong to the same network (hidden by default) |
| Named volumes | Named volumes mounted by a service (hidden by default) |

If the two ends of an inferred communication or `links` edge share no common network, the edge is drawn in red and listed in the warnings. A service with `network_mode: service:x` is treated as belonging to x's networks.

## Limitations

- `${VAR}` variable interpolation, the contents of `env_file`, and `extends` / `include` are not resolved.
- Communication inference is heuristic. It cannot detect connection targets hard-coded in application code or hostnames assembled at runtime.
