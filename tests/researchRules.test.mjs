import test from 'node:test';
import assert from 'node:assert/strict';
import { RESEARCH_RULES, ACCEPTED_FORMS } from '../app/data/researchRules.mjs';
import { NORMAL_SENTENCES } from './fixtures/normalSentences.mjs';
import { QUICK_RULES, QUICK_RULE_GROUPS, findQuickErrors, applyQuickErrors } from '../app/lib/quickCheck.mjs';

const fix = (text) => applyQuickErrors(text, findQuickErrors(text));

test('인터넷 자료 조사에서 편입한 규칙이 천 개 이상이고 개수를 공개한다', () => {
  assert.ok(RESEARCH_RULES.length >= 1000, String(RESEARCH_RULES.length));
  assert.equal(QUICK_RULE_GROUPS.research, RESEARCH_RULES.length);
  assert.ok(QUICK_RULE_GROUPS.total >= 1700, String(QUICK_RULE_GROUPS.total));
  assert.ok(ACCEPTED_FORMS.length >= 300);
});
test('편입 규칙은 모두 예문(틀린 문장)을 바른 문장으로 고친다', () => {
  const miss = [];
  for (const [w, r, , , exW, exR] of RESEARCH_RULES) {
    const rule = QUICK_RULES.find(x => x.wrong === w);
    if (!rule) { miss.push('규칙 없음 ' + w); continue; }
    const got = fix(exW);
    if (got !== exR) miss.push(`${w}: '${exW}' -> '${got}' (기대 '${exR}')`);
  }
  assert.deepEqual(miss, []);
});
test('편입 규칙의 바른 문장은 오탐하지 않는다', () => {
  const bad = [];
  for (const [w, , , , , exR] of RESEARCH_RULES) { const e = findQuickErrors(exR); if (e.length) bad.push(`${w}: ${exR} -> ${e.map(x => x.wrong).join(',')}`); }
  assert.deepEqual(bad, []);
});
test('고친 글을 계속 고쳐도 되돌아가지 않는다(규칙끼리 순환 없음)', () => {
  const loop = [];
  for (const [w, , , , exW] of RESEARCH_RULES) { const two = fix(fix(exW)); if (fix(two) !== two) loop.push(`${w}: ${two} -> ${fix(two)}`); }
  assert.deepEqual(loop, []);
});
test('어떤 규칙의 바른 표기가 다른 규칙의 틀린 표기가 되지 않는다(모순 없음)', () => {
  const wrongs = new Map(QUICK_RULES.map(r => [r.wrong, r]));
  const conflicts = [];
  for (const r of QUICK_RULES) { const o = wrongs.get(r.right); if (o && o !== r) conflicts.push(`${r.wrong}>${r.right} / ${o.wrong}>${o.right}`); }
  assert.deepEqual(conflicts, []);
});
test('규칙마다 틀린 표기가 겹치지 않고 설명이 있다', () => {
  const seen = new Set(); const dup = [];
  for (const r of QUICK_RULES) { if (seen.has(r.wrong)) dup.push(r.wrong); seen.add(r.wrong); assert.ok(r.reason && r.right && r.wrong !== r.right, r.wrong); }
  assert.deepEqual(dup, []);
});
test('복수 표준어·허용 표기는 어떤 문맥에서도 오류로 나오지 않는다', () => {
  const bad = [];
  for (const f of ACCEPTED_FORMS) for (const s of [f, `이 ${f} 좋다`, `${f}도 맞다.`, `그는 ${f}을(를) 말했다.`]) { const e = findQuickErrors(s); if (e.length) bad.push(`${s} -> ${e.map(x => x.wrong + '>' + x.right).join(',')}`); }
  assert.deepEqual(bad, []);
});
test('정상 문장(복수 표준어 포함)은 하나도 오탐하지 않는다', () => {
  const bad = [];
  for (const s of NORMAL_SENTENCES) { const e = findQuickErrors(s); if (e.length) bad.push(s + ' => ' + e.map(x => x.wrong + '>' + x.right).join(',')); }
  assert.deepEqual(bad, []);
});
test('허용 표기가 포함된 낱말 안의 후보는 걸러낸다', () => {
  // 규칙 틀린표기가 허용 낱말의 부분일 때: 허용 낱말 전체가 있으면 오류로 보지 않는다.
  assert.deepEqual(findQuickErrors('자장면 짜장면 먹거리 먹을거리 이쁘다 예쁘다'), []);
});
test('동사 어간 규칙은 활용 어미가 붙은 형태만 고치고 다른 낱말은 건드리지 않는다', () => {
  assert.equal(fix('가방을 매다'), '가방을 메다');
  assert.equal(fix('가방을 매고 갔다'), '가방을 메고 갔다');
  assert.equal(fix('가방을 매일 들고 다닌다'), '가방을 매일 들고 다닌다');
  assert.equal(fix('넥타이를 메고 갔다'), '넥타이를 매고 갔다');
  assert.equal(fix('인원을 늘이는 방법'), '인원을 늘리는 방법');
  assert.equal(fix('칼을 갈려고 숫돌을 샀다'), '칼을 갈려고 숫돌을 샀다');
});
test('규칙이 많아도 2000자 글을 빠르게 검사한다', () => {
  const text = NORMAL_SENTENCES.join(' ').repeat(10).slice(0, 2000);
  findQuickErrors(text);
  const t0 = performance.now(); for (let i = 0; i < 30; i++) findQuickErrors(text);
  const ms = (performance.now() - t0) / 30;
  assert.ok(ms < 50, `평균 ${ms.toFixed(1)}ms`);
});
