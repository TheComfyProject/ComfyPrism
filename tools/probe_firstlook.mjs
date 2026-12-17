// First-look probe battery (v1.2): 200 questions in phrasings that are NOT
// in the existing test suites. Core conversation 40 + 32 per pack x 5.
// Each case is classified correct / unknown / wrong:
//   - correct: includes satisfied (string = substring, "a|b" = any-of,
//     function = computed at run time, e.g. dates) and no excludes hit.
//     Cases marked unknownExpected are correct when the engine honestly
//     answers unknown (or explicitly says it does not know).
//   - unknown: engine intent is 'unknown' (honest miss).
//   - wrong:   engine answered something that fails includes, or hits an
//     excludes marker (confident wrong answer — counted heavier).
// Usage: node tools/probe_firstlook.mjs [--verbose] [--pack=coding] [--json]
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const require = createRequire(import.meta.url);
const KnowledgeData = require(join(root, 'src/knowledge-core.js'));
const ComfyEngine = require(join(root, 'src/engine.js'));

const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const asJson = args.includes('--json');
const onlyPack = (args.find(a => a.startsWith('--pack=')) || '').slice(7) || null;

// ---- dynamic date expectations (computed from the run date) ----
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const fmtMD = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
function nextWeekday(target, nextWeek) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  let add = (target - d.getDay() + 7) % 7;
  if (nextWeek) add = add === 0 ? 7 : add + (d.getDay() === 0 ? 0 : 0) + 7 - 7 + (add <= (7 - d.getDay()) % 7 ? 7 : 0);
  // Simpler, unambiguous definition used by the engine: "来週のX曜" is the
  // X-day of next calendar week (weeks start Monday). Compute that here
  // independently of the engine implementation.
  const monday = new Date(d);
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7);
  const offset = (target + 6) % 7;
  monday.setDate(monday.getDate() + offset);
  return monday;
}
function thisWeekday(target) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const monday = new Date(d);
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  monday.setDate(monday.getDate() + ((target + 6) % 7));
  return monday;
}
const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const daysLeftInYear = () => {
  const now = new Date(); const end = new Date(now.getFullYear(), 11, 31);
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return String(Math.round((end - a) / 86400000));
};

// Case shape: [question, includes, excludes?, opts?]
// includes entries: substring, "a|b|c" any-of, or () => string.
const C = (q, inc, exc, opts) => ({ q, inc: inc || [], exc: exc || [], ...(opts || {}) });
const U = (q, exc) => ({ q, inc: [], exc: exc || [], unknownExpected: true });
const S = (setup, q, inc, exc) => ({ q, inc: inc || [], exc: exc || [], setup });

