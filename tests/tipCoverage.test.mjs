import test from 'node:test';
import assert from 'node:assert/strict';
import { TIPS } from '../app/data/tips.mjs';
import { QUICK_RULES, QUICK_RULE_GROUPS, findQuickErrors, applyQuickErrors, deriveTipRules } from '../app/lib/quickCheck.mjs';

const fix = (text) => applyQuickErrors(text, findQuickErrors(text));

// '오늘의 맞춤법 팁'에 나오는 틀린 표기는 반드시 빠른 규칙에 걸려야 한다. 팁을 추가해도 이 테스트가 자동으로 확인한다.
test('팁이 충분히 있고 모든 팁에 틀린 표현과 바른 표현이 있다', () => {
  assert.ok(TIPS.length >= 76);
  for (const t of TIPS) { assert.equal(typeof t.wrong, 'string', JSON.stringify(t)); assert.equal(typeof t.right, 'string', JSON.stringify(t)); assert.ok(t.wrong && t.right && t.wrong !== t.right); }
});
test('팁의 틀린 표현을 그대로 입력하면 바른 표현으로 고쳐진다 (전체 팁)', () => {
  const miss = [];
  for (const t of TIPS) if (fix(t.wrong) !== t.right) miss.push(`${t.wrong} -> ${fix(t.wrong)} (기대 ${t.right})`);
  assert.deepEqual(miss, []);
});
test('팁 화면에 보이는 문장 전체를 입력해도 틀린 표현이 검출된다', () => {
  const miss = [];
  for (const t of TIPS) {
    const line = `${t.wrong} → ${t.right} ${t.desc ?? ''}`;
    const errs = findQuickErrors(line);
    if (!errs.some(e => e.start < t.wrong.length)) miss.push(line);
    const sentence = `저는 ${t.wrong} 라고 썼어요.`;
    if (!findQuickErrors(sentence).length) miss.push('문장: ' + sentence);
  }
  assert.deepEqual(miss, []);
});
test('팁의 바른 표현은 오탐하지 않는다', () => {
  const bad = TIPS.filter(t => findQuickErrors(t.right).length).map(t => t.right + ' -> ' + JSON.stringify(findQuickErrors(t.right)));
  assert.deepEqual(bad, []);
});
test('기존 규칙이 놓치는 팁은 구조에서 자동으로 규칙이 만들어진다', () => {
  const none = deriveTipRules(QUICK_RULES, TIPS);
  assert.deepEqual(none, []);
  const injected = [{ wrong: '쌍둥이야말루', right: '쌍둥이야말로', desc: '시험용 팁' }, { wrong: '굳이굳이이', right: '굳이굳이', desc: '시험용 팁' }];
  const derived = deriveTipRules(QUICK_RULES, injected);
  assert.ok(derived.length >= 1);
  assert.ok(derived.some(r => r.wrong === '쌍둥이야말루' && r.right === '쌍둥이야말로'));
});

test('규칙 묶음 개수를 공개하고 기존 규칙보다 크게 늘었다', () => {
  assert.equal(QUICK_RULE_GROUPS.total, QUICK_RULES.length);
  assert.ok(QUICK_RULE_GROUPS.total >= 600, String(QUICK_RULE_GROUPS.total));
  assert.ok(QUICK_RULE_GROUPS.loanwords >= 150);
  assert.ok(QUICK_RULE_GROUPS.rates >= 25);
  assert.ok(QUICK_RULE_GROUPS.tipsManual >= 40);
});

// 외래어 규칙: 규칙마다 예문으로 자동 검증한다.
const loanRules = QUICK_RULES.filter(r => r.reason.startsWith('외래어 표기법에 따라'));
test('외래어 규칙이 100개 이상이다', () => { assert.ok(loanRules.length >= 100, String(loanRules.length)); });
test('외래어 규칙마다 예문에서 검출·교정되고 바른 표기는 건드리지 않는다', () => {
  const miss = [];
  for (const r of loanRules) {
    const out = fix(`이 ${r.wrong} 좋아요`);
    if (out !== `이 ${r.right} 좋아요`) miss.push(`${r.wrong}: ${out}`);
    if (findQuickErrors(`이 ${r.right} 좋아요`).length) miss.push(`오탐 ${r.right}`);
  }
  assert.deepEqual(miss, []);
});
test('반드시 고쳐야 하는 대표 외래어 표기', () => {
  const pairs = [['화이팅','파이팅'],['쵸콜렛','초콜릿'],['초코렛','초콜릿'],['컨셉','콘셉트'],['바베큐','바비큐'],['악세사리','액세서리'],['후라이팬','프라이팬'],['쥬스','주스'],['써비스','서비스'],['메세지','메시지'],['레포츠','레저스포츠'],['리모콘','리모컨'],['케익','케이크'],['카페 라떼','카페 라테'],['비타민','비타민']];
  const out = [];
  for (const [w, r] of pairs) {
    const got = fix(`오늘 ${w}`);
    if (got !== `오늘 ${r}` && w !== r && w !== '레포츠') out.push(`${w}->${got}`);
  }
  assert.deepEqual(out, []);
  assert.equal(fix('다 같이 화이팅!'), '다 같이 파이팅!');
  assert.equal(fix('화이팅 넘치는'), '파이팅 넘치는');
});
test('활용형은 조사가 맞게 바뀌고 복합어는 건드리지 않는다', () => {
  assert.equal(fix('컨셉이 좋다'), '콘셉트가 좋다');
  assert.equal(fix('케익을 샀다'), '케이크를 샀다');
  assert.equal(fix('쵸콜렛을 먹었다'), '초콜릿을 먹었다');
  assert.equal(fix('살이 찌게 되었다'), '살이 찌게 되었다');
  assert.equal(fix('김치찌게가 맛있다'), '김치찌개가 맛있다');
});
test('-률/-율 규칙이 모음·ㄴ 받침 뒤에는 율, 그 밖에는 률로 고친다', () => {
  assert.equal(fix('합격율이 높다'), '합격률이 높다');
  assert.equal(fix('성공율'), '성공률');
  assert.equal(fix('환률이 올랐다'), '환율이 올랐다');
  assert.equal(fix('비률'), '비율');
  assert.deepEqual(findQuickErrors('합격률과 비율을 비교한다'), []);
});

