import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from 'cytoscape';
import dagre from 'cytoscape-dagre';
import { EDGE_KINDS, UNREACHABLE_COLOR } from './edgeKinds';
import type { EdgeKind, Graph, GraphEdge, GraphNode } from './graph';

cytoscape.use(dagre);

export type LayoutName = 'dagre-LR' | 'dagre-TB' | 'cose' | 'circle';

export type Selection =
  | { kind: 'none' }
  | { kind: 'node'; node: GraphNode }
  | { kind: 'edge'; edge: GraphEdge };

const FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

function nodeLabel(n: GraphNode): string {
  switch (n.kind) {
    case 'host':
      return 'HOST';
    case 'volume':
      return `⛁ ${n.volume}`;
    case 'service': {
      const { image, build } = n.service;
      const sub = image ? image.split('/').pop()! : build ? `build ${build.split(' / ')[0]}` : '';
      return sub ? `${n.service.name}\n${sub}` : n.service.name;
    }
  }
}

function toElements(g: Graph): ElementDefinition[] {
  const nodes = g.nodes.map((n): ElementDefinition => {
    const label = nodeLabel(n);
    const longest = Math.max(...label.split('\n').map((l) => l.length));
    return {
      group: 'nodes',
      data: { id: n.id, label, width: Math.max(90, longest * 7.6 + 24) },
      classes: n.kind,
    };
  });
  const edges = g.edges.map(
    (e): ElementDefinition => ({
      group: 'edges',
      data: { id: e.id, source: e.source, target: e.target, label: e.reachable ? e.label : `⚠ ${e.label}`.trim() },
      classes: [e.kind, e.reachable ? '' : 'unreachable'].join(' ').trim(),
    }),
  );
  return [...nodes, ...edges];
}

const stylesheet: StylesheetJson = [
  {
    selector: 'node',
    style: {
      label: 'data(label)',
      'text-wrap': 'wrap',
      'text-valign': 'center',
      'text-halign': 'center',
      'font-family': FONT,
      'font-size': 12,
      color: '#e2e8f0',
      width: 'data(width)',
      height: 46,
      shape: 'round-rectangle',
      'background-color': '#1e293b',
      'border-width': 1.5,
      'border-color': '#475569',
      'transition-property': 'opacity, border-color',
      'transition-duration': 150,
    },
  },
  {
    selector: 'node.host',
    style: {
      shape: 'round-diamond',
      width: 84,
      height: 64,
      'background-color': '#064e3b',
      'border-color': '#34d399',
      'font-weight': 'bold',
    },
  },
  {
    selector: 'node.volume',
    style: {
      shape: 'barrel',
      height: 34,
      'background-color': '#2a2118',
      'border-color': '#d6a36a',
      color: '#f5deb3',
    },
  },
  { selector: 'node:selected', style: { 'border-color': '#f8fafc', 'border-width': 2.5 } },
  {
    selector: 'edge',
    style: {
      width: 1.8,
      'curve-style': 'bezier',
      label: 'data(label)',
      'font-family': FONT,
      'font-size': 10,
      color: '#cbd5e1',
      'text-background-color': '#0b1120',
      'text-background-opacity': 0.85,
      'text-background-padding': '2px',
      'text-rotation': 'autorotate',
      'arrow-scale': 0.9,
      'transition-property': 'opacity',
      'transition-duration': 150,
    },
  },
  ...Object.entries(EDGE_KINDS).map(([kind, spec]) => ({
    selector: `edge.${kind}`,
    style: {
      'line-color': spec.color,
      'target-arrow-color': spec.color,
      'target-arrow-shape': spec.arrow ? 'triangle' : 'none',
      'line-style': spec.line,
      ...(kind === 'shared_network' ? { width: 1, 'line-opacity': 0.6, 'curve-style': 'haystack' } : {}),
    },
  })),
  {
    selector: 'edge.unreachable',
    style: { 'line-color': UNREACHABLE_COLOR, 'target-arrow-color': UNREACHABLE_COLOR, color: '#fecdd3' },
  },
  { selector: 'edge:selected', style: { width: 3.5 } },
  { selector: '.faded', style: { opacity: 0.12 } },
  { selector: '.kind-hidden', style: { display: 'none' } },
] as StylesheetJson;

