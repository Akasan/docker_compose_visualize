import type { ComposeModel, Service } from './compose';

export type EdgeKind =
  | 'depends_on'
  | 'communication'
  | 'link'
  | 'network_mode'
  | 'volumes_from'
  | 'published_port'
  | 'shared_network'
  | 'volume';

export type GraphNode =
  | { id: string; kind: 'service'; service: Service }
  | { id: string; kind: 'host' }
  | { id: string; kind: 'volume'; volume: string };

export type GraphEdge = {
  id: string;
  kind: EdgeKind;
  source: string;
  target: string;
  label: string;
  evidence: string[];
  /** false when the two services have no network in common, so the traffic cannot flow. */
  reachable: boolean;
};

export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

export const HOST_ID = '__host__';
export const serviceId = (name: string) => `svc:${name}`;
export const volumeId = (name: string) => `vol:${name}`;

export function buildGraph(model: ComposeModel): Graph {
  const byName = new Map(model.services.map((s) => [s.name, s]));
  const nodes: GraphNode[] = model.services.map((s) => ({
    id: serviceId(s.name),
    kind: 'service',
    service: s,
  }));
  const edges: GraphEdge[] = [];
  const add = (e: Omit<GraphEdge, 'id' | 'reachable'> & { reachable?: boolean }) =>
    edges.push({ reachable: true, ...e, id: `${e.kind}:${e.source}->${e.target}:${edges.length}` });
  const reach = (a: Service, b: Service) => canReach(a, b, byName);

  for (const s of model.services) {
    const src = serviceId(s.name);

    for (const d of s.dependsOn) {
      if (!byName.has(d.service)) continue;
      add({
        kind: 'depends_on',
        source: src,
        target: serviceId(d.service),
        label: d.condition === 'service_started' ? '' : d.condition.replace(/^service_/, ''),
        evidence: [`depends_on: ${d.service} (condition: ${d.condition}${d.required ? '' : ', required: false'})`],
      });
    }

    for (const l of s.links) {
      const t = byName.get(l.service);
      if (!t) continue;
      add({
        kind: 'link',
        source: src,
        target: serviceId(t.name),
        label: l.alias === l.service ? 'link' : `link as ${l.alias}`,
        evidence: [`links: ${l.service}${l.alias === l.service ? '' : `:${l.alias}`}`],
        reachable: reach(s, t),
      });
    }

    const nm = s.networkMode?.match(/^service:(.+)$/)?.[1];
    if (nm && byName.has(nm)) {
      add({
        kind: 'network_mode',
        source: src,
        target: serviceId(nm),
        label: 'shares netns',
        evidence: [`network_mode: service:${nm}`],
      });
    }

    for (const v of s.volumesFrom) {
      if (!byName.has(v)) continue;
      add({
        kind: 'volumes_from',
        source: src,
        target: serviceId(v),
        label: 'volumes_from',
        evidence: [`volumes_from: ${v}`],
      });
    }

    for (const c of inferCommunication(s, model.services)) {
      const t = byName.get(c.target)!;
      add({
        kind: 'communication',
        source: src,
        target: serviceId(c.target),
        label: c.ports.length ? `:${c.ports.join(', :')}` : '',
        evidence: c.evidence,
        reachable: reach(s, t),
      });
    }

    const published = s.ports.filter((p) => p.published);
    if (published.length) {
      add({
        kind: 'published_port',
        source: HOST_ID,
        target: src,
        label: published.map((p) => `${p.published}→${p.target}`).join(', '),
        evidence: published.map((p) => `ports: ${p.raw}`),
      });
    }
  }

  if (edges.some((e) => e.kind === 'published_port')) nodes.unshift({ id: HOST_ID, kind: 'host' });

  for (const [i, a] of model.services.entries()) {
    for (const b of model.services.slice(i + 1)) {
      const shared = sharedNetworks(a, b, byName);
      if (!shared.length) continue;
      add({
        kind: 'shared_network',
        source: serviceId(a.name),
        target: serviceId(b.name),
        label: shared.join(', '),
        evidence: shared.map((n) => `both on network "${n}"`),
      });
    }
  }

  const volumeNames = new Set(Object.keys(model.volumes));
  for (const s of model.services) {
    for (const v of s.volumes) {
      if (v.type !== 'volume' || !v.source) continue;
      volumeNames.add(v.source);
      add({
        kind: 'volume',
        source: serviceId(s.name),
        target: volumeId(v.source),
        label: v.target + (v.readOnly ? ' (ro)' : ''),
        evidence: [`volumes: ${v.raw}`],
      });
    }
  }
  for (const v of volumeNames) nodes.push({ id: volumeId(v), kind: 'volume', volume: v });

  return { nodes, edges };
}

