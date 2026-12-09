import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const page = readFileSync(new URL('../app/page.js', import.meta.url), 'utf8');
const section = (start, end) => { const a = page.indexOf(start), b = page.indexOf(end, a); assert.ok(a >= 0 && b > a, start); return page.slice(a,b); };

// 검사 시작 함수를 화면 없이 실행하는 도구. 상태 setter는 모두 기록만 한다.
function harness(initial) {
  const check = section('  async function checkSpellingDirect(', '  // AI 후보를 국립국어원');
  const input = section('  function updateInput(', '  // 검사한 글 화면에서');
  const make = new Function('initial', `
    let text=initial; const state={}; const verifyRunRef={current:0}, requestControllerRef={current:null}, resultRef={current:{scrollIntoView:()=>state.scrolled=true}}, recognitionRef={current:null};
    let loading=false, dictResult=null, aiBusy=false;
    let resolveAI, rejectAI; const pending=new Promise((r,j)=>{resolveAI=r;rejectAI=j});
    const callAI=(...args)=>{(state.calls ||= []).push(args); return pending};
    const splitTextWithContext=t=>[{text:t,start:0}];
    const anchorEdits=(t,e)=>e, anchorChunkEdits=(t,e)=>e;
    const runVerify=(t,p,id,o)=>{state.verification={t,p,id,o}};
    const setTimeout=fn=>{(state.timers ||= []).push(fn)};
    const resetReview=()=>{state.reset=(state.reset||0)+1};
    const setErrorMsg=v=>state.error=v, setCheckedText=v=>state.checked=v, setLoading=v=>{loading=v;state.loading=v},
      setDictResult=v=>{dictResult=v;state.dict=v}, setProgress=v=>state.progress=v, setText=v=>{text=v;state.text=v},
      setResult=v=>state.result=v, setIsRecording=()=>{};
    const friendlyError=()=> '실패했어요.';
    const inputRef={current:null};
    __CHECK__
    __INPUT__
    return {state, checkSpellingDirect, updateInput, resolveAI, rejectAI, verifyRunRef};
  `.replace('__CHECK__', () => check).replace('__INPUT__', () => input));
  return make(initial);
}

test('검사 버튼을 누르면 AI 응답을 기다리지 않고 바로 검사한 글을 표시하고 fast AI 검사를 한 번 시작한다', async () => {
  const h = harness('내일 뵈요'); const done = h.checkSpellingDirect();
  assert.equal(h.state.checked, '내일 뵈요'); assert.equal(h.state.loading, true);
  assert.equal(h.state.calls.length, 1); assert.equal(h.state.calls[0][0], 'check'); assert.equal(h.state.calls[0][4].profile, 'fast');
  h.resolveAI({errors: []}); await done;
  assert.equal(h.state.result.originalText, '내일 뵈요'); assert.equal(h.state.verification.o.signal.aborted, false);
  assert.equal(h.state.loading, false);
});
test('빈 글은 검사하지 않고 안내만 한다', async () => {
  const h = harness('  '); await h.checkSpellingDirect();
  assert.equal(h.state.calls, undefined); assert.equal(h.state.checked, undefined); assert.match(h.state.error.text, /글을 먼저 입력/);
});
test('AI 검사가 실패해도 먼저 찾은 결과는 남기고 다시 해 보기를 제공한다', async () => {
  const h = harness('검사할 글'), done = h.checkSpellingDirect(); const signal = h.state.calls[0][4].signal;
  h.rejectAI(new Error('network')); await done;
  assert.equal(signal.aborted, true); assert.equal(h.state.error.retry, 'check'); assert.match(h.state.error.text, /먼저 찾은 결과는 그대로 쓸 수 있어요/);
  assert.equal(h.state.checked, '검사할 글'); assert.equal(h.state.result, undefined);
});
test('글을 바꾸면 요청을 abort하고 늦게 온 AI 응답은 버린다', async () => {
  const h = harness('몇일'); const done = h.checkSpellingDirect(); const signal = h.state.calls[0][4].signal;
  h.updateInput('다른 글');
  assert.equal(signal.aborted, true); assert.equal(h.state.text, '다른 글'); assert.ok(h.state.reset >= 2);
  h.resolveAI({errors: [{wrong: '몇일', right: '며칠'}]}); await done;
  assert.equal(h.state.result, undefined); assert.equal(h.state.verification, undefined);
});
test('여러 청크 중 하나가 실패하면 다른 요청도 즉시 abort하고 미완료를 알린다', async () => {
  const source = section('  async function checkSpellingDirect(', '  // AI 후보를 국립국어원');
  const make = new Function(`
    const state={}; const text='긴 글';
    const requestControllerRef={current:null}, verifyRunRef={current:0}, resultRef={current:null}, recognitionRef={current:null};
    const splitTextWithContext=()=>[{text:'첫 글'},{text:'둘째 글'}];
    let rejectFirst; const first=new Promise((_,reject)=>{rejectFirst=reject});
    const callAI=(mode,t,a,b,opt)=>{(state.signals ||= []).push(opt.signal);return t==='첫 글'?first:new Promise(()=>{});};
    const friendlyError=()=> '실패', setTimeout=()=>{}, resetReview=()=>{};
    const setErrorMsg=v=>state.error=v, setCheckedText=()=>{}, setLoading=()=>{}, setDictResult=()=>{}, setProgress=()=>{}, setResult=()=>{}, setIsRecording=()=>{};
    __SOURCE__
    return {state,checkSpellingDirect,rejectFirst};
  `.replace('__SOURCE__', () => source));
  const h = make(), done = h.checkSpellingDirect(); assert.equal(h.state.signals.length, 2);
  h.rejectFirst(new Error('one failed')); await done;
  assert.ok(h.state.signals.every(signal => signal.aborted)); assert.match(h.state.error.text, /끝나지 않았어요/);
});

