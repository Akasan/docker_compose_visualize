import { parse } from 'yaml';

export type PortMapping = {
  raw: string;
  hostIp?: string;
  published?: string;
  target: string;
  protocol: string;
};

export type DependsOn = {
  service: string;
  condition: string;
  required: boolean;
};

export type Link = { service: string; alias: string };

export type VolumeMount = {
  raw: string;
  type: 'volume' | 'bind' | 'tmpfs' | 'other';
  source?: string;
  target: string;
  readOnly: boolean;
};

export type Service = {
  name: string;
  raw: Record<string, unknown>;
  image?: string;
  build?: string;
  containerName?: string;
  hostname?: string;
  ports: PortMapping[];
  expose: string[];
  networks: Record<string, { aliases: string[] }>;
  networkMode?: string;
  dependsOn: DependsOn[];
  links: Link[];
  volumesFrom: string[];
  volumes: VolumeMount[];
  environment: Record<string, string>;
  command?: string;
  profiles: string[];
};

export type ComposeModel = {
  name?: string;
  services: Service[];
  networks: Record<string, Record<string, unknown>>;
  volumes: Record<string, Record<string, unknown>>;
  secrets: Record<string, unknown>;
  configs: Record<string, unknown>;
  warnings: string[];
};

export class ComposeParseError extends Error {}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const asObj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined =>
  v === undefined || v === null ? undefined : String(v);
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : v === undefined || v === null ? [] : [String(v)];

export function parseCompose(text: string): ComposeModel {
  let doc: unknown;
  try {
    doc = parse(text, { merge: true });
  } catch (e) {
    throw new ComposeParseError(`YAML parse error: ${(e as Error).message}`);
  }
  if (!isObj(doc)) throw new ComposeParseError('Top level must be a mapping.');
  if (!isObj(doc.services) || Object.keys(doc.services).length === 0) {
    throw new ComposeParseError('No "services" found.');
  }

  const warnings: string[] = [];
  const services = Object.entries(doc.services).map(([name, def]) =>
    parseService(name, asObj(def)),
  );
  const names = new Set(services.map((s) => s.name));

  for (const s of services) {
    for (const d of s.dependsOn) {
      if (!names.has(d.service)) warnings.push(`${s.name}: depends_on unknown service "${d.service}"`);
    }
    for (const l of s.links) {
      if (!names.has(l.service)) warnings.push(`${s.name}: links unknown service "${l.service}"`);
    }
    for (const v of s.volumesFrom) {
      if (!names.has(v)) warnings.push(`${s.name}: volumes_from unknown service "${v}"`);
    }
    const nm = s.networkMode?.match(/^service:(.+)$/);
    if (nm && !names.has(nm[1]!)) warnings.push(`${s.name}: network_mode unknown service "${nm[1]}"`);
    for (const net of Object.keys(s.networks)) {
      if (net !== 'default' && !(isObj(doc.networks) && net in doc.networks)) {
        warnings.push(`${s.name}: network "${net}" is not declared in top-level networks`);
      }
    }
  }

  return {
    name: str(doc.name),
    services,
    networks: Object.fromEntries(
      Object.entries(asObj(doc.networks)).map(([k, v]) => [k, asObj(v)]),
    ),
    volumes: Object.fromEntries(
      Object.entries(asObj(doc.volumes)).map(([k, v]) => [k, asObj(v)]),
    ),
    secrets: asObj(doc.secrets),
    configs: asObj(doc.configs),
    warnings,
  };
}

function parseService(name: string, def: Obj): Service {
  const build = isObj(def.build)
    ? [str(def.build.context) ?? '.', str(def.build.dockerfile)].filter(Boolean).join(' / ')
    : str(def.build);
  const networkMode = str(def.network_mode);

  return {
    name,
    raw: def,
    image: str(def.image),
    build,
    containerName: str(def.container_name),
    hostname: str(def.hostname),
    ports: (Array.isArray(def.ports) ? def.ports : []).map(parsePort),
    expose: strList(def.expose),
    networks: parseNetworks(def.networks, networkMode),
    networkMode,
    dependsOn: parseDependsOn(def.depends_on),
    links: strList(def.links).map((l) => {
      const [service, alias] = l.split(':');
      return { service: service!, alias: alias ?? service! };
    }),
    volumesFrom: strList(def.volumes_from).map((v) => v.replace(/^service:/, '').split(':')[0]!),
    volumes: (Array.isArray(def.volumes) ? def.volumes : []).map(parseVolume),
    environment: parseEnvironment(def.environment),
    command: [def.entrypoint, def.command]
      .map((c) => (Array.isArray(c) ? c.join(' ') : str(c)))
      .filter(Boolean)
      .join(' ') || undefined,
    profiles: strList(def.profiles),
  };
}

export function parsePort(p: unknown): PortMapping {
  if (isObj(p)) {
    return {
      raw: JSON.stringify(p),
      hostIp: str(p.host_ip),
      published: str(p.published),
      target: str(p.target) ?? '?',
      protocol: str(p.protocol) ?? 'tcp',
    };
  }
  const raw = String(p);
  const [spec, protocol = 'tcp'] = raw.split('/');
  // IPv6 host IPs are bracketed, e.g. "[::1]:8080:80".
  const ipv6 = spec!.match(/^\[([^\]]+)\]:(.*)$/);
  const parts = ipv6 ? [ipv6[1]!, ...ipv6[2]!.split(':')] : spec!.split(':');
  const target = parts.pop()!;
  const published = parts.pop();
  const hostIp = parts.pop();
  return { raw, hostIp, published: published || undefined, target, protocol };
}

function parseNetworks(v: unknown, networkMode: string | undefined): Service['networks'] {
  if (Array.isArray(v)) return Object.fromEntries(v.map((n) => [String(n), { aliases: [] }]));
  if (isObj(v)) {
    return Object.fromEntries(
      Object.entries(v).map(([n, cfg]) => [n, { aliases: strList(asObj(cfg).aliases) }]),
    );
  }
  return networkMode ? {} : { default: { aliases: [] } };
}

function parseDependsOn(v: unknown): DependsOn[] {
  if (Array.isArray(v)) {
    return v.map((s) => ({ service: String(s), condition: 'service_started', required: true }));
  }
  return Object.entries(asObj(v)).map(([service, cfg]) => {
    const c = asObj(cfg);
    return {
      service,
      condition: str(c.condition) ?? 'service_started',
      required: c.required !== false,
    };
  });
}

function parseVolume(v: unknown): VolumeMount {
  if (isObj(v)) {
    const type = str(v.type);
    return {
      raw: JSON.stringify(v),
      type: type === 'volume' || type === 'bind' || type === 'tmpfs' ? type : 'other',
      source: str(v.source),
      target: str(v.target) ?? '?',
      readOnly: v.read_only === true,
    };
  }
  const raw = String(v);
  const parts = raw.split(':');
  if (parts.length === 1) return { raw, type: 'volume', target: parts[0]!, readOnly: false };
  const [source, target, mode = ''] = parts;
  const isPath = /^[./~]/.test(source!) || source!.includes('/');
  return {
    raw,
    type: isPath ? 'bind' : 'volume',
    source,
    target: target!,
    readOnly: mode.split(',').includes('ro'),
  };
}

function parseEnvironment(v: unknown): Record<string, string> {
  if (Array.isArray(v)) {
    return Object.fromEntries(
      v.map((e) => {
        const s = String(e);
        const i = s.indexOf('=');
        return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
      }),
    );
  }
  return Object.fromEntries(Object.entries(asObj(v)).map(([k, val]) => [k, str(val) ?? '']));
}