const MAX_FIT_ZOOM = 1.25;
const PADDING = 30;

function layoutOptions(name: LayoutName): cytoscape.LayoutOptions {
  const common = { animate: false, fit: false };
  if (name.startsWith('dagre')) {
    return { ...common, name: 'dagre', rankDir: name.endsWith('LR') ? 'LR' : 'TB', nodeSep: 28, rankSep: 90, edgeSep: 20 } as cytoscape.LayoutOptions;
  }
  if (name === 'cose') {
    return { ...common, name: 'cose', nodeRepulsion: () => 9000, idealEdgeLength: () => 140 } as cytoscape.LayoutOptions;
  }
  return { ...common, name: 'circle' };
}

export class GraphView {
  private cy: Core;
  private graph: Graph = { nodes: [], edges: [] };
  private hidden = new Set<EdgeKind>(
    (Object.keys(EDGE_KINDS) as EdgeKind[]).filter((k) => !EDGE_KINDS[k].visibleByDefault),
  );
  layout: LayoutName = 'dagre-LR';

  constructor(container: HTMLElement, private onSelect: (s: Selection) => void) {
    this.cy = cytoscape({ container, style: stylesheet, minZoom: 0.15, maxZoom: 3 });
    this.cy.on('tap', (evt) => {
      if (evt.target === this.cy) return this.select({ kind: 'none' });
      const id = evt.target.id() as string;
      const node = this.graph.nodes.find((n) => n.id === id);
      if (node) return this.select({ kind: 'node', node });
      const edge = this.graph.edges.find((e) => e.id === id);
      if (edge) this.select({ kind: 'edge', edge });
    });
  }

  isHidden(kind: EdgeKind): boolean {
    return this.hidden.has(kind);
  }

  render(graph: Graph): void {
    this.graph = graph;
    this.cy.elements().remove();
    this.cy.add(toElements(graph));
    this.applyVisibility();
    this.runLayout();
    this.onSelect({ kind: 'none' });
  }

  setKindVisible(kind: EdgeKind, visible: boolean): void {
    if (visible) this.hidden.delete(kind);
    else this.hidden.add(kind);
    this.applyVisibility();
    if (kind === 'volume' || kind === 'published_port') this.runLayout();
  }

  setLayout(name: LayoutName): void {
    this.layout = name;
    this.runLayout();
  }

  /** Fits the visible graph, but never zooms a small graph past MAX_FIT_ZOOM. */
  fit(): void {
    this.cy.resize();
    const eles = this.cy.elements().not('.kind-hidden');
    this.cy.fit(eles, PADDING);
    if (this.cy.zoom() > MAX_FIT_ZOOM) {
      this.cy.zoom(MAX_FIT_ZOOM);
      this.cy.center(eles);
    }
  }

  selectService(id: string): void {
    const node = this.graph.nodes.find((n) => n.id === id);
    if (!node) return;
    this.cy.$(':selected').unselect();
    this.cy.getElementById(id).select();
    this.select({ kind: 'node', node });
  }

  png(): string {
    return this.cy.png({ full: true, scale: 2, bg: '#0b1120' });
  }

  private select(s: Selection): void {
    this.cy.elements().removeClass('faded');
    if (s.kind === 'node') {
      const n = this.cy.getElementById(s.node.id);
      this.cy.elements().not(n.closedNeighborhood()).addClass('faded');
    } else if (s.kind === 'edge') {
      const e = this.cy.getElementById(s.edge.id);
      this.cy.elements().not(e.union(e.connectedNodes())).addClass('faded');
    }
    this.onSelect(s);
  }

  private applyVisibility(): void {
    this.cy.batch(() => {
      this.cy.elements().removeClass('kind-hidden');
      for (const kind of this.hidden) this.cy.edges(`.${kind}`).addClass('kind-hidden');
      if (this.hidden.has('volume')) this.cy.nodes('.volume').addClass('kind-hidden');
      if (this.hidden.has('published_port')) this.cy.nodes('.host').addClass('kind-hidden');
    });
  }

  private runLayout(): void {
    // Undirected "same network" edges would pull dagre ranks around without meaning anything.
    const eles = this.cy.elements().not('.kind-hidden, edge.shared_network');
    eles.layout(layoutOptions(this.layout)).run();
    this.fit();
  }
}