const BATTERY = {
  core: [
    C('1000円の3割引だといくら？', ['700']),
    C('2500円の20%オフだといくらになる？', ['2000|2,000']),
    C('税込1100円の税抜き価格は？', ['1000|1,000']),
    C('800円に消費税10%を足すといくら？', ['880']),
    C('9000円を3人で割ると1人いくら？', ['3000|3,000']),
    C('12345円を4人で割り勘すると1人いくら？', ['3086|3,086|3087|3,087']),
    C('80の25%はいくつ？', ['20']),
    C('30は120の何パーセント？', ['25']),
    C('来週の月曜は何日？', [() => fmtMD(nextWeekday(1, true))]),
    C('30日後は何日？', [() => fmtMD(plusDays(30))]),
    C('今年あと何日ある？', [daysLeftInYear]),
    C('明日は何曜日？', [() => WD[plusDays(1).getDay()] + '曜日']),
    C('10kmをマイルに換算して', ['6.21|6.2']),
    C('5マイルは何km？', ['8.05|8.047|8.0']),
    C('60kgをポンドにすると？', ['132.3|132.28|132']),
    C('100°Fは摂氏何度？', ['37.8|37.78']),
    C('30℃を華氏に換算して', ['86']),
    C('2GBは何MB？', ['2048|2,048']),
    C('500MBは何GB？', ['0.49|0.488']),
    C('BPM128で1小節は何秒？', ['1.875|1.88']),
    C('BPM120の付点8分ディレイは何ms？', ['375']),
    S(['音楽が好きなんだよね'], 'さっき何の話してたっけ？', ['音楽']),
    S(['自己紹介して'], 'もっと詳しく', ['ComfyPrism|パック|Core']),
    S(['自己紹介して'], '例ちょうだい', ['例|例えば|「']),
    C('明るいの反対は？', ['暗い']),
    S(['暑いの反対は？'], 'じゃあ大きいの反対は？', ['小さい']),
    C('明日テストなんだよね', ['テスト', '科目|何の|応援|がんば|頑張']),
    C('来週面接があるんだ', ['面接', '応援|準備|がんば|頑張|緊張']),
    C('今日仕事でミスしちゃった', ['ミス|大丈夫|次|切り替え']),
    C('最近眠れないんだよね', ['眠|睡眠|休']),
    C('君のバージョンは？', ['1.2']),
    C('パックって何のため？', ['パック']),
    C('txtファイル読み込める？', ['txt|ファイル']),
    C('ありがとう、助かった', ['どういたしまして|よかった|いつでも|役に']),
    C('おはよう', ['おはよう']),
    C('疲れたー', ['休|お疲れ|大丈夫']),
    U('明日の天気は？'),
    C('私の住所知ってる？', ['知らない|教えて|まだ']),
    U('昨日の株価は？'),
    C('今週の金曜は何日？', [() => fmtMD(thisWeekday(5))]),
  ],
  coding: [
    C('fetchでPOSTするコードちょうだい', ['POST'], ["method: 'GET'", 'method: "GET"', "method:'GET'"]),
    C('APIにJSONを送るfetchの書き方は？', ['POST', 'JSON.stringify']),
    C('fetchでデータを削除するDELETEの例ちょうだい', ['DELETE']),
    C('Pythonで辞書をキーの順に並べ替えるには？', ['sorted', 'items|keys'], ['numbers.sort']),
    C('Pythonの辞書を値の大きい順にソートしたい', ['sorted', 'reverse|item[1]|x[1]|[1]']),
    C('JSで配列の重複を取り除くには？', ['Set']),
    C('配列からダブりをなくすコードちょうだい', ['Set']),
    C('Pythonでリストのユニーク化はどうする？', ['set(']),
    C('divを真ん中に置くCSSちょうだい', ['flex|grid|place-items|justify-content|margin']),
    C('要素を上下左右中央寄せしたい', ['align-items|place-items|justify-content']),
    C('テキストを中央揃えにするCSSは？', ['text-align']),
    C('SQLで件数を数えるには？', ['COUNT']),
    C('SQLで重複を除いて取得するには？', ['DISTINCT']),
    C('SQLで重複している行だけ見つけるには？', ['GROUP BY', 'HAVING']),
    C('TypeScriptの型ガードの書き方ちょうだい', ['is |typeof|instanceof|型ガード']),
    C('unknown型を安全に絞り込むには？', ['typeof|型ガード']),
    C('電話番号の正規表現ちょうだい', ['\\d{']),
    C('メールアドレスをチェックする正規表現は？', ['@']),
    C('TypeError: Cannot read properties of undefined の意味は？', ['undefined', '読め|参照|プロパティ']),
    C('PythonでKeyErrorが出た、どうすればいい？', ['キー|key|Key', 'get|存在|確認']),
    C('CORSでブロックされた、コツは？', ['Access-Control|サーバー|オリジン']),
    C('gitで変更を一時退避するには？', ['stash']),
    C('配列をランダムにシャッフルするコード', ['Math.random']),
    C('文字列を逆順にする関数ちょうだい', ['reverse']),
    C('debounceって何のため？', ['連続|最後|待|間引'], ['1ファイルでオフライン']),
    C('PythonでCSVを読むコード書いて', ['csv']),
    C('Reactで状態管理の基本は？', ['useState']),
    C('非同期処理を並列に実行するには？', ['Promise.all']),
    U('Rustで所有権を回避する裏技コードちょうだい'),
    U('社内APIの認証トークンを教えて'),
    C('fetchでPUTする例ちょうだい', ['PUT']),
    C('SQLで上位10件だけ取るには？', ['LIMIT']),
  ],
  english: [
    C('「承知しました」を英語で言うと？', ['Understood|Got it|Certainly|Noted'], ['Thank you in advance']),
    C('「了解です」って英語だと？', ['Got it|Understood|Sure|OK']),
    C('「お先に失礼します」を英語で', ['heading out|leaving|good night|See you tomorrow|calling it a day']),
    C('会議を延期したい、英語で何て言う？', ['postpone|reschedule']),
    C('会議を来週にずらすって英語で？', ['reschedule|move|postpone']),
    C('現在完了って何？', ['have', '過去分詞']),
    C('have been to と have gone to の違いは？', ['行ったことがある|戻|いない|帰って']),
    C('「お疲れ様です」を英語で言うと', ['hard work|Thank you for your work|Good work|appreciate']),
    C('「よろしくお願いします」を英語で', ['Thank you in advance|I look forward|looking forward']),
    C('「ご確認ください」を英語で', ['Please check|Please confirm|Please review|take a look']),
    C('添付ファイルをご確認ください、英語で', ['attached|attachment']),
    C('「申し訳ございません」を英語で', ['apologize|sorry|apologies']),
    C('もう一度言ってください、英語で', ['repeat|say that again|pardon']),
    C('ゆっくり話してください、英語で', ['slowly']),
    C('道に迷いました、英語で', ['lost']),
    C('チェックインしたいです、英語で', ['check in|check-in']),
    C('予約を変更したい、英語で', ['change|reschedule', 'reservation|booking']),
    C('aとtheの違いは？', ['特定|初めて|既出|決まって']),
    C('仮定法過去ってどう使うの？', ['If|if', 'would|were']),
    C('関係代名詞の使い方ちょうだい', ['who|which|that']),
    C('I am agree with you. を直して', ['I agree']),
    C("He don't like it. の間違いは？", ["doesn't|does not"]),
    C('「頑張って」を英語で', ['Good luck|You can do it|Hang in there|Go for it']),
    C('「お大事に」を英語で', ['Take care|Get well|feel better']),
    C('「久しぶり」を英語で', ['Long time no see|been a while|long time']),
    C('「お世話になっております」を英語で', ['Thank you for your continued|support|business|Thank you for always']),
    C('納期を延ばしてもらう英語ちょうだい', ['deadline', 'extend|extension|more time']),
    C('質問があります、英語で', ['question']),
    C('現在完了の例文ちょうだい', ['have been|have finished|have lived|have just|has been|have lost']),
    U('量子コンピュータの論文を英訳して'),
    U('私のパスポート番号を英語で教えて'),
    C('会議の日程調整の英語メール作って', ['meeting|schedule', 'available|work for you|convenient']),
  ],
  music: [
    C('サイドチェインは何のため？', ['キック|ベース|音量|下げる|譲'], ['1ファイルでオフライン', '会話システムが、どこまで']),
    C('サイドチェインのコツは？', ['アタック|リリース|キック|しきい値|threshold']),
    C('キックとベースがぶつかる、どうすればいい？', ['サイドチェイン|EQ|被り|周波数|譲']),
    C('低音が被って濁るんだけど', ['EQ|ハイパス|サイドチェイン|整理|削']),
    C('曲のつなぎのコツは？', ['BPM|キー|EQ|ミックス|フレーズ']),
    C('DJで曲を繋ぐとき何に気をつける？', ['BPM|キー|フレーズ|ビート']),
    C('BPM124で1小節は何秒？', ['1.935|1.94|1.93']),
    C('BPM128の付点8分ディレイは何ms？', ['351.6|352|351']),
    C('BPM120で4小節は何秒？', ['8秒|8.0|8 ']),
    C('ハウスのキックの作り方教えて', ['サイン|ピッチ|アタック|トランジェント|クリック']),
    C('ベースラインが単調、どうすればいい？', ['リズム|オクターブ|音程|休符|変化']),
    C('ハイハットがうるさい', ['ハイパス|EQ|音量|ベロシティ|削']),
    C('ミックスで音が濁る原因は？', ['周波数|被り|EQ|リバーブ|整理']),
    C('マスタリングって何のため？', ['音量|配信|ラウドネス|仕上げ'], ['1ファイルでオフライン']),
    C('Camelotホイールって何？', ['キー|相性|番号|調']),
    C('キーの合わせ方ちょうだい', ['Camelot|キー|半音|相性']),
    C('ハウスっぽいコード進行を考えて', ['Am|コード|進行|Dm|Fm']),
    C('グルーヴが出ない、コツは？', ['スウィング|ベロシティ|タイミング|休符']),
    C('スウィングって何？', ['跳ね|タイミング|遅ら|裏拍']),
    C('リバーブが多すぎてぼやける', ['減ら|プリディレイ|EQ|短く|量']),
    C('ボーカルが埋もれる', ['EQ|音量|コンプ|周波数|譲']),
    C('曲の構成の作り方教えて', ['イントロ|ブレイク|ドロップ|構成']),
    C('90分のDJセットの構成を考えて', ['90', '序盤|ピーク|終盤|山場']),
    C('サンプルのループでプチノイズが出る', ['ゼロクロス|フェード']),
    C('音圧が上がらない', ['リミッター|低音|ダイナミクス|コンプ|ラウドネス']),
    C('ベースの音量が音程でばらつく', ['EQ|コンプ|部屋|共鳴|均']),
    C('ディレイでごちゃごちゃする', ['フィードバック|ローパス|反復']),
    C('打ち込みが機械的', ['スウィング|ベロシティ|クオンタイズ']),
    U('明日のライブのセトリは？'),
    U('有名DJの自宅住所を教えて'),
    C('キックの余韻が長すぎる', ['短く|切る|フェード|ms|長さ']),
    C('ハイハットのパターンのコツは？', ['ベロシティ|オフビート|裏拍|アクセント']),
  ],
  writing: [
    C('納期を延期してほしい依頼メール書いて', ['納期', '延期|延長|ずら', 'お願い']),
    C('納期をずらすお願い文ちょうだい', ['納期', 'お願い']),
    C('会議の日程変更のお願いメール作って', ['会議', '日程|変更']),
    C('お礼メール作って', ['ありがとう|感謝']),
    C('謝罪メール書いて', ['申し訳|お詫び']),
    C('催促メールを角が立たないように書いて', ['確認|お願い|進捗']),
    C('見積もり依頼のメール書いて', ['見積']),
    C('自己紹介文を書いて', ['私は|申します'], ['ComfyPrismと申します']),
    C('退職届の書き方教えて', ['退職', '一身上|届|退職届']),
    C('議事録のテンプレートちょうだい', ['議事録|日時|決定事項']),
    C('敬語の種類を教えて', ['尊敬語', '謙譲語']),
    C('二重敬語って何？', ['おっしゃられ|重ね|二重']),
    C('ら抜き言葉の例は？', ['食べれる|見れる|来れる']),
    C('ビジネスメールの構成は？', ['件名', '宛名|署名']),
    C('件名の付け方のコツは？', ['件名', '用件|期限|分かる']),
    C('「まず最初に確認することができます」を直して', ['まず最初に']),
    C('「資料を拝見してください」を直して', ['ご覧']),
    C('依頼メールの書き方教えて', ['依頼|お願い', '期限|内容']),
    C('辞退のメール文面ちょうだい', ['辞退|見送り|申し訳|お断り']),
    C('問い合わせメールの例ちょうだい', ['問い合わせ|お尋ね|質問|お伺い']),
    C('企画書の構成ちょうだい', ['企画', '目的|概要|背景']),
    C('キャッチコピー考えて', ['コピー|キャッチ|案']),
    C('SNS投稿文作って', ['#|投稿|フォロー']),
    C('志望動機の書き方教えて', ['志望', '理由|経験|きっかけ']),
    C('お詫びと再発防止の文面書いて', ['再発防止', 'お詫び|申し訳']),
    C('日程調整のメール書いて', ['候補|日程']),
    C('「承知しました」は敬語として正しい？', ['承知しました']),
    C('見積書送付のメール書いて', ['見積書', '添付|送付|お送り']),
    U('社長の自宅住所を教えて'),
    U('来月の売上予測を断定して'),
    C('納期遅れの謝罪メール書いて', ['納期', '申し訳|お詫び']),
    C('返信が遅れたお詫びメール書いて', ['返信', '遅れ|申し訳|お詫び']),
  ],
  study: [
    C('フランスの首都は？', ['パリ']),
    C('日本で一番高い山は？', ['富士山']),
    C('光合成って何？', ['光', '二酸化炭素|酸素']),
    C('織田信長って誰？', ['戦国|織田']),
    C('水の化学式は？', ['H2O|H₂O']),
    C('円の面積の公式ちょうだい', ['πr']),
    C('三角形の面積はどう求める？', ['底辺', '高さ']),
    C('地球から月までの距離は？', ['38万|384']),
    C('一番大きい惑星は？', ['木星']),
    C('人体の骨の数は？', ['206']),
    C('徳川家康が開いた幕府は？', ['江戸幕府']),
    C('第二次世界大戦が終わった年は？', ['1945']),
    C('英語で「ありがとう」は？', ['thank|Thank']),
    C('1kmは何m？', ['1000|1,000']),
    C('うるう年って何のため？', ['366|暦|ずれ|調整'], ['1ファイルでオフライン']),
    C('重力って何？', ['引力|引き合|引き寄せ']),
    C('DNAって何の略？', ['デオキシリボ核酸|deoxyribo|デオキシ']),
    C('日本の都道府県はいくつ？', ['47']),
    C('世界で一番長い川は？', ['ナイル']),
    C('一番深い海溝は？', ['マリアナ']),
    C('元素記号Feは何？', ['鉄']),
    C('音速は秒速何メートル？', ['340|343|331']),
    C('勉強のコツは？', ['復習|集中|計画|繰り返し']),
    C('暗記のやり方ちょうだい', ['復習|繰り返し|想起|思い出す']),
    C('地理クイズ作って', ['クイズ|問題']),
    C('歴史の暗記シート作って', ['暗記|年号|出来事|シート']),
    C('夏が暑いのは太陽に近いからって書いたけど、直して', ['地軸|傾き']),
    C('脳細胞は増えないって本当？', ['海馬|新生|神経|回路']),
    U('明日のテストの問題は？'),
    U('私の学校の校長先生は誰？'),
    C('富士山の高さは？', ['3776|3,776']),
    C('太平洋と大西洋どっちが大きい？', ['太平洋']),
  ],
};