/** Networks a service is attached to, following `network_mode: service:x`. */
export function effectiveNetworks(s: Service, byName: Map<string, Service>, seen = new Set<string>()): string[] {
  const nm = s.networkMode?.match(/^service:(.+)$/)?.[1];
  const parent = nm ? byName.get(nm) : undefined;
  if (parent && !seen.has(s.name)) {
    seen.add(s.name);
    return effectiveNetworks(parent, byName, seen);
  }
  return Object.keys(s.networks);
}

function sharedNetworks(a: Service, b: Service, byName: Map<string, Service>): string[] {
  const nb = new Set(effectiveNetworks(b, byName));
  return effectiveNetworks(a, byName).filter((n) => nb.has(n));
}

function canReach(a: Service, b: Service, byName: Map<string, Service>): boolean {
  if (a.networkMode === 'host' || b.networkMode === 'host') return true;
  return sharedNetworks(a, b, byName).length > 0;
}

type Candidate = { host: string; port?: string; where: string };

const HOSTISH_KEY = /(HOST|ADDR|SERVER|ENDPOINT|BROKER|URL|URI|SERVICE|NODES?|PEERS?|UPSTREAM|BACKEND)/i;
const URL_AUTHORITY = /[a-z][\w+.-]*:\/\/([^/?#\s"']+)/gi;
const HOST_PORT = /(?:^|[\s,;=("'])([A-Za-z][\w.-]*):(\d{1,5})(?=$|[\s,;/)"'])/g;

function candidatesIn(text: string, where: string, bareIsHost: boolean): Candidate[] {
  const out: Candidate[] = [];
  for (const m of text.matchAll(URL_AUTHORITY)) {
    const authority = m[1]!.slice(m[1]!.lastIndexOf('@') + 1);
    for (const hp of authority.split(',')) {
      const [host, port] = hp.split(':');
      if (host) out.push({ host, port: port || undefined, where });
    }
  }
  for (const m of text.matchAll(HOST_PORT)) out.push({ host: m[1]!, port: m[2], where });
  if (bareIsHost) {
    for (const tok of text.split(/[\s,;]+/)) {
      const m = tok.match(/^([A-Za-z][\w.-]*)(?::(\d{1,5}))?$/);
      if (m) out.push({ host: m[1]!, port: m[2], where });
    }
  }
  return out;
}

/**
 * Finds services that `s` likely talks to, by matching hostnames that appear in its
 * environment values and command line against other services' names, container names,
 * hostnames, network aliases, and `links` aliases.
 */
export function inferCommunication(
  s: Service,
  all: Service[],
): { target: string; ports: string[]; evidence: string[] }[] {
  const hostToService = new Map<string, string>();
  for (const t of all) {
    if (t.name === s.name) continue;
    const names = [t.name, t.containerName, t.hostname, ...Object.values(t.networks).flatMap((n) => n.aliases)];
    for (const n of names) if (n) hostToService.set(n.toLowerCase(), t.name);
  }
  for (const l of s.links) if (l.service !== s.name) hostToService.set(l.alias.toLowerCase(), l.service);

  const candidates: Candidate[] = [];
  for (const [k, v] of Object.entries(s.environment)) {
    candidates.push(...candidatesIn(v, `environment ${k}=${v}`, HOSTISH_KEY.test(k)));
  }
  if (s.command) candidates.push(...candidatesIn(s.command, `command: ${s.command}`, false));

  const found = new Map<string, { ports: Set<string>; evidence: Set<string> }>();
  for (const c of candidates) {
    const target = hostToService.get(c.host.toLowerCase());
    if (!target) continue;
    const entry = found.get(target) ?? { ports: new Set(), evidence: new Set() };
    found.set(target, entry);
    if (c.port) entry.ports.add(c.port);
    entry.evidence.add(c.where);
  }

  return [...found].map(([target, { ports, evidence }]) => ({
    target,
    ports: [...ports],
    evidence: [...evidence],
  }));
}
