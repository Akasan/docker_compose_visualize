import { stringify } from 'yaml';
import type { ComposeModel, Service } from './compose';
import { EDGE_KINDS, UNREACHABLE_COLOR } from './edgeKinds';
import { effectiveNetworks, HOST_ID, serviceId, type Graph, type GraphEdge } from './graph';
import type { Selection } from './render';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const SECRET_KEY = /(PASS|SECRET|TOKEN|KEY|CREDENTIAL|PRIVATE)/i;

const section = (title: string, body: string, count?: number) =>
  body
    ? `<section><h3>${esc(title)}${count === undefined ? '' : ` <span class="count">${count}</span>`}</h3>${body}</section>`
    : '';

const table = (rows: [string, string][]) =>
  rows.length
    ? `<table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>`
    : '';

const chip = (text: string, cls = '') => `<span class="chip ${cls}">${esc(text)}</span>`;

const serviceLink = (id: string) => {
  if (id === HOST_ID) return '<span class="ref host">HOST</span>';
  if (id.startsWith('vol:')) return `<span class="ref vol">⛁ ${esc(id.slice(4))}</span>`;
  const name = id.slice(4);
  return `<a href="#" class="ref" data-service="${esc(id)}">${esc(name)}</a>`;
};

function edgeRow(e: GraphEdge, perspective: 'out' | 'in'): string {
  const spec = EDGE_KINDS[e.kind];
  const other = perspective === 'out' ? e.target : e.source;
  const color = e.reachable ? spec.color : UNREACHABLE_COLOR;
  return `<li>
    <span class="swatch" style="--c:${color}"></span>
    <span class="kind">${esc(spec.title)}</span>
    ${perspective === 'out' ? '→' : '←'} ${serviceLink(other)}
    ${e.label ? `<code>${esc(e.label)}</code>` : ''}
    ${e.reachable ? '' : '<span class="warn">共有ネットワークなし</span>'}
  </li>`;
}

function envTable(env: Record<string, string>): string {
  return table(
    Object.entries(env).map(([k, v]) => [
      esc(k),
      SECRET_KEY.test(k) && v
        ? `<button class="secret" data-value="${esc(v)}" title="クリックで表示">••••••</button>`
        : `<code>${esc(v)}</code>`,
    ]),
  );
}