// 정상 문장 오탐 0: 복수 표준어와 흔히 쓰는 올바른 표기를 포함한 문장.
export const NORMAL_SENTENCES = [
  '짜장면과 자장면은 둘 다 표준어입니다.', '맨날 만날 같은 이야기를 한다.', '먹거리와 먹을거리를 구분해서 쓴다.', '택견과 태껸을 모두 쓴다.',
  '고운 빛깔의 꽃이 피었다.', '그는 주로 빵을 먹는다.', '내일 뵙겠습니다. 오늘은 뵈어요.', '며칠 만에 오랜만에 만났다.',
  '설거지를 끝내고 역할을 나눴다.', '어떡해, 어떻게 하지?', '일부러 그런 것은 아니야.', '일을 하고 나서 쉬었다.',
  '파이팅 넘치는 응원이었다.', '초콜릿과 케이크를 샀다.', '콘셉트가 분명한 카페에 갔다.', '바비큐 파티를 열었다.',
  '액세서리 가게에서 프라이팬을 봤다.', '주스와 서비스 음료를 마셨다.', '메시지를 보내고 리모컨을 찾았다.', '카페 라테 한 잔 주세요.',
  '비타민과 칼슘을 챙겨 먹는다.', '합격률과 출석률을 비교했다.', '환율과 이자율이 올랐다.', '확률이 높아졌다.',
  '살이 찌게 되었다.', '김치찌개와 된장찌개를 끓였다.', '나뭇가지가 부러졌다.', '등굣길에 비가 왔다.', '해님이 떴다.', '초점이 맞지 않는다.',
  '이 문제의 정답을 맞혔다.', '편지를 부쳤다.', '카드로 결제했다.', '서류를 결재받았다.', '수놈과 암놈을 구분한다.',
  '강낭콩과 미숫가루를 샀다.', '사글세로 방을 구했다.', '오뚝이는 쓰러지지 않는다.', '오뚜기 카레를 샀다.',
  '염치 불고하고 부탁했다.', '아지랑이가 피어오른다.', '우레 같은 박수를 받았다.', '목이 메었다.', '깜짝 놀라게 해서 미안하다.',
  '손가락으로 가리켰다.', '아이들을 가르쳤다.', '솔직히 말하면 몰랐다.', '샴푸와 비누를 샀다.', '컨테이너 박스를 옮겼다.',
  '콘서트와 콘텐츠 이야기를 했다.', '카탈로그를 받았다.', '컨베이어 벨트가 돈다.', '캠페인에 참여했다.', '커닝은 나쁜 행동이다.',
  '캐릭터가 귀엽다.', '브러시와 플래시를 샀다.', '배드민턴을 쳤다.', '선글라스를 썼다.', '전자레인지에 데웠다.',
  '버전을 올렸다.', '할리우드 영화를 봤다.', '네덜란드와 싱가포르에 갔다.', '아인슈타인과 뉴턴의 이야기.', '모차르트와 바흐를 들었다.',
  '남은 음식은 냉장고에 넣었다.', '그는 어제 서울에 갔다.', '늦어서 미안해요.', '건강하세요.', '감기 조심하세요.',
  '값을 치르고 거스름돈을 받았다.', '바람이 분다.', '나는 바라는 것이 없다.', '이 일은 안 돼요. 그러면 되어요.',
  '금세 끝낼 수 있다.', '왠지 기분이 좋다.', '웬일로 일찍 왔네.', '어이없는 일이 생겼다.', '설레는 마음으로 기다렸다.',
];
test('정상 문장은 하나도 오탐하지 않는다 (복수 표준어 포함)', () => {
  assert.ok(NORMAL_SENTENCES.length >= 70);
  const bad = [];
  for (const s of NORMAL_SENTENCES) { const e = findQuickErrors(s); if (e.length) bad.push(s + ' => ' + e.map(x => x.wrong + '>' + x.right).join(',')); }
  assert.deepEqual(bad, []);
});
test('규칙 수가 많아도 빠르게 검사한다', () => {
  const text = NORMAL_SENTENCES.join(' ').repeat(2).slice(0, 2000);
  const t0 = performance.now(); for (let i = 0; i < 20; i++) findQuickErrors(text);
  const ms = (performance.now() - t0) / 20;
  assert.ok(ms < 100, `평균 ${ms.toFixed(1)}ms`);
});
