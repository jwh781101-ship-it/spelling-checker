// '전체 수정' 흐름의 순수 로직: 빠른 규칙 결과와 AI 후보를 한 목록으로 합치고, 전체 수정과 붉은 표시용 조각을 만든다.
// 화면(page.js)은 이 결과만 그린다. 모든 위치는 검사한 원문(UTF-16)의 반열린 구간이다.
import { findQuickErrors, protectedRanges, overlapsProtectedRange } from './quickCheck.mjs';

export const BUSY_STAGES = ['local', 'nikl', 'web'];

// 빠른 규칙 후보와 같은 위치·같은 교정이면(조사까지 같은 접미사를 보존한 경우 포함) 같은 항목으로 본다.
export function sameQuickAndAI(local, ai) {
  if (!ai || !local || ai.overlap || !Number.isInteger(ai.start) || !Number.isInteger(ai.end) || ai.start < 0 || !Number.isInteger(local.start) || !Number.isInteger(local.end) || local.end !== local.start + local.wrong?.length || ai.start !== local.start || ai.end !== ai.start + ai.wrong?.length) return false;
  if (ai.end === local.end && ai.wrong === local.wrong && ai.right === local.right) return true;
  // AI가 조사까지 포함했어도 동일한 접미사를 그대로 보존한 경우만 같은 교정으로 묶습니다.
  if (typeof ai.wrong !== 'string' || typeof ai.right !== 'string' || !ai.wrong.startsWith(local.wrong) || !ai.right.startsWith(local.right)) return false;
  return ai.end > local.end && ai.wrong.slice(local.wrong.length) === ai.right.slice(local.right.length);
}

const validSpan = (text, e) => Number.isInteger(e?.start) && Number.isInteger(e?.end) && e.start >= 0 && e.end > e.start && e.end <= text.length && text.slice(e.start, e.end) === e.wrong;
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// 공식 자료 대조(/api/verify)에 보낼 AI 후보. 위치가 확정되고 보호 구간 밖이며 빠른 규칙과 겹치지 않는 것만 보내 AI 호출을 늘리지 않는다.
export function verifyCandidates(original, aiErrors, quick = findQuickErrors(original)) {
  const ranges = protectedRanges(original);
  return (Array.isArray(aiErrors) ? aiErrors : []).filter(e =>
    validSpan(original, e) && !e.overlap && !e.locationUnresolved &&
    !overlapsProtectedRange(ranges, e.start, e.end) &&
    !quick.some(q => overlaps(q, e)));
}

// 자료 대조 결과가 '일치'이고 공식 표현이 AI 제안과 같으며 근거가 후보를 언급한 경우만 전체 수정 대상으로 인정한다.
export function verifiedAgree(err, v) {
  return !!v && v.source === 'nikl' && v.found === true && v.verdict === '일치' && v.officialRight === err.right && v.evidence?.candidateMentioned === true;
}

const NOTE = {
  protected: '인용문·주소·코드 안이라 전체 수정에서 뺐어요',
  checking: 'AI가 자료로 확인하는 중이에요',
  conflict: '다른 제안과 겹쳐 전체 수정에서 뺐어요',
  place: '위치를 정하지 못해 전체 수정에서 뺐어요',
  differ: '자료 대조 결과가 달라 전체 수정에서 뺐어요',
  unverified: '자료로 확인하지 못해 전체 수정에서 뺐어요',
};

