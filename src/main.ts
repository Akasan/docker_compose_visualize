import './style.css';
import { ComposeParseError, parseCompose, type ComposeModel } from './compose';
import { renderSelection } from './details';
import { EDGE_KINDS } from './edgeKinds';
import { buildGraph, type EdgeKind, type Graph } from './graph';
import { GraphView, type LayoutName } from './render';
import { SAMPLE } from './sample';

const STORAGE_KEY = 'compose-visualize:yaml';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const editor = $<HTMLTextAreaElement>('#editor');
const status = $('#status');
const details = $('#details');
const empty = $('#empty');

let current: { model: ComposeModel; graph: Graph } | undefined;

const view = new GraphView($('#cy'), (sel) => {
  if (!current) return;
  details.innerHTML = renderSelection(sel, current.model, current.graph);
  details.scrollTop = 0;
});

function load(text: string): void {
  localStorage.setItem(STORAGE_KEY, text);
  if (!text.trim()) {
    current = undefined;
    empty.hidden = false;
    status.textContent = '';
    details.innerHTML = '';
    view.render({ nodes: [], edges: [] });
    return;
  }
  try {
    const model = parseCompose(text);
    const graph = buildGraph(model);
    current = { model, graph };
    empty.hidden = true;
    status.className = 'ok';
    status.textContent = `${model.services.length} services / ${graph.edges.filter((e) => e.kind === 'communication').length} 推定通信`;
    view.render(graph);
  } catch (e) {
    status.className = 'error';
    status.textContent = e instanceof ComposeParseError ? e.message : `Error: ${(e as Error).message}`;
  }
}

function setText(text: string): void {
  editor.value = text;
  load(text);
}

let timer: number | undefined;
editor.addEventListener('input', () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => load(editor.value), 350);
});
editor.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
});

async function readFile(file: File): Promise<void> {
  setText(await file.text());
  $('#filename').textContent = file.name;
}

$<HTMLInputElement>('#file').addEventListener('change', (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) void readFile(file);
});
$('#sample').addEventListener('click', () => {
  $('#filename').textContent = 'sample';
  setText(SAMPLE);
});
$('#fit').addEventListener('click', () => view.fit());
$<HTMLSelectElement>('#layout').addEventListener('change', (e) =>
  view.setLayout((e.target as HTMLSelectElement).value as LayoutName),
);
$('#png').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = view.png();
  a.download = 'compose-graph.png';
  a.click();
});
$('#toggle-editor').addEventListener('click', () => {
  document.body.classList.toggle('editor-collapsed');
  setTimeout(() => view.fit(), 220);
});

const dropzone = $('#drop');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropzone.hidden = false;
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) dropzone.hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropzone.hidden = true;
  const file = e.dataTransfer?.files[0];
  if (file) void readFile(file);
});

details.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const ref = target.closest<HTMLElement>('[data-service]');
  if (ref) {
    e.preventDefault();
    view.selectService(ref.dataset.service!);
    return;
  }
  if (target.matches('button.secret')) {
    const revealed = target.classList.toggle('revealed');
    target.textContent = revealed ? target.dataset.value! : '••••••';
  }
});

const filters = $('#filters');
for (const [kind, spec] of Object.entries(EDGE_KINDS) as [EdgeKind, (typeof EDGE_KINDS)[EdgeKind]][]) {
  const label = document.createElement('label');
  label.title = spec.description;
  label.innerHTML = `<input type="checkbox" ${view.isHidden(kind) ? '' : 'checked'}>
    <svg width="26" height="10"><line x1="1" y1="5" x2="${spec.arrow ? 19 : 25}" y2="5" stroke="${spec.color}" stroke-width="2"
      stroke-dasharray="${spec.line === 'dashed' ? '5 3' : spec.line === 'dotted' ? '2 2' : ''}"/>${
        spec.arrow ? `<polygon points="18,1 25,5 18,9" fill="${spec.color}"/>` : ''
      }</svg>
    <span>${spec.title}</span>`;
  label.querySelector('input')!.addEventListener('change', (e) =>
    view.setKindVisible(kind, (e.target as HTMLInputElement).checked),
  );
  filters.append(label);
}

setText(localStorage.getItem(STORAGE_KEY) ?? SAMPLE);
