<div align="center">

# ComfyPrism

**単一HTMLで動くオフライン会話システム。知識はカートリッジで差し替える。**

本物のLLMは入っておらず、学習済みの重みもない。Core本体（約581KB）は
会話、日英の理解、記憶、自己知識を担当する。事実知識と分野エンジンは、
任意のカートリッジパック（`.cpack`）をインポートして差し替えて使う。
アカウント不要、インストール不要、ネットワーク不要。
日本語で聞けば日本語で答える。

[English](README.md) · [日本語](README.ja.md)

[![Version](https://img.shields.io/badge/version-v1.0-blue)](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-orange)](https://thecomfyproject.github.io/ComfyPrism/)

### [TRY IT ONLINE](https://thecomfyproject.github.io/ComfyPrism/) &nbsp;·&nbsp; [DOWNLOAD THE RELEASE](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.0)

![ComfyPrism](docs/screenshots/comfyprism.png)

</div>

## Highlights

- **単一ファイルのCore**: アプリ全体が自己完結したHTMLファイル1枚（約581KB）で、CDN依存なし。ローカルファイルから完全オフラインで動く
- **カートリッジパック**: 事実知識と分野エンジンは本体に焼き込まれていない。**Select pack** から `.cpack` ファイルをインポートし、1枚選ぶか、**Core only** で使う。パックを差し替えれば、知っていることと生成できることが差し替わる
- **無料の5パック**: Workbench、Inkwell、Passport、Groovebox、Atlas の5枚で、知識は合計26,137件（下の表を参照）
- **会話と記憶はCore側**: 日英の理解、日常会話、教えた事実の記憶に加え、自己知識40件で自分自身のこと、仕組み、できないことを語れる
- **正直な設計**: Core only では事実質問に答えず、読み込んだパックに知識がなければ、推測せずにそう言う
- **Show reasoning**: 有効にすると、各返信に意図分類、スコア付きの検索ヒット、推論過程が表示される。演出ではなく実際のトレースをそのまま出す
- **安全なパック**: `.cpack` は宣言型JSONで、パック内のJavaScriptは実行されない
- **永続化**: インポートしたパックはIndexedDBに保存され、再読み込み後も復元される。`.prism` バックアップにもパック込みで含まれる
- **プライバシー**: アカウントなし、トラッキングなし、外部リクエストなし。入力した内容はブラウザの外に出ない

### 5つのパック

パックは全て無料。下の表から1枚ずつダウンロードするか、Coreと5パック全部入りの
[ComfyPrism.zip](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/ComfyPrism.zip) をまとめて取るか、このリポジトリの `packs/` からも取れる。

| パック | 内容 | 知識 · 生成 · 診断 | ダウンロード |
| --- | --- | --- | --- |
| **Workbench**（コーディング） v1.0.0 | バグ修正、コード生成、単一HTMLアプリの組み立て。PeerJSアプリも含む | 2,972 · 323 · 195 | [ダウンロード](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Workbench.cpack) |
| **Inkwell**（文章・メール） v1.0.0 | 文章テンプレート（ビジネスメールなど）と敬語添削 | 2,134 · 43 · 62 | [ダウンロード](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Inkwell.cpack) |
| **Passport**（英語学習） v1.0.0 | 英単語、慣用表現、文法、英会話と、よくあるミスの診断 | 3,494 · 34 · 62 | [ダウンロード](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Passport.cpack) |
| **Groovebox**（DTM・DJ） v1.0.0 | DTMとDJの実践知識、コード進行、セットプラン、BPMとCamelotの表 | 1,628 · 33 · 38 | [ダウンロード](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Groovebox.cpack) |
| **Atlas**（学習・教養） v1.0.0 | 教養知識、クイズ、暗記シート、学習計画 | 15,909 · 30 · 33 | [ダウンロード](https://github.com/TheComfyProject/ComfyPrism/releases/download/v1.0/Atlas.cpack) |

Workbenchには、コードとアプリの組み立てに使う合成操作59件も含まれる。

## What is new in v1.0

v1.0は根本的な作り直しで、旧プレリリース版は削除した。

- **知識をCoreから外へ**: 全知識を大きな1ファイルに内蔵する旧方式は廃止した。Coreは約581KBになり、会話、日英の理解、記憶、自己知識40件に特化した
- **カートリッジ方式の `.cpack`**: 事実知識と分野エンジンは任意のパックで供給し、**Select pack** からインポートして差し替える。有効なパックは1枚、またはCore onlyで0枚。パックは宣言型JSONで、パック内JSは実行しない。インポートしたパックはIndexedDBに残り、再読み込み後も復元され、`.prism` バックアップにも含まれる
- **公開時点で5パック、全て無料**: Workbench、Inkwell、Passport、Groovebox、Atlasの5枚で、各v1.0.0。知識は合計26,137件
- **Workbenchのアプリ組み立て**: 固定テンプレートへの当てはめだけでなく、項目28種、機能部品30種、アプリ種別18種から依頼仕様に合わせて単一HTMLへ組み立てる。未知のアプリ名は項目推定で汎用CRUDになる。PeerJS、クイズ、ゲームは雛形方式の特殊系として残る
- **正直なCore only**: パックなしでは会話と記憶のみで、事実を知っているふりはしない

## Getting Started

### 方法1: オンラインで使う

[ライブデモ](https://thecomfyproject.github.io/ComfyPrism/)をモダンブラウザで開く。アプリ本体は [ComfyPrism.html](https://thecomfyproject.github.io/ComfyPrism/ComfyPrism.html) にある。

### 方法2: ダウンロードしてローカルで使う

[v1.0リリース](https://github.com/TheComfyProject/ComfyPrism/releases/tag/v1.0)から `ComfyPrism_v1.0.html` をダウンロードして、モダンブラウザで開く。インストールはそれだけ。サーバもアカウントもAPIキーもネットワークも不要。

### パックを追加する

1. 上の表、このリポジトリの `packs/`、またはv1.0リリース資産から `.cpack` ファイルをダウンロードする。
2. アプリ下部の **Select pack** から `.cpack` ファイルをインポートする。
3. 使うパックを選ぶ。事実回答なしで会話と記憶だけ使う場合は **Core only** を選ぶ。

インポートしたパックはIndexedDBに保存されるので、再読み込み後も残る。
`.prism` バックアップにはパックも含まれるため、ブラウザデータの削除や
別マシンへの移行に備えて書き出しておくことを勧める。

対応するパックを読み込んだ状態で、例えばこう聞ける。

- 「あなたは誰で、どういう仕組み？」（Core onlyで可）
- 「文字列を逆順にする関数を書いて」（Workbench）
- 「月別グラフ付きの家計簿アプリを作って」（Workbench）
- 「富士山の高さはどれくらい？」（Atlas）
- 「ビジネスメールの書き出しを教えて」（Inkwell）

## How It Works and Privacy

プリズムが白色光をスペクトルに分けるように、ComfyPrismは質問を意図、
知識、関係性に分解してから答えを組み立てる。

1. **意図分類。** Naive Bayesとルールで、挨拶、事実質問、理由や方法の質問、雑談、教える行為、コード依頼などを判定する。
2. **検索。** 読み込んだパックに対してBM25検索を行い、カバレッジを確認する。弱いヒットや無関係なヒットでは、自信のある誤答ではなく正直に分からないと答える。
3. **関係性の推論。** 知識エントリの関係をたどり、知識グラフの分類チェーンや因果チェーンから説明と比較を組み立てる。
4. **生成。** パックが生成パターン、診断、合成操作を持つ場合、Coreが依頼をそこへ振り分ける。Workbenchは宣言された項目と機能部品からアプリを組み立て、生成した純粋関数JavaScriptを実行検証する。
5. **組み立て。** テンプレートと知識文から、聞かれた言語で返信を組み立てる。

Core本体に事実知識ベースはなく、あるのは自己知識40件だけ。その時点で
知っていることは、選んだパックの中身そのもの。パックは宣言型JSON
データであり、パックをインポートしてもパック内のコードは実行されない。

アカウントなし、トラッキングなし、解析なし、外部リクエストなし。
全てローカルで動き、入力内容は自分で `.prism` バックアップを書き出さない
限りブラウザの外に出ない。保存データはブラウザ内（localStorageと
IndexedDB）にあるため、`.prism` バックアップを勧める。

検証: Coreテスト116件、コーディング電池236件、5パック横断25件、
組み立てプローブ20件、DOMシミュレーション12件、既存プローブ44件が
全て通過している。

## Known Limitations

ComfyPrismはLLMではなく、v1.0でもそれは変わらない。次の限界がある。

- 読み込んだパックにない事実には答えられない。インターネットには接続しないため、最新情報にも答えられない。Core onlyでは事実質問に一切答えない
- 複雑な言い換え、長文読解、自由な多段推論は弱い
- アプリ組み立てはCRUD形状まで。機能部品の種類はCore側の閉じた集合のため、パックだけでは部品の種類を増やせない
- 将棋の合法手判定のような未知の大型仕様は未対応。実装したふりをせず、未対応だと明示して断るのが上限
- コード生成は宣言型パターンと組み立てであり、自由なプログラム合成ではない
- 保存データはブラウザ内にある。`.prism` バックアップがなければ、ブラウザデータの削除でチャット、設定、学習した事実、インポートしたパックが消える

## License

MIT。詳細は [LICENSE](LICENSE) を参照。