// 목록 항목 만들기. status: apply(전체 수정에 포함) | protected(보호 구간이라 제외) | review(확인 필요, 제외) | checking(AI 확인 중, 제외)
export function buildFixItems({ text, ai = null, verify = {}, stage = '', sourceFor = null }) {
  if (typeof text !== 'string' || !text) return [];
  const quick = findQuickErrors(text, { includeProtected: true });
  const items = quick.map(q => {
    const item = { id: 'q-' + q.start + '-' + q.end, start: q.start, end: q.end, wrong: q.wrong, right: q.right, reason: q.reason, source: 'quick', status: q.protected ? 'protected' : 'apply', note: q.protected ? NOTE.protected : '' };
    // 공백처럼 눈에 안 보이는 항목은 화면에 보여 줄 문구와 붉은 표시 종류를 함께 둔다.
    if (q.kind) item.kind = q.kind;
    if (q.showWrong) { item.showWrong = q.showWrong; item.showRight = q.showRight; }
    const link = sourceFor?.(q);
    if (link) item.link = link;
    return item;
  });
  const ranges = protectedRanges(text);
  const waiting = BUSY_STAGES.includes(stage) || stage === '';
  for (const err of ai && ai.originalText === text && Array.isArray(ai.errors) ? ai.errors : []) {
    if (quick.some(q => sameQuickAndAI(q, err))) continue; // 빠른 규칙이 이미 보여 준 같은 교정
    const base = { id: err.id, wrong: err.wrong, right: err.right, reason: String(err.explain || err.reason || 'AI가 찾은 표현이에요.'), source: 'ai', start: err.start, end: err.end };
    if (!validSpan(text, err) || err.overlap || err.locationUnresolved) { items.push({ ...base, status: 'review', note: err.overlap ? NOTE.conflict : NOTE.place }); continue; }
    if (overlapsProtectedRange(ranges, err.start, err.end)) { items.push({ ...base, status: 'protected', note: NOTE.protected }); continue; }
    // 빠른 규칙이 이미 보여 준 낱말 안쪽만 가리키는 AI 제안은 목록에서 뺀다(빠른 규칙의 교정이 우선).
    if (validSpan(text, err) && quick.some(q => !q.protected && q.start <= err.start && err.end <= q.end)) continue;
    // 빠른 규칙이 정한 띄어쓰기 교정(공백 한 칸, 조사 붙이기)과 겹치는 AI의 띄어쓰기만 바꾸는 제안은 중복이라 목록에서 뺀다.
    if (validSpan(text, err) && String(err.wrong).replace(/\s+/g, '') === String(err.right).replace(/\s+/g, '') && quick.some(q => !q.protected && overlaps(q, err))) continue;
    if (quick.some(q => !q.protected && overlaps(q, err))) { items.push({ ...base, status: 'review', note: NOTE.conflict }); continue; }
    const v = verify[err.id];
    if (!v) { items.push(waiting ? { ...base, status: 'checking', note: NOTE.checking } : { ...base, status: 'review', note: NOTE.unverified }); continue; }
    if (v.verdict === '둘다가능') continue; // 원문도 맞는 표기라면 목록에서 뺀다
    if (verifiedAgree(err, v)) { items.push({ ...base, reason: String(v.explain || base.reason), status: 'apply', note: '' }); continue; }
    items.push({ ...base, status: 'review', note: ['부분', 'AI교정틀림'].includes(v.verdict) ? NOTE.differ : NOTE.unverified });
  }
  items.sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9) || (b.end ?? 0) - (a.end ?? 0));
  return items;
}

// 겹치지 않는 '전체 수정' 대상만 골라 적용한다. 원문은 바꾸지 않고 새 문자열을 돌려준다.
export function applyFixAll(text, items) {
  text = String(text ?? '');
  const targets = (Array.isArray(items) ? items : []).filter(i => i.status === 'apply' && validSpan(text, i) && typeof i.right === 'string' && i.right !== i.wrong).sort((a, b) => a.start - b.start || b.end - a.end);
  let out = '', pos = 0; const ids = [];
  for (const i of targets) {
    if (i.start < pos) continue;
    out += text.slice(pos, i.start) + i.right; pos = i.end; ids.push(i.id);
  }
  return { text: out + text.slice(pos), ids, count: ids.length };
}

// 입력한 글 안에서 붉게 표시할 조각. 겹치는 항목은 앞선 것만 표시한다.
export function highlightSegments(text, items) {
  text = String(text ?? '');
  const marks = (Array.isArray(items) ? items : []).filter(i => validSpan(text, i)).sort((a, b) => a.start - b.start || b.end - a.end);
  const segs = []; let pos = 0;
  for (const i of marks) {
    if (i.start < pos) continue;
    if (i.start > pos) segs.push({ text: text.slice(pos, i.start) });
    segs.push({ text: text.slice(i.start, i.end), id: i.id, status: i.status, kind: i.kind });
    pos = i.end;
  }
  if (pos < text.length) segs.push({ text: text.slice(pos) });
  return segs;
}

export function countByStatus(items) {
  const c = { apply: 0, protected: 0, review: 0, checking: 0 };
  for (const i of items || []) if (c[i.status] !== undefined) c[i.status]++;
  return c;
}

// AI 결과가 늦게 도착했을 때 교정본을 어떻게 할지 정한다.
// 직접 고친 교정본은 덮어쓰지 않고 새로 반영될 수 있는 개수만 알린다.
export function planFixRefresh({ text, items, appliedIds = [], edited = false }) {
  const next = applyFixAll(text, items);
  const known = new Set(appliedIds);
  const added = next.ids.filter(id => !known.has(id));
  if (!added.length) return { action: 'none', ids: next.ids };
  if (!edited) return { action: 'replace', fixed: next.text, ids: next.ids, added: added.length, notice: 'AI가 찾은 ' + added.length + '곳을 더 고쳤어요.' };
  return { action: 'notify', ids: next.ids, added: added.length, notice: 'AI가 ' + added.length + '곳을 더 찾았어요. 직접 고친 교정본은 그대로 뒀어요. 새로 찾은 곳까지 넣으려면 \'전체 수정\'을 다시 누르세요. (직접 고친 내용은 사라져요)' };
}
