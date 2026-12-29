// 화면의 글을 귀로 듣기 좋은 말로 바꾼다 (화면에 보이는 글은 그대로다)
const BOOK = {창: '창세기', 출: '출애굽기', 레: '레위기', 민: '민수기', 신: '신명기', 수: '여호수아', 삿: '사사기', 룻: '룻기', 삼상: '사무엘상', 삼하: '사무엘하', 왕상: '열왕기상', 왕하: '열왕기하', 대상: '역대상', 대하: '역대하', 스: '에스라', 느: '느헤미야', 에: '에스더', 욥: '욥기', 시: '시편', 잠: '잠언', 전: '전도서', 아: '아가', 사: '이사야', 렘: '예레미야', 애: '예레미야애가', 겔: '에스겔', 단: '다니엘', 호: '호세아', 욜: '요엘', 암: '아모스', 옵: '오바댜', 욘: '요나', 미: '미가', 나: '나훔', 합: '하박국', 습: '스바냐', 학: '학개', 슥: '스가랴', 말: '말라기',
  마: '마태복음', 막: '마가복음', 눅: '누가복음', 요: '요한복음', 행: '사도행전', 롬: '로마서', 고전: '고린도전서', 고후: '고린도후서', 갈: '갈라디아서', 엡: '에베소서', 빌: '빌립보서', 골: '골로새서', 살전: '데살로니가전서', 살후: '데살로니가후서', 딤전: '디모데전서', 딤후: '디모데후서', 딛: '디도서', 몬: '빌레몬서', 히: '히브리서', 약: '야고보서', 벧전: '베드로전서', 벧후: '베드로후서', 요일: '요한일서', 요이: '요한이서', 요삼: '요한삼서', 유: '유다서', 계: '요한계시록'};
const AB = Object.keys(BOOK).sort((a, b) => b.length - a.length).join('|'), D = '\\s*[-–—~∼]\\s*';
const NAME = new RegExp(`(^|[^가-힣A-Za-z0-9])(${AB})\\.?\\s*(?=\\d{1,3}\\s*(?:[:：]\\s*\\d|[장편]))`, 'g');
const REF = new RegExp(`(\\d{1,3})\\s?[:：]\\s?(\\d{1,3})(?![\\d:：])(?:${D}(?:(\\d{1,3})\\s?[:：]\\s?)?(\\d{1,3})(?![\\d:：]))?((?:\\s*,\\s*\\d{1,3}(?:${D}\\d{1,3})?(?!\\s*[\\d:：가-힣]))*)\\s*절?`, 'g');
const KO = /[가-힣]/, FOREIGN = /[A-Za-z\u00c0-\u024f\u0370-\u03ff\u0590-\u05ff\u1f00-\u1fff]/;

function refs(t) {
  t = t.replace(NAME, (_, a, b) => `${a}${BOOK[b]} `);
  let psalm = false, end = 0;
  return t.replace(REF, (m, c, v, c2, v2, more, at) => {
    const pre = t.slice(Math.max(0, at - 14), at), post = t.slice(at + m.length, at + m.length + 8);
    if (/[\d:：.]$/.test(pre)) return m;                       // 12:30:45처럼 더 긴 숫자의 일부
    if (/(비율|비|점수|스코어)[은는이가을를]?\s*$/.test(pre) || /^\s*(의\s*)?비율/.test(post)) return `${c} 대 ${v}`;
    if (/(오전|오후|새벽|아침|점심|저녁|밤|시각|시간|AM|PM)[은는이가]?\s*$/i.test(pre) || /^\s*(분|AM|PM|에\s*(시작|출발|도착))/i.test(post) || /^0/.test(v)) return +c < 25 && +v < 60 ? `${+c}시${+v ? ` ${+v}분` : ''}` : m;
    psalm = /시편\s*$/.test(pre) || psalm && /^[\s;,·과와및]*$/.test(t.slice(end, at)); end = at + m.length;
    const u = psalm ? '편' : '장', list = (more.match(new RegExp(`\\d+(?:${D}\\d+)?`, 'g')) || []).map(x => ', ' + x.split(new RegExp(D)).map(n => n + '절').join('에서 '));
    return `${c}${u} ${v}절` + (v2 ? c2 ? `에서 ${c2}${u} ${v2}절` : `에서 ${v2}절` : '') + list.join('');
  }).replace(new RegExp(`(\\d{1,3})${D}(\\d{1,3})\\s*([장절편])(?![가-힣]*\\d)`, 'g'), '$1$3에서 $2$3');
}
// 바로 앞에서 한국어로 말한 것을 되풀이하는 괄호 속 외국어를 뺀다: 가현설(Docetism)
function parens(t) {
  if (!KO.test(t)) return t;
  t = t.replace(/\s*([(（[])([^()（）[\]]*)[)）\]]/g, (m, _, x) => FOREIGN.test(x) && !KO.test(x) && !/\d\s*[:：]\s*\d/.test(x) ? '' : m);
  return t.replace(/\s*[(（]([^()（）]*)$/, (m, x) => FOREIGN.test(x) && !KO.test(x) ? '' : m)      // 문장이 괄호 안에서 나뉜 것
    .replace(/^([^()（）]*)[)）]/, (m, x) => FOREIGN.test(x) && !KO.test(x) ? '' : m);
}
export function speakable(t, {foreign = true} = {}) {
  t = refs(foreign ? parens(t) : t);
  return t.replace(/[(（]\s*[)）]/g, '').replace(/\s+([.,!?…])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}
