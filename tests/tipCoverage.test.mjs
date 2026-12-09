import test from 'node:test';
import assert from 'node:assert/strict';
import { TIPS } from '../app/data/tips.mjs';
import { NORMAL_SENTENCES } from './fixtures/normalSentences.mjs';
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

// 정상 문장 오탐 0: 문장 목록은 tests/fixtures/normalSentences.mjs (복수 표준어·허용 표기 포함)
test('정상 문장은 하나도 오탐하지 않는다 (복수 표준어 포함)', () => {
  assert.ok(NORMAL_SENTENCES.length >= 200);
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

test('외래어 오표기 뒤에 다양한 조사가 붙어도 검출·교정된다 (운영에서 발견한 누락)', () => {
  assert.equal(fix('쵸콜렛이랑 컨셉이 좋다'), '초콜릿이랑 콘셉트가 좋다');
  assert.equal(fix('화이팅이야'), '파이팅이야');
  assert.equal(fix('컨셉이라도 좋다'), '콘셉트라도 좋다');
  assert.equal(fix('쥬스랑 케익이나 먹자'), '주스랑 케이크나 먹자');
  assert.equal(fix('메세지에게 말했다'), '메시지에게 말했다');
  assert.equal(fix('악세사리마저 샀다'), '액세서리마저 샀다');
  assert.equal(fix('화이팅하고 쵸콜렛조차'), '파이팅하고 초콜릿조차');
});
