// ComfyPrism Core self-knowledge + conversation topics.
// Factual knowledge lives in swappable packs, not in the Core.
// Self entries let retrieval answer questions about the app itself; the
// engine also has dynamic self-answers (live counts, settings) on top.
// Conversation topics give small talk somewhere to go: films, travel,
// seasons, food, hobbies, everyday know-how. Every entry has an English
// layer. Bodies avoid volatile claims (no "current" facts, no medical
// advice) so they do not go stale inside a single offline file.
module.exports = ({ add, H }) => {
  const Self = H('ComfyPrism');
  const S = (title, kw, body, enT, enB, enA) =>
    Self(title, kw, body, [['ComfyPrism', 'is-a', 'オフライン認知システム']], null,
      { t: enT, b: enB, a: enA || [] });

  S('ComfyPrismとは', ['ComfyPrism', 'コンフィプリズム', 'このアプリ'],
    'ComfyPrismは、単一のHTMLファイルの中で完全にオフラインで動く会話システムである。本物のLLMや学習済みの重みは入っておらず、会話と理解と記憶を担当するCoreが、差し込まれた知識パックを検索し、意図分類と知識グラフの推論とテンプレート生成を組み合わせて答える。事実知識はCoreには入っておらず、用途ごとにパックを差し替えるカートリッジ方式である。知らないことは知らないと正直に言うのが設計方針である。',
    'What ComfyPrism is',
    'ComfyPrism is a conversational system that runs fully offline inside a single HTML file. It contains no real LLM and no trained weights; a conversation-and-understanding Core searches whichever knowledge pack is inserted and combines intent classification, knowledge-graph reasoning, and template composition. Factual knowledge is not built into the Core; packs are swapped per purpose, like cartridges. Saying so when it does not know something is a design rule.',
    ['comfyprism', 'this app', 'Offline Cognitive System']);
  S('ComfyPrismの名前の由来', ['名前の由来', 'プリズム', 'なぜプリズム'],
    'プリズムは白い光を色のスペクトルに分解する。ComfyPrismも同じように、発話を意図と文脈と関係に分解してから答えを組み立てる。その分解の過程がShow reasoningで見えることが名前の由来である。ComfyはTheComfyProjectのブランド名である。',
    'Why it is called ComfyPrism',
    'A prism splits white light into a spectrum. ComfyPrism does the same to a question, splitting it into intent, context, and relations before composing an answer, and that decomposition is visible through Show reasoning. Comfy is the brand name of TheComfyProject.',
    ['name origin', 'prism', 'why prism']);
  S('ComfyPrismのロゴ', ['ロゴの意味', 'ロゴ', '琥珀の点', 'スペクトル'],
    'ロゴは黒いタイルの中に細いクリーム色のプリズムを描いたものである。左から白い入射光が入り、右へ虹色のスペクトルが出ていく。プリズムの頂点にある琥珀色の点は、TheComfyProjectのブランドマークと共通の目印である。',
    'The ComfyPrism logo',
    'The logo is a thin cream prism on a black tile. White light enters from the left and a rainbow spectrum leaves to the right. The amber dot at the prism apex is a marker shared with TheComfyProject brand mark.',
    ['logo meaning', 'amber dot', 'spectrum']);
  S('ComfyPrismの仕組み', ['仕組み', 'BM25', '意図分類', '知識グラフ'],
    '入力文はまず文末や口語の揺れを吸収して正規化され、対話行為（質問、好みの表明、感情、訂正など）と極性や不確かさが解析される。意図はNaive Bayesとルールで分類され、話題や指示語は対話状態で解決される。事実が必要なときは、差し込まれた知識パックをBM25で検索し、三つ組の知識グラフから分類や因果のつながりをたどる。最後にテンプレートと根拠の文を組み合わせて返信が作られる。',
    'How ComfyPrism works',
    'Input is first normalized to absorb sentence-ending and casual-form variation, then analyzed for dialogue act (question, preference, emotion, correction, and so on), polarity, and uncertainty. Intent is classified by Naive Bayes plus rules, and topics and pronouns are resolved against dialogue state. When facts are needed, the inserted knowledge pack is searched with BM25 and its triple graph is traversed for classification and causal links. Finally, templates and grounded sentences are composed into a reply.',
    ['how it works', 'bm25', 'intent classification', 'knowledge graph']);
  S('LLMとの違い', ['LLMとの違い', 'ChatGPTとの違い', '大規模言語モデル'],
    'LLMは大量の文章から学習した重みで次の単語を予測する。ComfyPrismには学習済みの重みがなく、答えは明示的なルールと、差し込まれたパックの知識から作られる。そのため流暢さではLLMに劣るが、根拠となった知識と推論の手順をそのまま表示できる。',
    'How it differs from an LLM',
    'An LLM predicts the next token with weights learned from huge amounts of text. ComfyPrism has no trained weights; answers are built from explicit rules and whatever pack is inserted. It is weaker at fluency, but it can show the exact knowledge and reasoning steps behind an answer.',
    ['llm difference', 'chatgpt difference', 'large language model']);
  S('ComfyPrismにできること', ['できること', '機能', '使い方'],
    '日本語と英語の日常会話、好みや感情や予定の理解と記憶、話題の追随と復帰、訂正への対応、計算、パターン方式のコード生成ができる。事実への質問は、知識パックを差し込むと答えられるようになる。設定でテーマや口調や回答の長さを変えられ、.prismファイルで全データを書き出して復元できる。',
    'What ComfyPrism can do',
    'It can hold everyday conversation in Japanese and English, understand and remember preferences, feelings, and plans, follow and return to topics, accept corrections, calculate, and generate code from patterns. Factual questions become answerable when a knowledge pack is inserted. Settings change theme, tone, and answer length, and a .prism file exports and restores all data.',
    ['capabilities', 'features', 'how to use']);
  S('ComfyPrismにできないこと', ['できないこと', '限界', '苦手'],
    'パックに入っていない事実は答えられず、インターネットにも接続しないので最新情報は分からない。複雑な言い換え、長い文章の読解、多段階の自由な推論は苦手である。コード生成もパターン方式で、自由なプログラム合成ではない。',
    'What ComfyPrism cannot do',
    'It cannot answer facts that are not in an inserted pack, and it never connects to the internet, so current information is out of reach. Complex paraphrase, long-document reading, and free multi-step reasoning are weak points. Code generation is pattern-based, not free program synthesis.',
    ['limitations', 'cannot do', 'weaknesses']);
  S('ComfyPrismのプライバシー', ['プライバシー', 'データの保存', '外部送信'],
    '会話履歴、設定、覚えたこと、プロフィールはすべてブラウザの中だけに保存され、外部へ送信されることはない。裏を返せばブラウザのデータを消すと一緒に消えるため、設定のData and backupから.prismファイルを書き出しておくと復元できる。',
    'Privacy in ComfyPrism',
    'Chat history, settings, learned facts, and the profile are stored only inside the browser and are never sent anywhere. The flip side is that clearing browser data deletes them, so exporting a .prism file from Data and backup in Settings is the way to restore them.',
    ['privacy', 'data storage', 'no tracking']);
  S('.prismバックアップ', ['prismファイル', 'バックアップ', '復元', '書き出し'],
    '.prismファイルは、設定、会話履歴、覚えたこと、プロフィール、取り込んだ知識パックをまとめたJSON形式のバックアップである。設定のData and backupから書き出せて、別のブラウザやデータが消えた状態で読み込むと、置き換えか統合かを選んで全部復元できる。',
    'The .prism backup',
    'A .prism file is a JSON backup containing settings, chat history, learned facts, the profile, and imported knowledge packs. It is exported from Data and backup in Settings, and importing it into another browser, or after data loss, restores everything with a choice of replace or merge.',
    ['prism file', 'backup', 'restore', 'export']);
  S('ComfyPrismへの教え方', ['覚えさせ方', '教え方', '記憶'],
    '「私の好きな色は青です」のように言うと、その事実を覚えて後で聞かれたときに答える。名前や好きなもの、住んでいる場所などの自己紹介も覚える。「覚えてる？」で一覧を聞け、「〇〇を忘れて」で消せる。',
    'Teaching ComfyPrism',
    'Saying something like "my favorite color is blue" teaches that fact, and it will be recalled when asked later. Self-introductions such as a name, likes, or where you live are remembered too. Ask "what do you remember?" for a list, and say "forget X" to remove something.',
    ['teach', 'memory', 'remember']);
  S('Show reasoning', ['Show reasoning', '推論過程', '中身を見る'],
    '画面上部のShow reasoningをONにすると、各返信の下に意図分類、検索ヒットとスコア、推論の手順が表示される。本物のLLMでは見えない内部処理をそのまま見せることがComfyPrismの売りの一つである。',
    'Show reasoning',
    'Turning on Show reasoning at the top shows intent classification, search hits with scores, and reasoning steps under each reply. Making internal processing visible, which a real LLM cannot do, is one of the points of ComfyPrism.',
    ['show reasoning', 'reasoning panel', 'trace']);
  S('ComfyPrismの設定', ['設定', 'テーマ', 'ダークモード', '口調設定'],
    '設定ではテーマ（ライト、ダーク、システム追随）、回答の長さ、口調（丁寧、親しみやすい、カジュアル、自動）、言語、文字サイズ、ストリーミング、Enter送信の有無を変えられる。開発者向けの知識統計や知識パックの取り込みも設定の中にある。',
    'ComfyPrism settings',
    'Settings cover theme (light, dark, or system), answer length, tone (polite, friendly, casual, or auto), language, font size, streaming, and Enter-to-send. Developer tools such as knowledge statistics and knowledge-pack import also live in Settings.',
    ['settings', 'theme', 'dark mode', 'tone']);
  S('口調の自動調整', ['口調', '丁寧', 'タメ口', '話し方'],
    'ComfyPrismは最初は丁寧な口調で話す。相手がカジュアルに話し続けると、少しずつ柔らかい口調に寄せていく。設定のToneで丁寧、親しみやすい、カジュアルに固定することもできる。',
    'Tone adaptation',
    'ComfyPrism starts in a polite tone. If the other side keeps speaking casually, it gradually softens to match. The Tone setting can also fix it to polite, friendly, or casual.',
    ['tone', 'polite', 'casual']);
  S('知識パック', ['知識パック', 'JSONL', '取り込み'],
    '正式なパック形式は.cpackで、知識に加えて宣言型の生成規則や診断ルールも載せられる。旧JSONL形式も取り込める。Coreは会話と理解と記憶に特化し、事実と分野の語彙はパック側に置くカートリッジ方式である。取り込んだパックはブラウザ内に保存され、.prismバックアップにも含まれる。パックを差し替えても、覚えたプロフィールや会話の記憶は消えない。',
    'Knowledge packs',
    'The official pack format is .cpack, which carries knowledge plus declarative generation and diagnostic rules; legacy JSONL packs still import. The Core specializes in conversation, understanding, and memory; facts and domain vocabulary live in packs, swapped like cartridges. Imported packs are stored in the browser and included in .prism backups. Swapping packs never erases the remembered profile or conversation memory.',
    ['knowledge pack', 'jsonl', 'import']);
  S('コード生成の仕組み', ['コード生成', 'パターン', '実行検証'],
    'コード生成は、Core内蔵43パターンと、差し込まれたパックの宣言型パターンに、関数名や数値などのパラメータを埋め込む方式である。パックがあれば操作を依頼文の順に組み立てる合成生成や、貼られたコードとエラーの診断もできる。純粋関数のJavaScriptはWorkerで実際に実行して検証結果を表示する。自由なプログラムを一から合成するわけではない。',
    'How code generation works',
    'Code generation fills parameters such as function names and numbers into 43 built-in patterns plus declarative patterns from the inserted pack. With a pack inserted it can also compose operations in request order and diagnose pasted code and errors. Pure-function JavaScript is actually executed in a Worker and the verification result is shown. It does not synthesize arbitrary programs from scratch.',
    ['code generation', 'patterns', 'verification']);
  S('TheComfyProject', ['TheComfyProject', '作った人', '開発者'],
    'ComfyPrismはTheComfyProjectの単一HTMLアプリの一つである。同じシリーズに音楽制作のComfyPadsやComfyDAWなどがあり、どれも1ファイルでオフラインで動くことを前提に作られている。',
    'TheComfyProject',
    'ComfyPrism is one of TheComfyProject single-HTML apps. The same series includes music tools such as ComfyPads and ComfyDAW, all built to run offline in one file.',
    ['thecomfyproject', 'creator', 'developer']);

  // ---- conversation topics (small talk with somewhere to go) ----
  const Talk = H('雑談');
  const T = (title, kw, body, enT, enB, enA) =>
    Talk(title, kw, body, [], null, { t: enT, b: enB, a: enA || [] });

  T('映画の選び方', ['映画の選び方', '映画おすすめ', '映画の話'],
    '映画選びは、今の気分で決めるのが一番外れにくい。疲れている日は短くて明るいもの、頭を使いたい日は伏線の多いものが向く。監督や俳優で選ぶと、好みの幅が少しずつ広がっていく。',
    'Choosing a film',
    'Choosing a film by mood rarely misses. On tired days, something short and bright works; on days when your brain wants exercise, a film with many threads to follow fits. Choosing by director or actor gradually widens your taste.',
    ['choosing a movie', 'film recommendation']);
  T('旅行の計画', ['旅行の計画', '旅行の話', '旅の準備'],
    '旅行の計画は、行きたい場所を詰め込むより、移動と休憩の余白を残す方が満足度が高い。朝の早い時間に人気の場所へ行くと混雑を避けやすい。宿は駅や中心地からの距離で選ぶと動きやすい。',
    'Planning a trip',
    'Trip plans satisfy more when they leave slack for travel and rest instead of packing in sights. Popular places are easier early in the morning, before crowds. Lodging near a station or the center makes getting around simpler.',
    ['trip planning', 'travel tips']);
  T('季節の楽しみ', ['季節', '春夏秋冬', '季節の話'],
    '季節の楽しみは、食べ物と行事と景色の組み合わせで決まる。春は花と新芽、夏は祭りと冷たい麺、秋は紅葉と実り、冬は温かい鍋と澄んだ空気という具合に、同じ場所でも季節で表情が変わる。',
    'Seasonal pleasures',
    'Seasonal pleasure comes from food, events, and scenery together. Spring brings blossoms and new shoots, summer festivals and cold noodles, autumn leaves and harvests, winter hot pots and clear air. The same place changes its face with the season.',
    ['seasons', 'seasonal']);
  T('睡眠のコツ', ['睡眠', '眠れない', '寝つき'],
    '寝つきを良くするには、起きる時刻をそろえることが一番効くと言われる。寝る前の強い光と画面は眠気を遠ざけるので、照明を落としてゆっくりする時間が役に立つ。昼寝は短めにすると夜に響きにくい。',
    'Sleep tips',
    'Keeping a consistent wake-up time is said to help sleep more than anything else. Bright light and screens before bed push sleepiness away, so dimming the lights and winding down helps. Short naps disturb the night less than long ones.',
    ['sleep tips', 'insomnia', 'falling asleep']);
  T('集中のコツ', ['集中', '集中力', '勉強のコツ'],
    '集中は気合いより環境で決まる。通知を切って、やることを一つに絞って、短い区切りで休憩を挟むと続けやすい。始めるハードルを下げるために、最初の作業を極端に小さくするのも有効である。',
    'Focusing',
    'Focus depends on environment more than willpower. Turning off notifications, narrowing to one task, and taking breaks in short cycles makes it sustainable. Making the first step extremely small lowers the barrier to starting.',
    ['focus tips', 'concentration', 'study tips']);
  T('料理の基本', ['料理の基本', '自炊', '料理のコツ'],
    '自炊の基本は、火加減と塩加減と段取りである。材料を先に切ってそろえると調理中に慌てない。味付けは少しずつ足して味見するのが失敗を防ぐ一番の近道である。',
    'Cooking basics',
    'Home cooking rests on heat control, seasoning, and preparation. Cutting and arranging ingredients first prevents panic mid-cooking. Adding seasoning little by little and tasting is the surest way to avoid mistakes.',
    ['cooking basics', 'home cooking']);
  T('コーヒーの話', ['コーヒー', '珈琲', 'カフェ'],
    'コーヒーの味は豆の産地と焙煎と抽出の温度で大きく変わる。浅煎りは酸味と香りが立ち、深煎りは苦みとコクが増す。お湯の温度が高すぎると雑味が出やすいので、少し冷ましてから注ぐ人も多い。',
    'Coffee',
    'Coffee flavor changes a lot with origin, roast, and brewing temperature. Light roasts emphasize acidity and aroma; dark roasts add bitterness and body. Water that is too hot pulls out harsh flavors, so many people let it cool slightly before pouring.',
    ['coffee', 'cafe']);
  T('音楽の聴き方', ['音楽の聴き方', '音楽の話', 'プレイリスト'],
    '音楽の聴き方には、曲単位で掘る方法と、ミックスやアルバムを通して流れを楽しむ方法がある。好きな曲のクレジットをたどると、プロデューサーやレーベル経由で新しい出会いが増えていく。',
    'Listening to music',
    'There are two ways to listen: digging track by track, or enjoying the flow of a mix or album. Following the credits of a favorite track leads to new discoveries through producers and labels.',
    ['listening to music', 'playlist']);
  T('読書の習慣', ['読書', '本の話', '本おすすめ'],
    '読書を続けるコツは、面白くない本を無理に読み切らないことである。短い時間でも毎日開く場所を決めると習慣になる。再読すると、前に気づかなかった伏線や表現が見えてくることが多い。',
    'Reading habits',
    'The trick to keeping a reading habit is not forcing yourself through books that bore you. A fixed place and a short daily session build the habit. Rereading often reveals foreshadowing and phrasing missed the first time.',
    ['reading habit', 'books']);
  T('運動の始め方', ['運動', '筋トレ', '散歩'],
    '運動は強さより続く形が大事で、散歩のような軽いものから始める人が長続きしやすい。回数や時間を記録すると、小さな進歩が見えて励みになる。痛みがあるときは無理をしないことが前提である。',
    'Starting exercise',
    'Exercise lasts when the form is sustainable rather than intense; people who start with something light like walking tend to keep going. Recording repetitions or time makes small progress visible. Pain is a signal not to push through.',
    ['exercise', 'walking', 'workout']);
  T('写真の撮り方', ['写真', 'カメラ', '写真の話'],
    '写真は機材より光と距離で決まる。朝や夕方の斜めの光は被写体に立体感を与える。近づいて余分なものを画面から外すだけで、構図はかなり整理される。',
    'Taking photos',
    'Photographs depend on light and distance more than gear. Slanted morning or evening light gives subjects depth. Moving closer and removing clutter from the frame cleans up a composition a great deal.',
    ['photography', 'camera']);
  T('ゲームの話', ['ゲームの話', 'ゲームおすすめ'],
    'ゲームの面白さは、ルールの分かりやすさと、上達が実感できる手応えのバランスで決まる。短いセッションで区切れるものは忙しい日にも向き、長い物語のものは休日に没頭する楽しみがある。',
    'Games',
    'A game is fun when clear rules balance against a real sense of improving. Short-session games fit busy days, while long story games reward sinking in on a day off.',
    ['games', 'video games']);
  T('天気の仕組み', ['天気の仕組み', '雲', '雨の仕組み'],
    '雲は、上昇した空気が冷えて水蒸気が小さな水滴や氷の粒になったものである。粒が重くなって落ちてくるのが雨や雪になる。低気圧が近づくと空気が上昇しやすくなり、天気が崩れやすい。',
    'How weather works',
    'Clouds form when rising air cools and water vapor condenses into tiny droplets or ice crystals. When those grow heavy enough to fall, they become rain or snow. Approaching low pressure makes air rise more easily, so weather tends to worsen.',
    ['how weather works', 'clouds', 'rain']);
  T('お金の使い方', ['お金', '貯金', '節約'],
    'お金の管理は、収入から先に貯蓄分を分けて、残りで暮らす形が続けやすい。固定費を見直すと一度の手間で毎月の余裕が増える。小さな出費の記録は、無駄の場所を見つけるのに役立つ。',
    'Managing money',
    'Money management lasts when savings are separated from income first and life runs on the rest. Reviewing fixed costs buys monthly breathing room with one effort. Recording small expenses helps find where waste hides.',
    ['money', 'saving', 'budget']);
  T('言葉の面白さ', ['言葉', '語源', '日本語の話'],
    '言葉の語源をたどると、物の使われ方や昔の生活が見えてくることがある。同じ漢字でも読み方で意味が変わる日本語は、文脈で判断する言語の代表例である。新しい言葉は、必要になった場面から生まれて広がっていく。',
    'The fun of language',
    'Tracing word origins sometimes reveals how things were used and how people once lived. Japanese, where the same kanji changes meaning with its reading, is a classic example of a context-driven language. New words are born where they are needed and spread from there.',
    ['language', 'etymology', 'words']);
  T('宇宙の話', ['宇宙の話', '星空', '天文'],
    '星空を見るときは、街明かりから離れて目を暗さに慣らすと見える星が増える。惑星は瞬かずに光るので、星との見分けがつきやすい。月明かりの強い夜は淡い天体が見えにくくなる。',
    'The night sky',
    'Away from city lights, letting your eyes adapt to darkness reveals many more stars. Planets shine steadily without twinkling, which makes them easy to tell from stars. Bright moonlight washes out faint objects.',
    ['night sky', 'stars', 'astronomy']);
  T('歴史の学び方', ['歴史', '歴史の話'],
    '歴史は年号の暗記より、出来事同士のつながりで見ると面白くなる。同じ時代の別の地域で何が起きていたかを比べると、貿易や戦争や文化の流れが見えてくる。一次資料と後の解釈を分けて考えることも大事である。',
    'Learning history',
    'History gets interesting when events are seen as connections rather than memorized dates. Comparing what happened in different regions at the same time reveals flows of trade, war, and culture. Separating primary sources from later interpretation matters too.',
    ['history', 'learning history']);
  T('プログラミングの学び方', ['プログラミングの学び方', 'コードの勉強'],
    'プログラミングは、小さく作って動かして直す反復で身につく。エラーメッセージは敵ではなく、場所と原因を教えてくれる手がかりである。作りたいものがあると、調べる目的がはっきりして上達が速くなる。',
    'Learning programming',
    'Programming is learned by building small, running, and fixing, over and over. Error messages are not enemies; they are clues pointing at place and cause. Having something you want to build makes every search purposeful and speeds progress.',
    ['learning programming', 'coding study']);
  T('片付けのコツ', ['片付け', '掃除', '整理整頓'],
    '片付けは、物の定位置を決めることから始まる。使ったら戻す場所が決まっていれば散らかりにくい。一度に全部やろうとせず、引き出し一つ分のような小さい範囲で区切ると終わりが見える。',
    'Tidying up',
    'Tidying starts with giving things a fixed home. When everything has a place to return to, clutter has nowhere to start. Working in small areas, like one drawer, keeps the finish line visible instead of attempting everything at once.',
    ['tidying', 'cleaning', 'organizing']);
  T('朝の過ごし方', ['朝', '朝活', 'モーニングルーティン'],
    '朝の過ごし方は、その日の調子を決めることが多い。起きてすぐ光を浴びると体内時計が整いやすい。前の晩に翌朝の準備を済ませておくと、朝の判断が減って楽になる。',
    'Mornings',
    'How the morning goes often sets the tone for the day. Light soon after waking helps set the body clock. Preparing the night before removes morning decisions and makes starting easier.',
    ['morning routine', 'mornings']);
  T('趣味の見つけ方', ['趣味の見つけ方', '新しい趣味'],
    '趣味は、子どもの頃に時間を忘れたことや、つい動画を見てしまう分野に手がかりがある。道具をそろえる前に、レンタルや体験で一度触ってみると相性が分かる。続くかどうかは、上手さより楽しさで決まる。',
    'Finding a hobby',
    'Hobbies often hide in what made you lose track of time as a child, or the topics whose videos you keep watching. Renting or trying before buying gear reveals whether it fits. Whether it lasts depends on fun, not talent.',
    ['finding a hobby', 'new hobby']);
  T('会話のコツ', ['会話', '雑談のコツ', 'コミュニケーション'],
    '会話が続く人は、自分の話より相手の話への質問が多い。相手の言葉を少し言い換えて返すと、聞いてもらえた感覚が生まれる。沈黙を恐れて埋めすぎないことも、実は大事な技術である。',
    'Conversation skills',
    'People who keep conversations going ask more questions about the other person than they talk about themselves. Paraphrasing a little of what was said creates the feeling of being heard. Not rushing to fill every silence is a real skill too.',
    ['conversation skills', 'small talk']);
  T('季節の行事', ['行事', '祭り', '年中行事'],
    '年中行事は、季節の節目を暮らしに取り込む知恵である。正月、花見、七夕、盆、月見など、食べ物と飾りと集まる理由がセットになっている。地域ごとに形が違うのも行事の面白さである。',
    'Seasonal events',
    'Annual events are a way of folding seasonal turning points into daily life. New Year, cherry-blossom viewing, Tanabata, Obon, and moon viewing each bundle food, decorations, and a reason to gather. Regional variations are part of the charm.',
    ['seasonal events', 'festivals']);
  T('ペットとの暮らし', ['ペット', '犬', '猫の話'],
    'ペットとの暮らしは、世話の手間と引き換えに生活のリズムと癒やしをもたらす。犬は散歩で外に出る理由になり、猫は家の中の静かな同居者になる。迎える前に、寿命まで世話できるかを考えることが前提である。',
    'Living with pets',
    'Living with a pet trades daily care for rhythm and comfort. Dogs give a reason to go outside; cats become quiet housemates. Before adopting, the premise is being able to care for the animal for its whole life.',
    ['pets', 'dogs', 'cats']);
};