function verifyHarness(candidates, verifyImpl) {
  const source = section('  async function runVerify(', '  async function searchDictDirect(');
  const make = new Function('candidates', 'verifyImpl', `
    const state={calls:[]}; const verifyRunRef={current:1};
    const verifyCandidates=()=>candidates, contextOf=()=>'문맥';
    const verifyInBatches=(stage,items,options)=>{state.calls.push({stage,items,options});return verifyImpl(items)};
    const missingVerification=(it)=>({id:it.id,source:'none',verificationFailed:true});
    const setVerifyStage=v=>state.stage=v, setVerify=v=>state.verify=v;
    ${source}
    return {state,verifyRunRef,runVerify};
  `);
  return make(candidates, verifyImpl);
}
test('보낼 AI 후보가 없으면 자료 대조 호출 없이 끝낸다', async () => {
  const h = verifyHarness([], async () => []); await h.runVerify('글', {errors: []}, 1, {signal: new AbortController().signal});
  assert.equal(h.state.calls.length, 0); assert.equal(h.state.stage, 'done');
});
test('AI 후보는 local 단계로 한 번만 대조하고 결과를 합쳐 갱신한다', async () => {
  const cand = [{id: 'a', wrong: '몇일', right: '며칠', start: 0, end: 2}];
  const h = verifyHarness(cand, async items => items.map(i => ({id: i.id, source: 'nikl', found: true, verdict: '일치'})));
  await h.runVerify('몇일', {errors: cand}, 1, {signal: new AbortController().signal});
  assert.equal(h.state.calls.length, 1); assert.equal(h.state.calls[0].stage, 'local'); assert.equal(h.state.verify.a.verdict, '일치'); assert.equal(h.state.stage, 'done');
});
test('자료 대조 중 취소되거나 글이 바뀌면 늦은 응답을 반영하지 않는다', async () => {
  let resolve; const pending = new Promise(r => { resolve = r; });
  const cand = [{id: 'a', wrong: '몇일', right: '며칠', start: 0, end: 2}];
  const h = verifyHarness(cand, () => pending);
  const done = h.runVerify('몇일', {errors: cand}, 1, {signal: new AbortController().signal});
  assert.equal(h.state.stage, 'local'); h.verifyRunRef.current++; resolve([{id: 'a', source: 'nikl'}]); await done;
  assert.equal(h.state.verify, undefined); assert.equal(h.state.stage, 'local');
});
test('자료 대조가 실패하면 모든 후보를 확인 불가로 표시한다', async () => {
  const cand = [{id: 'a', wrong: '몇일', right: '며칠', start: 0, end: 2}];
  const h = verifyHarness(cand, async () => { throw new Error('network'); });
  await h.runVerify('몇일', {errors: cand}, 1, {signal: new AbortController().signal});
  assert.equal(h.state.verify.a.verificationFailed, true); assert.equal(h.state.stage, 'done');
});

test('독립 표현 검색은 원문과 유료 검사 함수에 접근하지 않는다', () => {
  const body = section('  async function searchExpressions(', '  function updateInput(');
  assert.doesNotMatch(body, /setText|updateInput|callAI|checkSpellingDirect|searchDictDirect/);
  assert.match(body, /\/api\/expressions/);
  assert.match(page, /hidden=\{showTemplates \|\| showExpressionSearch\}/);
  assert.doesNotMatch(page, /aria-label="검사 속도 선택"/);
});

test('사전 유효성 검사 실패 시 모드와 기존 결과, 진행 중 요청을 변경하지 않는다', async () => {
  const source = section('  async function searchDictDirect(', '  async function searchExpressions(');
  const make = new Function('text', `
    const state={}; const requestControllerRef={current:{abort:()=>state.aborted=true}}, verifyRunRef={current:3};
    const setErrorMsg=v=>state.error=v, setMode=()=>state.changed=true, resetReview=()=>state.changed=true, setLoading=()=>state.changed=true, setDictResult=()=>state.changed=true;
    __SOURCE__
    return {state,searchDictDirect,verifyRunRef};
  `.replace('__SOURCE__', () => source));
  const h = make('가'.repeat(31)); await h.searchDictDirect();
  assert.equal(h.state.aborted, undefined); assert.equal(h.state.changed, undefined); assert.equal(h.verifyRunRef.current, 3); assert.match(h.state.error.text, /단어 하나/);
  assert.match(page, /onClick=\{\(\) => searchDictDirect\(\)\}/);
});

