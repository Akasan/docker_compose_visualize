# Compose Visualizer

[English](README.md) | 日本語

docker compose ファイルを読み込み、サービス構成・設定・サービス間の依存関係と通信経路をブラウザ上で可視化するツールです。処理はすべてブラウザ内で完結し、ファイルはどこにも送信されません。

## 使い方

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/ に静的ファイルを出力 (任意の静的ホスティングで配信可)
npm test
```

compose ファイルは次のいずれかで読み込めます。

- 「ファイルを開く」ボタン
- 画面へのドラッグ&ドロップ
- 左のエディタへの貼り付け・直接編集 (入力に追従して再描画)

ノードをクリックするとそのサービスの設定と接続一覧を、エッジをクリックするとその関係を推定した根拠を右パネルに表示します。

## 可視化される関係

| 種類 | 根拠 |
| --- | --- |
| 通信 (推定) | `environment` の値や `command` / `entrypoint` に他サービスのホスト名が現れる。URL (`postgres://db:5432`)、`host:port`、ホスト名らしいキー (`*_HOST`, `*_URL`, `*_SERVER` など) の値を対象に、サービス名・`container_name`・`hostname`・ネットワークエイリアス・`links` のエイリアスと照合する |
| depends_on | `depends_on` (短縮/長形式、`condition` をラベル表示) |
| links | `links` |
| network_mode | `network_mode: service:<name>` |
| volumes_from | `volumes_from` |
| 公開ポート | `ports` でホストに公開されたポート (HOST ノードから) |
| 同一ネットワーク | 同じネットワークに属するサービス同士 (初期状態は非表示) |
| 名前付きボリューム | サービスがマウントする named volume (初期状態は非表示) |

推定通信や `links` の両端に共通のネットワークがない場合、そのエッジは赤で表示され、警告に挙がります。`network_mode: service:x` のサービスは x のネットワークに属するものとして扱います。

## 制限

- `${VAR}` の変数展開、`env_file` の中身、`extends` / `include` は解決しません。
- 通信の推定はヒューリスティックです。コード内にハードコードされた接続先や、実行時に組み立てられるホスト名は検出できません。