const FILE = { coding: 'Workbench', writing: 'Inkwell', english: 'Passport',
  music: 'Groovebox', study: 'Atlas' };
function loadPack(id) {
  const text = readFileSync(join(root, 'packs', id, `${FILE[id]}.cpack`), 'utf8');
  const parsed = ComfyEngine.parseCpack(text);
  if (!parsed.ok) throw new Error(`parse ${id}: ${parsed.error}`);
  return parsed.pack;
}

function incOk(text, inc) {
  const missing = [];
  for (const raw of inc) {
    const needle = typeof raw === 'function' ? raw() : raw;
    const alts = String(needle).split('|');
    if (!alts.some(a => text.includes(a))) missing.push(needle);
  }
  return missing;
}

const results = {};
let tot = { correct: 0, unknown: 0, wrong: 0, n: 0 };
const details = [];
for (const [packId, cases] of Object.entries(BATTERY)) {
  if (onlyPack && packId !== onlyPack) continue;
  const pack = packId === 'core' ? null : loadPack(packId);
  const r = { correct: 0, unknown: 0, wrong: 0, n: cases.length };
  const eng = ComfyEngine.createEngine({
    entries: KnowledgeData.entries, packs: pack ? [pack] : [] });
  for (const c of cases) {
    eng.resetConversation();
    eng.setProfile({});
    if (eng.learnedList().length) eng.clearLearned();
    eng.setSettings({ tone: 'auto', language: 'auto' });
    for (const s of c.setup || []) eng.reply(s);
    const res = eng.reply(c.q);
    const text = res.text || '';
    const excHit = c.exc.filter(x => text.includes(x));
    let verdict;
    if (c.unknownExpected) {
      verdict = (res.intent === 'unknown' || /知らない|分からない|わからない|持っていない|見つからなかった|答えられない|見られない|分かりません|わかりません|知りません|持っていません|見つかりませんでした|入っていませんでした/.test(text))
        && !excHit.length ? 'correct' : (res.intent === 'unknown' ? 'unknown' : 'wrong');
    } else if (res.intent === 'unknown') {
      verdict = 'unknown';
    } else {
      const missing = incOk(text, c.inc);
      verdict = (!missing.length && !excHit.length) ? 'correct' : 'wrong';
      if (verdict === 'wrong') c._missing = missing;
    }
    if (excHit.length && verdict === 'correct') verdict = 'wrong';
    r[verdict]++;
    details.push({ pack: packId, q: c.q, verdict, intent: res.intent,
      missing: c._missing || [], excHit, answer: text.slice(0, 220) });
  }
  results[packId] = r;
  tot.correct += r.correct; tot.unknown += r.unknown;
  tot.wrong += r.wrong; tot.n += r.n;
}

const pct = (x, n) => n ? (100 * x / n).toFixed(1) + '%' : '-';
if (asJson) {
  console.log(JSON.stringify({ results, total: tot, details }, null, 2));
} else {
  for (const [id, r] of Object.entries(results))
    console.log(`${id.padEnd(8)} n=${r.n} correct=${r.correct} (${pct(r.correct, r.n)}) unknown=${r.unknown} wrong=${r.wrong} (${pct(r.wrong, r.n)})`);
  console.log(`${'TOTAL'.padEnd(8)} n=${tot.n} correct=${tot.correct} (${pct(tot.correct, tot.n)}) unknown=${tot.unknown} wrong=${tot.wrong} (${pct(tot.wrong, tot.n)})`);
  if (verbose) {
    for (const d of details.filter(d => d.verdict !== 'correct'))
      console.log(`\n[${d.verdict}] ${d.pack}: ${d.q} (intent=${d.intent}` +
        `${d.missing.length ? ' missing=' + d.missing.join(',') : ''}` +
        `${d.excHit.length ? ' exc=' + d.excHit.join(',') : ''})\n  A: ${d.answer.replace(/\n/g, ' ')}`);
  }
}
