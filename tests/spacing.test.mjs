import test from 'node:test';
import assert from 'node:assert/strict';
import { findQuickErrors, applyQuickErrors } from '../app/lib/quickCheck.mjs';
import { findSpacingErrors } from '../app/lib/spacing.mjs';
import { buildFixItems, applyFixAll, highlightSegments } from '../app/lib/fixAll.mjs';
import { NORMAL_SENTENCES } from './fixtures/normalSentences.mjs';

const fix = (text) => applyQuickErrors(text, findQuickErrors(text));
const fixAllText = (text) => applyFixAll(text, buildFixItems({ text, stage: 'done' })).text;

test('떨어진 조사: 어떤 낱말이든 앞말에 붙인다 (백량금 이라도)', () => {
  const e = findQuickErrors('백량금 이라도 좋다');
  assert.equal(e.length, 1);
  assert.deepEqual([e[0].wrong, e[0].right], ['백량금 이라도', '백량금이라도']);
  assert.match(e[0].reason, /띄어쓰기/);
  assert.equal(fix('백량금 이라도 좋다'), '백량금이라도 좋다');
  assert.equal(fix('쿠르릉 에서 만났다'), '쿠르릉에서 만났다');
  assert.equal(fix('아무개 한테서 들었다'), '아무개한테서 들었다');
  assert.equal(fix('3 부터 5 까지'), '3부터 5까지');
  assert.equal(fix('책 입니다'), '책입니다');
  assert.equal(fix('인원들 이었다'), '인원들이었다');
  assert.equal(fix('읽었다 라고 했다'), '읽었다라고 했다');
});

test('떨어진 조사 뒤에 조사가 더 붙어도 한 항목으로 붙인다', () => {
  assert.equal(fix('쿠르릉 에서는 안 된다'), '쿠르릉에서는 안 된다');
  assert.equal(fix('쿠르릉 까지도 간다'), '쿠르릉까지도 간다');
  assert.equal(findQuickErrors('쿠르릉 에서는 안 된다').length, 1);
});

test('공백이 여러 칸이어도 조사는 붙인다 (탭 포함)', () => {
  assert.equal(fix('백량금   이라도 좋다'), '백량금이라도 좋다');
  assert.equal(fix('백량금\t이라도 좋다'), '백량금이라도 좋다');
});

test('기존 규칙 후보와 이어지면 한 항목으로 합친다 (몇일 이라도)', () => {
  const e = findQuickErrors('몇일 이라도 좋다');
  assert.equal(e.length, 1);
  assert.equal(fix('몇일 이라도 좋다'), '며칠이라도 좋다');
});

test('연속 공백: 두 칸·세 칸은 한 칸으로 (안녕  하세요)', () => {
  for (const [src, out] of [['안녕  하세요', '안녕 하세요'], ['안녕   하세요', '안녕 하세요'], ['안녕     하세요', '안녕 하세요']]) {
    const e = findQuickErrors(src);
    assert.equal(e.length, 1, src);
    assert.equal(e[0].reason, '띄어쓰기 오류: 공백 한 칸으로');
    assert.equal(e[0].kind, 'space');
    assert.equal(fix(src), out);
  }
});

test('연속 공백: 탭 두 개·전각 공백·섞인 공백도 한 칸으로', () => {
  assert.equal(fix('안녕\t\t하세요'), '안녕 하세요');
  assert.equal(fix('안녕\u3000\u3000하세요'), '안녕 하세요');
  assert.equal(fix('안녕 \t 하세요'), '안녕 하세요');
  assert.equal(fix('안녕\u00a0\u00a0하세요'), '안녕 하세요');
});

test('연속 공백: 줄바꿈·줄 맨 앞 들여쓰기·줄 끝 공백은 건드리지 않는다', () => {
  assert.deepEqual(findQuickErrors('    들여쓴 첫 줄\n  둘째 줄'), []);
  assert.deepEqual(findQuickErrors('끝에 공백  \n다음 줄'), []);
  assert.deepEqual(findQuickErrors('마지막 줄 끝   '), []);
  assert.deepEqual(findQuickErrors('가\n\n\n나'), []);
  assert.deepEqual(findQuickErrors('가  \n  나'), []);
  assert.deepEqual(findQuickErrors('\t탭 들여쓰기'), []);
  const src = '  첫 줄  끝  \n  둘째  줄\n\n셋째 줄';
  assert.equal(fix(src), '  첫 줄 끝  \n  둘째 줄\n\n셋째 줄');
});

test('연속 공백: 단일 공백·탭·전각 공백 하나는 오류가 아니다', () => {
  assert.deepEqual(findQuickErrors('안녕 하세요'), []);
  assert.deepEqual(findQuickErrors('안녕\t하세요'), []);
  assert.deepEqual(findQuickErrors('안녕\u3000하세요'), []);
});

test('보호 구간(따옴표 인용·코드·주소) 안의 공백과 조사는 건드리지 않는다', () => {
  assert.deepEqual(findQuickErrors('그는 "안녕   하세요" 라고 말했다').map(e => e.wrong), []);
  assert.deepEqual(findQuickErrors('\u0060코드   두칸\u0060 뒤에 나머지'), []);
  assert.deepEqual(findQuickErrors('\u0060\u0060\u0060\n함수   호출 이라도\n\u0060\u0060\u0060'), []);
  assert.deepEqual(findQuickErrors('https://example.com 에서 봤다'), []);
  assert.deepEqual(findQuickErrors('“백량금 이라도” 좋다'), []);
  const withProtected = findQuickErrors('그는 "백량금 이라도   좋다" 했다', { includeProtected: true });
  assert.ok(withProtected.length >= 1 && withProtected.every(e => e.protected));
  assert.equal(fix('그는 "백량금 이라도   좋다" 했다'), '그는 "백량금 이라도   좋다" 했다');
});

