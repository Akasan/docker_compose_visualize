import { describe, expect, it } from 'vitest';
import { ComposeParseError, parseCompose, parsePort } from '../src/compose';
import { buildGraph, HOST_ID, serviceId } from '../src/graph';

const edgesOf = (yaml: string, kind?: string) =>
  buildGraph(parseCompose(yaml))
    .edges.filter((e) => !kind || e.kind === kind)
    .map((e) => `${e.source}->${e.target}${e.label ? ` [${e.label}]` : ''}${e.reachable ? '' : ' !'}`);

describe('parseCompose', () => {
  it('rejects invalid YAML and files without services', () => {
    expect(() => parseCompose('services: [')).toThrow(ComposeParseError);
    expect(() => parseCompose('version: "3"')).toThrow(/No "services"/);
  });

  it('normalizes short and long depends_on, environment list and map', () => {
    const m = parseCompose(`
services:
  a:
    depends_on: [b]
    environment: [X=1, "Y=a=b", Z]
  b:
    depends_on:
      c: { condition: service_healthy, required: false }
    environment: { N: 5, E: null }
  c: {}
`);
    const [a, b] = m.services;
    expect(a!.dependsOn).toEqual([{ service: 'b', condition: 'service_started', required: true }]);
    expect(a!.environment).toEqual({ X: '1', Y: 'a=b', Z: '' });
    expect(b!.dependsOn).toEqual([{ service: 'c', condition: 'service_healthy', required: false }]);
    expect(b!.environment).toEqual({ N: '5', E: '' });
  });

  it('resolves YAML anchors and merge keys', () => {
    const m = parseCompose(`
x-common: &common
  environment: { REDIS_HOST: cache }
services:
  api: { <<: *common, image: api }
  cache: { image: redis }
`);
    expect(m.services[0]!.environment).toEqual({ REDIS_HOST: 'cache' });
  });

  it('warns about references to unknown services and undeclared networks', () => {
    const m = parseCompose(`
services:
  a: { depends_on: [ghost], networks: [back] }
`);
    expect(m.warnings).toEqual([
      'a: depends_on unknown service "ghost"',
      'a: network "back" is not declared in top-level networks',
    ]);
  });
});

describe('parsePort', () => {
  it.each([
    ['80', { published: undefined, target: '80', hostIp: undefined, protocol: 'tcp' }],
    ['8080:80', { published: '8080', target: '80', hostIp: undefined, protocol: 'tcp' }],
    ['127.0.0.1:8080:80/udp', { published: '8080', target: '80', hostIp: '127.0.0.1', protocol: 'udp' }],
    ['[::1]:5432:5432', { published: '5432', target: '5432', hostIp: '::1', protocol: 'tcp' }],
  ])('%s', (raw, expected) => {
    expect(parsePort(raw)).toMatchObject(expected);
  });

  it('long syntax', () => {
    expect(parsePort({ target: 80, published: '8080', protocol: 'tcp' })).toMatchObject({
      published: '8080',
      target: '80',
    });
  });
});

describe('buildGraph', () => {
  it('draws depends_on with non-default conditions as labels', () => {
    expect(
      edgesOf(
        `
services:
  web: { depends_on: { db: { condition: service_healthy } , cache: {} } }
  db: {}
  cache: {}
`,
        'depends_on',
      ),
    ).toEqual(['svc:web->svc:db [healthy]', 'svc:web->svc:cache']);
  });

  it('infers communication from URLs, host:port, and host-like env keys', () => {
    expect(
      edgesOf(
        `
services:
  api:
    environment:
      DATABASE_URL: postgres://user:pw@postgres:5432/app
      REDIS_HOST: cache
      KAFKA_BROKERS: kafka-1:9092,kafka-2:9092
    command: ["--search", "http://search:9200"]
  postgres: { image: postgres }
  cache: { image: redis, expose: ["6379"] }
  kafka-1: {}
  kafka-2: {}
  search: { container_name: search }
`,
        'communication',
      ),
    ).toEqual([
      'svc:api->svc:postgres [:5432]',
      'svc:api->svc:cache',
      'svc:api->svc:kafka-1 [:9092]',
      'svc:api->svc:kafka-2 [:9092]',
      'svc:api->svc:search [:9200]',
    ]);
  });

  it('does not treat a URL scheme or an unrelated env value as a hostname', () => {
    expect(
      edgesOf(
        `
services:
  api:
    environment:
      DB_URL: postgres://db:5432/app
      POSTGRES_DB: app
      MODE: worker
  postgres: {}
  db: {}
  app: {}
  worker: {}
`,
        'communication',
      ),
    ).toEqual(['svc:api->svc:db [:5432]']);
  });

  it('matches network aliases and links aliases', () => {
    expect(
      edgesOf(
        `
services:
  api:
    links: ["legacy:old"]
    environment: { A: "http://old:80", B: "tcp://primary-db:3306" }
  legacy: {}
  mysql:
    networks:
      default: { aliases: [primary-db] }
`,
        'communication',
      ),
    ).toEqual(['svc:api->svc:legacy [:80]', 'svc:api->svc:mysql [:3306]']);
  });

  it('flags communication between services with no network in common', () => {
    expect(
      edgesOf(
        `
services:
  web:
    networks: [front]
    environment: { API_URL: http://api:3000 }
  api:
    networks: [back]
networks: { front: {}, back: {} }
`,
        'communication',
      ),
    ).toEqual(['svc:web->svc:api [:3000] !']);
  });

  it('treats network_mode service:x as joining x networks', () => {
    const g = buildGraph(
      parseCompose(`
services:
  vpn: { networks: [back] }
  app:
    network_mode: service:vpn
    environment: { DB_HOST: db }
  db: { networks: [back] }
networks: { back: {} }
`),
    );
    expect(g.edges.filter((e) => e.kind !== 'shared_network').map((e) => [e.kind, e.target, e.reachable])).toEqual([
      ['network_mode', serviceId('vpn'), true],
      ['communication', serviceId('db'), true],
    ]);
  });

  it('adds a host node only when some port is published', () => {
    const withPorts = buildGraph(parseCompose('services: { web: { ports: ["8080:80", "9000"] } }'));
    expect(withPorts.nodes[0]!.id).toBe(HOST_ID);
    expect(withPorts.edges.map((e) => e.label)).toEqual(['8080→80']);

    const without = buildGraph(parseCompose('services: { web: { expose: ["80"] } }'));
    expect(without.nodes.map((n) => n.id)).toEqual([serviceId('web')]);
  });

  it('connects named volumes but not bind mounts', () => {
    expect(
      edgesOf(
        `
services:
  db: { volumes: ["pgdata:/var/lib/postgresql/data", "./init:/docker-entrypoint-initdb.d:ro"] }
volumes: { pgdata: {} }
`,
        'volume',
      ),
    ).toEqual(['svc:db->vol:pgdata [/var/lib/postgresql/data]']);
  });
});