export function renderOverview(model: ComposeModel, graph: Graph): string {
  const byName = new Map(model.services.map((s) => [s.name, s]));
  const members = new Map<string, string[]>();
  for (const s of model.services) {
    for (const n of effectiveNetworks(s, byName)) members.set(n, [...(members.get(n) ?? []), s.name]);
  }
  for (const n of Object.keys(model.networks)) if (!members.has(n)) members.set(n, []);

  const counts = new Map<string, number>();
  for (const e of graph.edges) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const warnings = [
    ...model.warnings,
    ...graph.edges
      .filter((e) => !e.reachable)
      .map((e) => `${e.source.slice(4)} → ${e.target.slice(4)}: ${EDGE_KINDS[e.kind].title} だが共有ネットワークがない`),
  ];

  return `
    <h2>${esc(model.name ?? 'Compose project')}</h2>
    <p class="muted">ノードやエッジをクリックすると詳細を表示します。</p>
    <div class="stats">
      <div><b>${model.services.length}</b><span>services</span></div>
      <div><b>${members.size}</b><span>networks</span></div>
      <div><b>${Object.keys(model.volumes).length}</b><span>volumes</span></div>
      <div><b>${counts.get('communication') ?? 0}</b><span>推定通信</span></div>
    </div>
    ${section(
      '警告',
      warnings.length ? `<ul class="warnings">${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '',
      warnings.length || undefined,
    )}
    ${section(
      'Services',
      `<ul class="plain">${model.services
        .map(
          (s) =>
            `<li>${serviceLink(serviceId(s.name))} <span class="muted">${esc(s.image ?? (s.build ? `build: ${s.build}` : ''))}</span></li>`,
        )
        .join('')}</ul>`,
      model.services.length,
    )}
    ${section(
      'Networks',
      table(
        [...members].map(([n, svcs]) => {
          const cfg = model.networks[n];
          const meta = cfg ? Object.entries(cfg).map(([k, v]) => chip(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)).join('') : '';
          return [esc(n), `${svcs.map((s) => serviceLink(serviceId(s))).join(', ') || '<span class="muted">(未使用)</span>'}${meta ? `<div>${meta}</div>` : ''}`];
        }),
      ),
    )}
    ${section(
      'Volumes',
      table(
        Object.keys(model.volumes).map((v) => {
          const users = graph.edges.filter((e) => e.kind === 'volume' && e.target === `vol:${v}`);
          return [esc(v), users.map((e) => `${serviceLink(e.source)} <code>${esc(e.label)}</code>`).join('<br>') || '<span class="muted">(未使用)</span>'];
        }),
      ),
    )}
    ${section('Secrets', Object.keys(model.secrets).map((s) => chip(s)).join(''))}
    ${section('Configs', Object.keys(model.configs).map((s) => chip(s)).join(''))}
  `;
}

export function renderService(s: Service, graph: Graph): string {
  const id = serviceId(s.name);
  const out = graph.edges.filter((e) => e.source === id && e.kind !== 'shared_network');
  const incoming = graph.edges.filter((e) => e.target === id && e.kind !== 'shared_network');

  const basics: [string, string][] = [];
  if (s.image) basics.push(['image', `<code>${esc(s.image)}</code>`]);
  if (s.build) basics.push(['build', `<code>${esc(s.build)}</code>`]);
  if (s.containerName) basics.push(['container_name', `<code>${esc(s.containerName)}</code>`]);
  if (s.hostname) basics.push(['hostname', `<code>${esc(s.hostname)}</code>`]);
  if (s.networkMode) basics.push(['network_mode', `<code>${esc(s.networkMode)}</code>`]);
  for (const k of ['restart', 'user', 'working_dir', 'platform', 'init', 'privileged']) {
    if (s.raw[k] !== undefined) basics.push([k, `<code>${esc(String(s.raw[k]))}</code>`]);
  }
  if (s.profiles.length) basics.push(['profiles', s.profiles.map((p) => chip(p)).join('')]);
  if (s.command) basics.push(['command', `<code>${esc(s.command)}</code>`]);

  const hc = s.raw.healthcheck as Record<string, unknown> | undefined;

  return `
    <h2>${esc(s.name)}</h2>
    ${table(basics)}
    ${section(
      '接続 (出力)',
      out.length ? `<ul class="edges">${out.map((e) => edgeRow(e, 'out')).join('')}</ul>` : '',
      out.length,
    )}
    ${section(
      '接続 (入力)',
      incoming.length ? `<ul class="edges">${incoming.map((e) => edgeRow(e, 'in')).join('')}</ul>` : '',
      incoming.length,
    )}
    ${section(
      'Ports',
      table(
        s.ports.map((p) => [
          p.published ? `${esc(p.hostIp ? `${p.hostIp}:` : '')}${esc(p.published)}` : '<span class="muted">(ランダム)</span>',
          `→ <code>${esc(p.target)}/${esc(p.protocol)}</code>`,
        ]),
      ),
      s.ports.length || undefined,
    )}
    ${section('Expose', s.expose.map((p) => chip(p)).join(''))}
    ${section(
      'Networks',
      table(Object.entries(s.networks).map(([n, c]) => [esc(n), c.aliases.map((a) => chip(`alias: ${a}`)).join('') || ''])),
    )}
    ${section(
      'Volumes',
      table(s.volumes.map((v) => [esc(v.source ?? `(${v.type})`), `→ <code>${esc(v.target)}</code> ${chip(v.type)}${v.readOnly ? chip('ro', 'warn') : ''}`])),
      s.volumes.length || undefined,
    )}
    ${section('Environment', envTable(s.environment), Object.keys(s.environment).length || undefined)}
    ${section('env_file', [s.raw.env_file].flat().filter(Boolean).map((f) => chip(typeof f === 'object' ? JSON.stringify(f) : String(f))).join(''))}
    ${section('Healthcheck', hc ? `<pre>${esc(stringify(hc).trim())}</pre>` : '')}
    <section>
      <details>
        <summary>すべての設定 (YAML)</summary>
        <pre>${esc(stringify({ [s.name]: s.raw }).trim())}</pre>
      </details>
    </section>
  `;
}

export function renderEdge(e: GraphEdge): string {
  const spec = EDGE_KINDS[e.kind];
  return `
    <h2><span class="swatch" style="--c:${e.reachable ? spec.color : UNREACHABLE_COLOR}"></span>${esc(spec.title)}</h2>
    <p class="muted">${esc(spec.description)}</p>
    <p class="route">${serviceLink(e.source)} ${spec.arrow ? '→' : '↔'} ${serviceLink(e.target)} ${e.label ? `<code>${esc(e.label)}</code>` : ''}</p>
    ${e.reachable ? '' : '<p class="warn block">両サービスに共通のネットワークがないため、この通信は到達できない可能性があります。</p>'}
    ${section('根拠', `<ul class="evidence">${e.evidence.map((x) => `<li><code>${esc(x)}</code></li>`).join('')}</ul>`)}
  `;
}

export function renderSelection(sel: Selection, model: ComposeModel, graph: Graph): string {
  if (sel.kind === 'edge') return renderEdge(sel.edge);
  if (sel.kind === 'node' && sel.node.kind === 'service') return renderService(sel.node.service, graph);
  return renderOverview(model, graph);
}
