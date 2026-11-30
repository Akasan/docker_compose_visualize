import type { EdgeKind } from './graph';

export type EdgeKindSpec = {
  title: string;
  description: string;
  color: string;
  line: 'solid' | 'dashed' | 'dotted';
  arrow: boolean;
  visibleByDefault: boolean;
};

export const EDGE_KINDS: Record<EdgeKind, EdgeKindSpec> = {
  communication: {
    title: '通信 (推定)',
    description: 'environment / command に他サービスのホスト名が現れる',
    color: '#f59e0b',
    line: 'dashed',
    arrow: true,
    visibleByDefault: true,
  },
  depends_on: {
    title: 'depends_on',
    description: '起動順の依存',
    color: '#60a5fa',
    line: 'solid',
    arrow: true,
    visibleByDefault: true,
  },
  link: {
    title: 'links',
    description: 'レガシー links による名前解決',
    color: '#c084fc',
    line: 'solid',
    arrow: true,
    visibleByDefault: true,
  },
  network_mode: {
    title: 'network_mode',
    description: '他サービスのネットワーク名前空間を共有',
    color: '#2dd4bf',
    line: 'dotted',
    arrow: true,
    visibleByDefault: true,
  },
  volumes_from: {
    title: 'volumes_from',
    description: '他サービスのボリュームをマウント',
    color: '#a3e635',
    line: 'dotted',
    arrow: true,
    visibleByDefault: true,
  },
  published_port: {
    title: '公開ポート',
    description: 'ホストからコンテナへのポート公開',
    color: '#34d399',
    line: 'solid',
    arrow: true,
    visibleByDefault: true,
  },
  shared_network: {
    title: '同一ネットワーク',
    description: '同じネットワークに属し相互に到達可能',
    color: '#64748b',
    line: 'solid',
    arrow: false,
    visibleByDefault: false,
  },
  volume: {
    title: '名前付きボリューム',
    description: 'サービスがマウントする named volume',
    color: '#d6a36a',
    line: 'solid',
    arrow: false,
    visibleByDefault: false,
  },
};

export const UNREACHABLE_COLOR = '#f43f5e';