test('인용문 밖의 오류는 인용 안이 있어도 고친다', () => {
  assert.equal(fix('"안녕   하세요" 라고 했다  끝'), '"안녕   하세요" 라고 했다 끝');
});

test('조건부 제외: 의존명사 이, 동사 잇다, 지시어 뒤의 이 계열은 건드리지 않는다', () => {
  assert.deepEqual(findQuickErrors('아는 이라도 있으면 알려 줘.'), []);
  assert.deepEqual(findQuickErrors('그 뒤를 이었다.'), []);
  assert.deepEqual(findQuickErrors('그 이나 나나 똑같다.'), []);
  assert.deepEqual(findQuickErrors('간 이며 온 이며 모두 왔다.'), []);
});

test('일부러 잡지 않는 낱말: 단독 낱말이거나 오탐이 큰 것', () => {
  for (const s of ['집 밖에 나갔다.', '일을 마저 끝냈다.', '보다 좋은 결과', '컵 라면 한 그릇', '한국 이란 경기', '프리츠 랑 감독', '머리에 이고 갔다', '그가 씩 웃었다', '상황 인지 능력', '할 만큼 했다', '웃을 뿐이다', '노력한 대로 거뒀다', '같이 가자', '금 은 동', '갑 을 병']) {
    assert.deepEqual(findQuickErrors(s).map(e => e.wrong), [], s);
  }
});

test('영문·기호가 앞말이면 잡지 않는다 (한글·숫자 앞말만)', () => {
  assert.deepEqual(findSpacingErrors('iPhone 에서 샀다'), []);
  assert.deepEqual(findSpacingErrors('말했다. 에서는'), []);
});

test('전체 수정: 조사 붙이기와 공백 정리가 한 번에 적용된다', () => {
  assert.equal(fixAllText('백량금 이라도 좋다'), '백량금이라도 좋다');
  assert.equal(fixAllText('안녕  하세요'), '안녕 하세요');
  assert.equal(fixAllText('안녕  하세요. 백량금 이라도   좋다.\n  들여쓰기는   그대로'), '안녕 하세요. 백량금이라도 좋다.\n  들여쓰기는 그대로');
});

test('목록·붉은 표시: 공백 항목은 눈에 보이는 문구와 표시 종류를 가진다', () => {
  const text = '안녕  하세요';
  const items = buildFixItems({ text, stage: 'done' });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'space');
  assert.equal(items[0].status, 'apply');
  assert.equal(items[0].showWrong, '안녕[공백 2칸]하세요');
  assert.equal(items[0].showRight, '안녕 하세요');
  assert.equal(items[0].reason, '띄어쓰기 오류: 공백 한 칸으로');
  const segs = highlightSegments(text, items);
  assert.deepEqual(segs.map(s => [s.text, s.kind]), [['안녕', undefined], ['  ', 'space'], ['하세요', undefined]]);
});

test('AI 제안과 같은 곳이면 중복 없이 한 항목', () => {
  const text = '백량금 이라도 좋다';
  const ai = { originalText: text, errors: [{ id: 'a1', wrong: '백량금 이라도', right: '백량금이라도', start: 0, end: 7, explain: '붙여 씁니다' }] };
  const items = buildFixItems({ text, ai, stage: 'done' });
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'quick');
  const inner = { originalText: text, errors: [{ id: 'a2', wrong: '이라도', right: '이라도', start: 4, end: 7, explain: 'x' }] };
  assert.equal(buildFixItems({ text, ai: inner, stage: 'done' }).length, 1);
});

test('정상 문장 오탐 0 (띄어쓰기 일반 규칙 포함)', () => {
  for (const s of NORMAL_SENTENCES) assert.deepEqual(findQuickErrors(s).map(e => e.wrong), [], s);
});

test('재검사: 고친 글에서는 더 이상 걸리지 않는다', () => {
  for (const s of ['백량금 이라도 좋다', '안녕  하세요', '쿠르릉 에서는   안녕  하세요 까지']) assert.deepEqual(findQuickErrors(fix(s)), [], s);
});
test('AI가 같은 곳의 띄어쓰기만 다르게 제안하면 목록에서 뺀다 (공백 한 칸 규칙이 우선)', () => {
  const text = '안녕  하세요. 학교 에서는   공부한다.';
  const mk = (id, w, r) => ({ id, wrong: w, right: r, start: text.indexOf(w), end: text.indexOf(w) + w.length, explain: 'x' });
  const ai = { originalText: text, errors: [mk('a1', '안녕  하세요', '안녕하세요'), mk('a2', '학교 에서는', '학교에서는'), mk('a3', '에서는   공부한다', '에서는 공부한다')] };
  const items = buildFixItems({ text, ai, stage: 'done' });
  assert.ok(items.every(i => i.source === 'quick'), JSON.stringify(items.map(i => [i.source, i.wrong])));
  assert.equal(applyFixAll(text, items).text, '안녕 하세요. 학교에서는 공부한다.');
});

test('AI가 띄어쓰기 말고 다른 것을 제안하면 겹쳐도 확인 필요로 남긴다', () => {
  const text = '백량금 이라도 좋다';
  const ai = { originalText: text, errors: [{ id: 'a9', wrong: '백량금 이라도 좋다', right: '백량금이 좋다', start: 0, end: 10, explain: 'x' }] };
  const items = buildFixItems({ text, ai, stage: 'done' });
  assert.deepEqual(items.map(i => [i.source, i.status]), [['ai', 'review'], ['quick', 'apply']]);
});