test('검사 중에는 새 검사와 사전 호출을 막고 다른 메뉴에서도 진행 표시와 취소를 제공한다', () => {
  assert.equal(page.split('disabled={aiBusy}').length - 1, 2);
  assert.match(page, /\(showTemplates \|\| showExpressionSearch\) && aiBusy/);
  assert.match(page, /onClick=\{cancelInspection\}>검사 취소/);
  assert.match(page, /먼저 찾은 결과는 그대로 쓸 수 있어요\. 이미 발생한 AI 이용 비용은 취소되지 않을 수 있습니다/);
});

test('표현 메뉴는 처음에 전체 목록을 보이고 검색 후 전체로 되돌릴 수 있다', () => {
  const sectionBody = section('        {showExpressionSearch && <section id="expression-search"', '        <div hidden={showTemplates || showExpressionSearch}>');
  assert.match(sectionBody, /전체 \{confusables\.length\}개 표현/);
  assert.match(sectionBody, /\(expressionResults \?\? confusables\)\.map/);
  assert.match(sectionBody, /<details className="expression-item"/);
  assert.match(sectionBody, /전체 표현 다시 보기/);
  const search = section('  async function searchExpressions(', '  function updateInput(');
  assert.match(search, /if \(!q\) \{ setExpressionResults\(null\); setExpressionStatus\(''\); return; \}/);
  assert.doesNotMatch(search, /callAI|checkSpellingDirect|setText/);
});

test('다섯 규칙은 정확히 일치하는 국립국어원 자료만 연결하며 알 수 없는 후보는 제외한다', () => {
  const raw = readFileSync(new URL('../app/data/confusables.mjs', import.meta.url), 'utf8');
  const data = new Function(raw.replace('export const confusables', 'const confusables') + ';return confusables')();
  const source = section('function findQuickSource(', 'export default function Home()');
  const lookup = new Function('confusables', source + ';return findQuickSource')(data);
  for (const [wrong, right, id] of [['몇일','며칠','myeochil'],['오랫만','오랜만','oraenman'],['설겆이','설거지','seolgeoji'],['역활','역할','yeokhal'],['뵈요','봬요','bwaeyo']]) {
    const match = lookup({wrong, right}); assert.equal(match?.id, id); assert.match(match.sourceUrl, /^https:\/\/(?:www\.)?korean\.go\.kr\//);
  }
  assert.equal(lookup({wrong: '몇일', right: '오랜만'}), undefined);
  const unsafe = new Function('confusables', source + ';return findQuickSource')([{wrong: '몇일', correct: '며칠', sourceName: '국립국어원', sourceUrl: 'https://korean.go.kr.example.com/path'}]);
  assert.equal(unsafe({wrong: '몇일', right: '며칠'}), undefined);
  assert.match(page, /href=\{it\.link\.sourceUrl\} target="_blank" rel="noopener noreferrer"/);
});

test('결과 화면은 한 목록 + 큰 전체 수정 버튼 하나로 단순하고 개별 선택 UI는 없다', () => {
  assert.match(page, /className="btn-fixall" onClick=\{doFixAll\}[^>]*>전체 수정<\/button>/);
  assert.equal(page.split('>전체 수정<').length - 1, 1);
  for (const gone of ['이 위치만 바꾸기', '이 교정 적용', '원문 유지</button>', '하나씩 크게 확인', 'EasyReview', 'AI가 추가로 찾은', '먼저 찾은 표현', '자료 검색까지 다시 검사', 'accuracy-choice', 'review-view-switch', 'pendingQuick']) assert.ok(!page.includes(gone), gone);
});
test('교정본은 편집·복사·보내기·되돌리기를 항상 이어서 제공한다', () => {
  assert.match(page, /className="fixed-text" aria-label="교정된 글" value=\{fixed\} onChange=\{e => editFixed\(e\.target\.value\)\}/);
  assert.match(page, /✅ 복사됨/);
  assert.match(page, /카톡·문자로 보내기/);
  assert.match(page, /className="btn-undo" onClick=\{undoFix\}/);
  assert.match(page, /navigator\.share\(\{ text: fixed \?\? checkedText \}\)/);
  const css = readFileSync(new URL('../app/components/fix-flow.css', import.meta.url), 'utf8');
  assert.match(css, /\.hl-bad \{ color: #c4161c/);
  assert.match(css, /\.fix-actions button \{[^}]*white-space: nowrap/);
  assert.match(css, /\.btn-fixall \{[^}]*white-space: nowrap/);
});
test('틀린 곳은 입력한 글 안에서 붉은 글자로 표시한다', () => {
  assert.match(page, /className=\{seg\.status === 'apply' \? 'hl-bad' : 'hl-skip'\}/);
  assert.match(page, /aria-label="검사한 글 \(틀린 곳은 붉은 글자\)"/);
});
