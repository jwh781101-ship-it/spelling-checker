import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFixItems, applyFixAll, highlightSegments, countByStatus, planFixRefresh, sameQuickAndAI, verifyCandidates, verifiedAgree } from '../app/lib/fixAll.mjs';

const ai = (text, errors) => ({ originalText: text, errors });
const okVerify = (e) => ({ id: e.id, source: 'nikl', found: true, verdict: '일치', officialRight: e.right, evidence: { candidateMentioned: true } });

test('빠른 규칙 결과만으로 목록과 전체 수정이 된다 (AI 대기 없이)', () => {
  const text = '내일 몇일 걸려 화이팅 하자';
  const items = buildFixItems({ text });
  assert.deepEqual(items.map(i => [i.wrong, i.right, i.status]), [['몇일', '며칠', 'apply'], ['화이팅', '파이팅', 'apply']]);
  assert.ok(items.every(i => i.reason));
  const out = applyFixAll(text, items);
  assert.equal(out.text, '내일 며칠 걸려 파이팅 하자'); assert.equal(out.count, 2);
});
test('보호 구간(인용·주소·코드)의 항목은 목록에는 있고 전체 수정에서는 빠진다', () => {
  const text = '그가 "몇일 뒤"라고 했고 몇일 지났다 https://a.com/몇일';
  const items = buildFixItems({ text });
  const st = countByStatus(items);
  assert.ok(st.protected >= 1 && st.apply >= 1);
  assert.ok(items.filter(i => i.status === 'protected').every(i => /보호|안이라/.test(i.note) || i.note));
  const out = applyFixAll(text, items);
  assert.ok(out.text.includes('"몇일 뒤"')); assert.ok(out.text.includes('https://a.com/몇일')); assert.ok(out.text.includes('며칠 지났다'));
});
test('AI 후보가 빠른 규칙과 같으면 한 항목으로 합친다', () => {
  const text = '몇일 걸린다'; const q = buildFixItems({ text })[0];
  const items = buildFixItems({ text, ai: ai(text, [{ id: 'a1', wrong: '몇일', right: '며칠', start: 0, end: 2, explain: 'x' }]), verify: {}, stage: 'done' });
  assert.equal(items.length, 1); assert.equal(items[0].source, 'quick'); assert.equal(q.id, items[0].id);
});
test('AI 단독 후보는 자료 대조 전에는 AI 확인 중이고 전체 수정에서 빠진다', () => {
  const text = '이 문장은 어색한 표현이다';
  const e = { id: 'a1', wrong: '어색한', right: '자연스러운', start: 6, end: 9, explain: '더 자연스러워요' };
  const items = buildFixItems({ text, ai: ai(text, [e]), stage: 'local' });
  assert.equal(items[0].status, 'checking'); assert.equal(applyFixAll(text, items).count, 0);
});
test('자료 대조가 일치이면 AI 후보도 전체 수정에 포함된다', () => {
  const text = '이 문장은 어색한 표현이다';
  const e = { id: 'a1', wrong: '어색한', right: '자연스러운', start: 6, end: 9, explain: '더 자연스러워요' };
  const items = buildFixItems({ text, ai: ai(text, [e]), verify: { a1: okVerify(e) }, stage: 'done' });
  assert.equal(items[0].status, 'apply');
  assert.equal(applyFixAll(text, items).text, '이 문장은 자연스러운 표현이다');
});
test('부분·AI교정틀림·확인 불가·위치 불명은 확인 필요로 목록에만 두고 전체 수정에서 뺀다', () => {
  const text = 'aaa bbb ccc ddd';
  const mk = (id, w, s) => ({ id, wrong: w, right: w.toUpperCase(), start: s, end: s + 3, explain: id });
  const errs = [mk('p', 'aaa', 0), mk('w', 'bbb', 4), mk('n', 'ccc', 8), { id: 'u', wrong: 'ddd', right: 'DDD', start: null, end: null, locationUnresolved: true }];
  const verify = { p: { ...okVerify(errs[0]), verdict: '부분' }, w: { ...okVerify(errs[1]), verdict: 'AI교정틀림' } };
  const items = buildFixItems({ text, ai: ai(text, errs), verify, stage: 'done' });
  assert.deepEqual(items.map(i => i.status), ['review', 'review', 'review', 'review']);
  assert.ok(items.every(i => i.note));
  assert.equal(applyFixAll(text, items).count, 0);
});
test('원문도 맞는 표기(둘다가능)이거나 제안이 원문과 같으면 목록에서 뺀다', () => {
  const text = 'aaa bbb';
  const e = { id: 'x', wrong: 'aaa', right: 'AAA', start: 0, end: 3, explain: 'x' };
  const items = buildFixItems({ text, ai: ai(text, [e]), verify: { x: { ...okVerify(e), verdict: '둘다가능' } }, stage: 'done' });
  assert.equal(items.length, 0);
});
test('다른 글에 대한 AI 결과는 무시한다', () => {
  const items = buildFixItems({ text: '몇일', ai: { originalText: '다른 글', errors: [{ id: 'z', wrong: '다른', right: 'X', start: 0, end: 2 }] }, stage: 'done' });
  assert.equal(items.length, 1); assert.equal(items[0].source, 'quick');
});
test('겹치는 항목은 앞선 것만 적용하고 원문 문자열은 바뀌지 않는다', () => {
  const text = 'abcdef';
  const items = [{ id: '1', start: 0, end: 4, wrong: 'abcd', right: 'X', status: 'apply' }, { id: '2', start: 2, end: 6, wrong: 'cdef', right: 'Y', status: 'apply' }, { id: '3', start: 4, end: 6, wrong: 'ef', right: 'Z', status: 'apply' }];
  const out = applyFixAll(text, items);
  assert.equal(out.text, 'XZ'); assert.deepEqual(out.ids, ['1', '3']);
  assert.equal(applyFixAll(text, [{ id: 'b', start: 0, end: 2, wrong: 'zz', right: 'q', status: 'apply' }]).count, 0, '원문과 다른 위치는 적용하지 않는다');
});
test('붉은 표시 조각은 원문을 빠짐없이 이어 붙인 것과 같고 항목 상태를 가진다', () => {
  const text = '몇일 뒤 "몇일" 화이팅';
  const items = buildFixItems({ text });
  const segs = highlightSegments(text, items);
  assert.equal(segs.map(s => s.text).join(''), text);
  assert.deepEqual(segs.filter(s => s.id).map(s => [s.text, s.status]), [['몇일', 'apply'], ['몇일', 'protected'], ['화이팅', 'apply']]);
  assert.deepEqual(highlightSegments('abc', []), [{ text: 'abc' }]);
});
test('이모지 뒤에서도 위치가 맞는다', () => {
  const text = '😀😀 몇일 😀 화이팅';
  const out = applyFixAll(text, buildFixItems({ text }));
  assert.equal(out.text, '😀😀 며칠 😀 파이팅');
});
test('AI 결과 도착으로 대상이 늘면 교정본을 다시 계산하고 직접 고친 교정본은 덮어쓰지 않는다', () => {
  const text = '몇일 뒤 어색한 표현';
  const e = { id: 'a1', wrong: '어색한', right: '자연스러운', start: 5, end: 8, explain: 'x' };
  const before = buildFixItems({ text, ai: null, stage: '' });
  const first = applyFixAll(text, before);
  assert.equal(first.text, '며칠 뒤 어색한 표현');
  const after = buildFixItems({ text, ai: ai(text, [e]), verify: { a1: okVerify(e) }, stage: 'done' });
  const replace = planFixRefresh({ text, items: after, appliedIds: first.ids, edited: false });
  assert.equal(replace.action, 'replace'); assert.equal(replace.fixed, '며칠 뒤 자연스러운 표현'); assert.equal(replace.added, 1); assert.match(replace.notice, /1곳/);
  const notify = planFixRefresh({ text, items: after, appliedIds: first.ids, edited: true });
  assert.equal(notify.action, 'notify'); assert.equal(notify.fixed, undefined); assert.equal(notify.added, 1);
  assert.equal(planFixRefresh({ text, items: before, appliedIds: first.ids, edited: false }).action, 'none');
});
test('sameQuickAndAI: 같은 위치·같은 교정과 조사 보존만 같은 것으로 본다', () => {
  const q = { start: 0, end: 2, wrong: '몇일', right: '며칠' };
  assert.equal(sameQuickAndAI(q, { start: 0, end: 2, wrong: '몇일', right: '며칠' }), true);
  assert.equal(sameQuickAndAI(q, { start: 0, end: 3, wrong: '몇일이', right: '며칠이' }), true);
  assert.equal(sameQuickAndAI(q, { start: 0, end: 3, wrong: '몇일이', right: '며칠은' }), false);
  assert.equal(sameQuickAndAI(q, { start: 1, end: 3, wrong: '일이', right: '칠이' }), false);
  assert.equal(sameQuickAndAI(q, { start: 0, end: 2, wrong: '몇일', right: '며칠', overlap: true }), false);
  assert.equal(sameQuickAndAI(null, null), false);
});
test('verifyCandidates: 빠른 규칙과 겹치거나 보호 구간·위치 불명인 후보는 자료 대조에 보내지 않는다', () => {
  const text = '몇일 뒤 어색한 표현 "어색한 말"';
  const cands = [{ id: 'a', wrong: '몇일', right: '며칠', start: 0, end: 2 }, { id: 'b', wrong: '어색한', right: 'X', start: 5, end: 8 }, { id: 'c', wrong: '어색한', right: 'X', start: 13, end: 16 }, { id: 'd', wrong: '표현', right: 'Y', start: null, end: null }];
  assert.deepEqual(verifyCandidates(text, cands).map(c => c.id), ['b']);
  assert.deepEqual(verifyCandidates(text, null), []);
});
test('verifiedAgree: 일치 + 공식 표현 동일 + 근거가 후보를 언급한 경우만 참', () => {
  const e = { right: 'R' }; const v = { source: 'nikl', found: true, verdict: '일치', officialRight: 'R', evidence: { candidateMentioned: true } };
  assert.equal(verifiedAgree(e, v), true);
  assert.equal(verifiedAgree(e, { ...v, officialRight: 'S' }), false);
  assert.equal(verifiedAgree(e, { ...v, evidence: { candidateMentioned: false } }), false);
  assert.equal(verifiedAgree(e, { ...v, verdict: '부분' }), false);
  assert.equal(verifiedAgree(e, { ...v, source: 'none' }), false);
  assert.equal(verifiedAgree(e, null), false);
});
test('빈 입력은 안전하게 처리한다', () => {
  assert.deepEqual(buildFixItems({ text: '' }), []); assert.deepEqual(buildFixItems({}), []);
  assert.equal(applyFixAll('', []).text, ''); assert.equal(applyFixAll(undefined, null).count, 0);
  assert.deepEqual(countByStatus(null), { apply: 0, protected: 0, review: 0, checking: 0 });
});

test('빠른 규칙이 보여 준 낱말 안쪽만 가리키는 AI 제안은 목록에서 뺀다 (컨셉이 vs 컨셉>컨셉트)', () => {
  const text = '컨셉이 좋다';
  const e = { id: 'a1', wrong: '컨셉', right: '컨셉트', start: 0, end: 2, explain: 'x' };
  const items = buildFixItems({ text, ai: ai(text, [e]), stage: 'done' });
  assert.deepEqual(items.map(i => [i.wrong, i.right, i.source]), [['컨셉이', '콘셉트가', 'quick']]);
  assert.equal(applyFixAll(text, items).text, '콘셉트가 좋다');
});
