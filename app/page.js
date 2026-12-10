'use client';
import { useState, useEffect, useRef, useMemo } from 'react';
import { tipsFor } from './data/tips';
import { confusables } from './data/confusables.mjs';
import { anchorEdits, anchorChunkEdits, contextOf, splitTextWithContext } from './lib/corrections.mjs';
import MessageTemplates from './components/MessageTemplates';
import { insertTemplate } from './lib/templateInsertion.mjs';
import { callAI, verifyInBatches, missingVerification } from './lib/checkFlow.mjs';
import { BUSY_STAGES, buildFixItems, applyFixAll, highlightSegments, countByStatus, planFixRefresh, verifyCandidates } from './lib/fixAll.mjs';
import './components/home-features.css';
import './components/polish.css';
import './components/fix-flow.css';
import './components/photo.css';
import { mergeTranscription } from './lib/ocr.mjs';
import { shrinkPhoto, isHeicLike, PHOTO_DECODE_MESSAGE } from './lib/photoClient.mjs';

function Icon({ name }) {
  const paths = { pencil: <><path d="M4 20l4-.8L19 8l-3-3L5 16z"/><path d="M14.5 6.5l3 3"/></>, camera: <><path d="M4 7h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3"/></>, image: <><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="M4 18l5-5 3 3 3-3 5 5"/></>, mic: <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 11a6 6 0 0012 0M12 17v4m-3 0h6"/></>, stop: <rect x="6" y="6" width="12" height="12" rx="1"/>, star: <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>, bulb: <><path d="M9 18h6M10 21h4M8 15c-1.2-1.1-2-2.7-2-4.5a6 6 0 0112 0c0 1.8-.8 3.4-2 4.5-.7.6-1 1.1-1 2H9c0-.9-.3-1.4-1-2z"/></>, refresh: <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5 9a7 7 0 0112-2l3 5M19 15a7 7 0 01-12 2l-3-5"/></> };
  return <svg className="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function friendlyError(e) {
  const m = String(e?.message || e || '');
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '인터넷 연결이 불안정해요. 와이파이나 데이터를 확인한 뒤 다시 눌러 주세요.';
  if (/overloaded|529|rate|429/i.test(m)) return '지금 사용하는 사람이 많아요. 잠시 뒤에 다시 눌러 주세요.';
  return '잠깐 문제가 생겼어요. 아래 버튼으로 다시 해 보세요.';
}

function findQuickSource(error) {
  return confusables.find(item => item.correct === error.right &&
    typeof item.wrong === 'string' && item.wrong.split('/').some(wrong => wrong.trim() === error.wrong) &&
    typeof item.sourceName === 'string' && item.sourceName.startsWith('국립국어원') &&
    typeof item.sourceUrl === 'string' && /^https:\/\/(?:www\.)?korean\.go\.kr\//i.test(item.sourceUrl));
}

export default function Home() {
  const [text, setText] = useState('');
  const [mode, setMode] = useState('check'); // 'check' | 'dict'
  const [loading, setLoading] = useState(false);
  const requestControllerRef = useRef(null);
  const [checkedText, setCheckedText] = useState(null); // 검사 버튼을 누른 글 (null이면 입력 중)
  const [result, setResult] = useState(null);           // AI가 찾은 후보
  const [verify, setVerify] = useState({});             // AI 후보별 자료 대조 결과 { id: {...} }
  const [verifyStage, setVerifyStage] = useState('');   // '' | 'local' | 'done' | 'cancelled'
  const [fixed, setFixed] = useState(null);             // 전체 수정으로 만든 교정본 (null이면 아직 안 고침)
  const [fixNotice, setFixNotice] = useState('');
  const fixedEditedRef = useRef(false);
  const appliedIdsRef = useRef([]);
  const [showExpressionSearch, setShowExpressionSearch] = useState(false);
  const [expressionQuery, setExpressionQuery] = useState('');
  const [expressionResults, setExpressionResults] = useState(null);
  const [expressionStatus, setExpressionStatus] = useState('');
  const expressionRunRef = useRef(0);
  const expressionControllerRef = useRef(null);
  const [dictResult, setDictResult] = useState(null);
  const [tips, setTips] = useState([]);
  const [saved, setSaved] = useState([]);
  const [copied, setCopied] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [fontScale, setFontScale] = useState(0);
  const [showTemplates, setShowTemplates] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState(null);
  const [templateNotice, setTemplateNotice] = useState('');
  const [tipPage, setTipPage] = useState(0);
  const [errorMsg, setErrorMsg] = useState(null); // { text, retry }
  const [progress, setProgress] = useState(''); // 긴 글 검사 진행 상황
  const [canShare, setCanShare] = useState(false);
  const fontLoadedRef = useRef(false);
  const verifyRunRef = useRef(0);
  const recognitionRef = useRef(null);
  const resultRef = useRef(null);
  const fixedRef = useRef(null);
  const inputRef = useRef(null);
  const templatePromptRef = useRef(null);
  const checkFeatureRef = useRef(null);
  const copySequenceRef = useRef(0);
  const [photoUrl, setPhotoUrl] = useState('');       // 사진 썸네일 (이 기기 안에서만 쓰는 임시 주소)
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoNotes, setPhotoNotes] = useState([]);   // 사진으로 읽은 글에 대한 안내 문장들
  const photoUrlRef = useRef('');
  const photoRunRef = useRef(0);
  const photoControllerRef = useRef(null);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const textRef = useRef('');
  textRef.current = text;

  useEffect(() => () => { verifyRunRef.current++; requestControllerRef.current?.abort(); expressionRunRef.current++; expressionControllerRef.current?.abort(); photoRunRef.current++; photoControllerRef.current?.abort(); if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current); }, []);

  useEffect(() => {
    if (pendingTemplate !== null) {
      templatePromptRef.current?.scrollIntoView({behavior:'smooth',block:'center'});
      templatePromptRef.current?.focus();
    }
  }, [pendingTemplate]);

  useEffect(() => {
    const s = localStorage.getItem('bareun_saved');
    try { if (s) setSaved(JSON.parse(s)); } catch { /* 저장 내용이 깨졌으면 무시 */ }
    const f = Number(localStorage.getItem('bareun_font'));
    if (f >= -2 && f <= 4) setFontScale(f);
    fontLoadedRef.current = true;
    setTips(tipsFor(0));
    setCanShare(typeof navigator !== 'undefined' && !!navigator.share);
  }, []);

  useEffect(() => {
    document.documentElement.style.fontSize = (18 + fontScale * 2) + 'px';
    if (fontLoadedRef.current) localStorage.setItem('bareun_font', String(fontScale));
  }, [fontScale]);

  function loadTips() {
    const next = tipPage + 1;
    setTipPage(next);
    setTips(tipsFor(next));
  }

  const aiBusy = loading || BUSY_STAGES.includes(verifyStage);

  function cancelInspection() {
    verifyRunRef.current++;
    requestControllerRef.current?.abort();
    setLoading(false); setProgress(''); setVerifyStage('cancelled');
    setErrorMsg({text:'AI 검사를 취소했어요. 먼저 찾은 결과는 그대로 쓸 수 있어요. 이미 발생한 AI 이용 비용은 취소되지 않을 수 있습니다.'});
  }

  function resetReview() {
    setCheckedText(null); setResult(null); setVerify({}); setVerifyStage('');
    setFixed(null); setFixNotice(''); setCopied(false);
    fixedEditedRef.current = false; appliedIdsRef.current = [];
  }

  // 빠른 규칙 결과는 바로 보여 주고, AI 후보와 자료 대조는 뒤이어 같은 목록에 합쳐 갱신합니다. (AI 호출 횟수는 이전과 같습니다.)
  async function checkSpellingDirect(inputText) {
    const t = inputText ?? text;
    setErrorMsg(null);
    if (!t.trim()) { setErrorMsg({text:'글을 먼저 입력해 주세요.'}); return; }
    recognitionRef.current?.abort?.(); setIsRecording(false);
    requestControllerRef.current?.abort();
    const controller = new AbortController(); requestControllerRef.current = controller;
    const runId = ++verifyRunRef.current;
    resetReview(); setCheckedText(t); setDictResult(null);
    setLoading(true);
    setTimeout(() => { if (verifyRunRef.current === runId) resultRef.current?.scrollIntoView({behavior:'smooth',block:'start'}); }, 100);
    try {
      const chunks = splitTextWithContext(t); let done = 0;
      setProgress(chunks.length > 1 ? '글을 나누어 살펴보고 있어요 (0/' + chunks.length + ')' : '');
      const parts = await Promise.all(chunks.map(async c => {
        if (!c.text.trim()) return {errors:[]};
        const r = await callAI('check',c.text,c.contextBefore,c.contextAfter,{profile:'fast',signal:controller.signal});
        if (verifyRunRef.current === runId) { done++; if(chunks.length > 1)setProgress('글을 나누어 살펴보고 있어요 ('+done+'/'+chunks.length+')'); }
        return r;
      }));
      if (verifyRunRef.current !== runId) return;
      const candidates = parts.flatMap((p,i) => anchorEdits(chunks[i].text,p.errors||[]).map(e => ({...e,start:e.start===null?null:e.start+chunks[i].start,end:e.end===null?null:e.end+chunks[i].start})));
      const errors = anchorChunkEdits(t,candidates);
      const parsed = {originalText:t,errors,truncated:parts.some(p=>p.truncated===true),hasErrors:errors.length>0};
      setResult(parsed);
      runVerify(t,parsed,runId,{signal:controller.signal});
    } catch(e) {
      controller.abort();
      if(verifyRunRef.current===runId && e?.name!=='AbortError') {
        setErrorMsg({text:friendlyError(e) + ' AI 검사는 끝나지 않았어요. 먼저 찾은 결과는 그대로 쓸 수 있어요.',retry:'check'});
      }
    } finally {if(verifyRunRef.current===runId){setLoading(false);setProgress('');}}
  }

  // AI 후보를 국립국어원 자료로 한 번 더 대조합니다. 빠른 규칙과 같은 항목은 보내지 않습니다.
  async function runVerify(original,parsed,runId,options) {
    const items = verifyCandidates(original,parsed?.errors||[]).map(e=>({id:e.id,wrong:e.wrong,right:e.right,rule:e.rule||'',context:contextOf(original,e)}));
    if(!items.length){setVerifyStage('done');return;}
    const map={}; setVerifyStage('local');
    try {
      const r1=await verifyInBatches('local',items,{signal:options.signal});
      if(verifyRunRef.current!==runId)return;
      r1.forEach(v=>{map[v.id]=v;});
      setVerify({...map}); setVerifyStage('done');
    } catch(e) {
      if(verifyRunRef.current===runId&&e?.name!=='AbortError'){
        items.forEach(it=>{if(!map[it.id])map[it.id]=missingVerification(it,true);});
        setVerify({...map}); setVerifyStage('done');
      }
    }
  }

  async function searchDictDirect(inputText) {
    const t=(inputText||text).trim();setErrorMsg(null);
    if(!t){setErrorMsg({text:'찾을 단어를 먼저 입력해 주세요.'});return;}
    if(t.length>30){setErrorMsg({text:'사전은 단어 하나만 찾을 수 있어요. 단어만 남기고 다시 눌러 주세요.'});return;}
    requestControllerRef.current?.abort();const controller=new AbortController();requestControllerRef.current=controller;
    const runId=++verifyRunRef.current;setMode('dict');resetReview();
    setLoading(true);setDictResult(null);
    try{const parsed=await callAI('dict',t,'','',{signal:controller.signal});if(verifyRunRef.current!==runId)return;parsed.searchWord=t;setDictResult(parsed);setTimeout(()=>resultRef.current?.scrollIntoView({behavior:'smooth',block:'start'}),100);}
    catch(e){if(verifyRunRef.current===runId&&e?.name!=='AbortError')setErrorMsg({text:friendlyError(e),retry:'dict'});}
    finally{if(verifyRunRef.current===runId)setLoading(false);}
  }

  async function searchExpressions(e) {
    e.preventDefault();
    const q = expressionQuery.trim();
    expressionControllerRef.current?.abort();
    const run = ++expressionRunRef.current;
    if (!q) { setExpressionResults(null); setExpressionStatus(''); return; }
    const controller = new AbortController(); expressionControllerRef.current = controller;
    setExpressionResults(null); setExpressionStatus('자료를 찾고 있어요.');
    try {
      const response = await fetch('/api/expressions?q=' + encodeURIComponent(q), {signal:controller.signal});
      if (!response.ok) throw new Error('search failed');
      const data = await response.json();
      if (!Array.isArray(data.items)) throw new Error('invalid response');
      if (run !== expressionRunRef.current) return;
      setExpressionResults(data.items); setExpressionStatus(data.items.length ? '' : '검색 결과가 없어요. 다른 표현으로 검색해 주세요.');
    } catch (err) { if (run === expressionRunRef.current && err?.name !== 'AbortError') setExpressionStatus('자료를 불러오지 못했어요. 다시 검색해 주세요.'); }
  }

  function updateInput(value) {
    requestControllerRef.current?.abort(); verifyRunRef.current++;
    const wasRunning = aiBusy;
    const hadDict = Boolean(dictResult);
    setLoading(false); setProgress(''); resetReview(); setDictResult(null);
    setErrorMsg(wasRunning ? {text:'글을 바꿔 진행 중인 AI 검사를 중단했습니다. 이미 발생한 AI 이용 비용은 취소되지 않을 수 있습니다.'} : hadDict ? {text:'글을 바꿔 이전 결과를 지웠습니다.'} : null);
    setText(value);
  }

  // 검사한 글 화면에서 다시 입력 화면으로 돌아갑니다. (글은 그대로 두고 검사 결과만 지웁니다.)
  function stopReview() {
    const wasRunning = aiBusy;
    requestControllerRef.current?.abort(); verifyRunRef.current++;
    setLoading(false); setProgress(''); resetReview();
    setErrorMsg(wasRunning ? {text:'AI 검사를 멈추고 글을 고칠 수 있게 했어요. 이미 발생한 AI 이용 비용은 취소되지 않을 수 있습니다.'} : null);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  async function checkSpelling() { await checkSpellingDirect(); }
  async function searchDict() { await searchDictDirect(); }

  // 사진 읽기를 멈추고 썸네일을 지웁니다. (입력창의 글은 그대로 둡니다.)
  function clearPhoto() {
    photoRunRef.current++; photoControllerRef.current?.abort();
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    photoUrlRef.current = ''; setPhotoUrl(''); setPhotoBusy(false);
  }

  function photoErrorText(e) {
    if (e?.code === 'decode') return PHOTO_DECODE_MESSAGE;
    if (e?.code === 'too-large') return '사진이 너무 커서 줄이지 못했어요. 다른 사진으로 다시 해 보세요.';
    if (e?.ocr) return e.message;
    return friendlyError(e);
  }

  // 사진 1장 → 기기에서 줄이기 → 글자 읽기(AI 1회) → 입력창에 반영 → 기존 맞춤법 검사 자동 실행
  async function readPhoto(file) {
    if (!file || aiBusy || photoBusy) return;
    setErrorMsg(null); setPhotoNotes([]);
    if ((file.type && !/^image\//i.test(file.type)) || (!file.type && !isHeicLike(file) && !/\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name || ''))) { setErrorMsg({text:'사진 파일만 고를 수 있어요.'}); return; }
    const run = ++photoRunRef.current;
    const controller = new AbortController(); photoControllerRef.current = controller;
    setPhotoBusy(true);
    try {
      const shot = await shrinkPhoto(file);
      if (photoRunRef.current !== run) return;
      if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
      photoUrlRef.current = URL.createObjectURL(shot.blob); setPhotoUrl(photoUrlRef.current);
      const res = await fetch('/api/ocr', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({mediaType:'image/jpeg', data:shot.base64}), signal:controller.signal});
      const data = await res.json().catch(() => ({}));
      if (photoRunRef.current !== run) return;
      if (!res.ok) throw Object.assign(new Error(data.error || '사진을 읽지 못했어요. 다시 해 보세요.'), {ocr:true});
      if (data.empty || !String(data.text || '').trim()) { setErrorMsg({text:'사진에서 글자를 찾지 못했어요. 글자가 크고 또렷하게 나오도록 다시 찍어 주세요.'}); return; }
      const merged = mergeTranscription(textRef.current, data.text);
      const notes = [];
      if (data.uncertain) notes.push('사진이 흐리면 글자를 잘못 읽을 수 있어요, 아래 글을 확인하세요.');
      if (merged.notice === 'photo-long' || data.truncated) notes.push('사진 속 글이 길어서 앞부분(최대 2,000자)만 가져왔어요.');
      if (merged.notice === 'input-full') notes.push('입력창은 2,000자까지라 사진 속 글을 일부만 붙였어요.');
      setPhotoNotes(notes);
      setMode('check'); setDictResult(null); setText(merged.text);
      checkSpellingDirect(merged.text);
    } catch (e) {
      if (photoRunRef.current === run && e?.name !== 'AbortError') setErrorMsg({text:photoErrorText(e)});
    } finally { if (photoRunRef.current === run) setPhotoBusy(false); }
  }

  function onPhotoInput(e) {
    const file = e.target.files?.[0];
    e.target.value = ''; // 같은 사진을 다시 골라도 동작하게
    readPhoto(file);
  }

  function clearAll() {
    clearPhoto(); setPhotoNotes([]);
    requestControllerRef.current?.abort(); setLoading(false); setProgress('');
    verifyRunRef.current++; resetReview();
    setText(''); setDictResult(null); setErrorMsg(null);
  }

  function closeTemplates(target = 'tab') {
    setShowTemplates(false);
    setShowExpressionSearch(false);
    setPendingTemplate(null);
    setTemplateNotice('');
    setTimeout(() => {
      if (target === 'input') {
        inputRef.current?.scrollIntoView({behavior:'smooth',block:'center'});
        inputRef.current?.focus();
      } else checkFeatureRef.current?.focus({preventScroll:true});
    }, 0);
  }

  function cancelTemplateInsertion() {
    setPendingTemplate(null);
    setTemplateNotice('');
    setTimeout(() => document.getElementById('mt-message-body')?.focus(), 0);
  }

  function applyTemplate(body, method = 'replace') {
    const next = insertTemplate(text, body, method);
    if (!next.ok) { setTemplateNotice(next.error); return; }
    requestControllerRef.current?.abort();setLoading(false);
    verifyRunRef.current++;
    recognitionRef.current?.abort?.();
    setIsRecording(false);
    resetReview(); setDictResult(null); setErrorMsg(null);
    setMode('check'); setText(next.text);
    closeTemplates('input');
  }

  function findCeremonyTerm(term) {
    if (loading || isRecording || typeof term !== 'string' || !term.trim()) return;
    const word = term.trim();
    if (((text && text !== word) || result || dictResult) && !window.confirm('입력한 글이 검색어로 바뀌고 이전 검사·사전 결과가 사라집니다. 계속하시겠어요?')) return;
    setText(word);
    setMode('dict');
    setVerify({});
    setShowTemplates(false);
    setPendingTemplate(null);
    setTemplateNotice('');
    searchDictDirect(word);
  }

  function requestTemplate(body) {
    if (loading || isRecording) { setTemplateNotice('검사나 음성 입력을 마친 뒤 문구를 넣어 주세요.'); return; }
    if (typeof body !== 'string' || !body.trim()) { setTemplateNotice('넣을 문구를 먼저 선택해 주세요.'); return; }
    setTemplateNotice('');
    if (text === body) { closeTemplates('input'); return; }
    if (text.length) { setPendingTemplate(body); return; }
    applyTemplate(body);
  }

  function toggleVoice() {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      setErrorMsg({ text: '이 브라우저에서는 음성 입력이 안 돼요. 크롬이나 사파리에서 열어 주세요.' }); return;
    }
    if (isRecording) { recognitionRef.current?.stop(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = true;
    rec.onstart = () => setIsRecording(true);
    rec.onresult = (e) => {
      let final = '';
      for (let i = e.resultIndex; i < e.results.length; i++)
        if (e.results[i].isFinal) final += e.results[i][0].transcript;
      if (final) { const current = inputRef.current?.value || ''; updateInput((current && !/\s$/.test(current) ? current + ' ' : current) + final.trim()); }
    };
    rec.onend = () => setIsRecording(false);
    rec.onerror = () => rec.stop();
    recognitionRef.current = rec;
    rec.start();
  }

  // 교정본(없으면 검사한 글)을 복사합니다.
  async function copyText() {
    if (checkedText === null) return;
    const snapshot = fixed ?? checkedText;
    const sequence = ++copySequenceRef.current;
    setCopied(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard-unavailable');
      await navigator.clipboard.writeText(snapshot);
      if (sequence !== copySequenceRef.current) return;
      setCopied(snapshot);
      setTimeout(() => { if (sequence === copySequenceRef.current) setCopied(false); }, 2500);
    } catch {
      if (sequence === copySequenceRef.current) setErrorMsg({ text: '복사가 안 됐어요. 교정된 글을 길게 눌러서 복사해 주세요.' });
    }
  }

  // 휴대폰 공유창(카카오톡, 문자 등)으로 바로 보내기
  function shareText() {
    if (checkedText === null || !navigator.share) return;
    navigator.share({ text: fixed ?? checkedText }).catch(() => {});
  }

  // '전체 수정': 목록에서 고쳐도 안전한 모든 곳을 한 번에 고친 글을 만듭니다.
  function doFixAll() {
    if (checkedText === null) return;
    const out = applyFixAll(checkedText, items);
    if (!out.count) return;
    appliedIdsRef.current = out.ids; fixedEditedRef.current = false;
    setFixed(out.text); setFixNotice(''); setCopied(false);
    setTimeout(() => fixedRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}), 60);
  }

  function undoFix() {
    setFixed(null); setFixNotice(''); setCopied(false);
    fixedEditedRef.current = false; appliedIdsRef.current = [];
  }

  function editFixed(value) {
    fixedEditedRef.current = true;
    setFixed(value); setCopied(false);
  }

  function isItemSaved(wrong, right) {
    return saved.some(s => s.wrong === wrong && s.right === right);
  }

  function toggleSave(err) {
    let newSaved = [...saved];
    const idx = newSaved.findIndex(s => s.wrong === err.wrong && s.right === err.right);
    if (idx >= 0) { newSaved.splice(idx, 1); }
    else { newSaved.unshift({ ...err, savedAt: new Date().toLocaleDateString('ko-KR') }); }
    setSaved(newSaved);
    localStorage.setItem('bareun_saved', JSON.stringify(newSaved));
  }

  function deleteSaved(idx) {
    const newSaved = saved.filter((_, i) => i !== idx);
    setSaved(newSaved);
    localStorage.setItem('bareun_saved', JSON.stringify(newSaved));
  }

  function clearAllSaved() {
    if (!confirm('저장된 항목을 모두 삭제할까요?')) return;
    setSaved([]);
    localStorage.removeItem('bareun_saved');
  }

  const reviewing = mode === 'check' && checkedText !== null && checkedText === text;
  const items = useMemo(() => reviewing ? buildFixItems({text:checkedText, ai:result, verify, stage:verifyStage, sourceFor:findQuickSource}) : [], [reviewing, checkedText, result, verify, verifyStage]);
  const counts = countByStatus(items);
  const segments = reviewing ? highlightSegments(checkedText, items) : [];
  const applySig = items.filter(i => i.status === 'apply').map(i => i.id).join('|');
  const fixedActive = fixed !== null;

  // AI 결과가 나중에 도착해 전체 수정 대상이 늘면 교정본을 다시 계산합니다. 직접 고친 교정본은 덮어쓰지 않고 알리기만 합니다.
  useEffect(() => {
    if (!reviewing || !fixedActive) return;
    const plan = planFixRefresh({text:checkedText, items, appliedIds:appliedIdsRef.current, edited:fixedEditedRef.current});
    if (plan.action === 'replace') { appliedIdsRef.current = plan.ids; setFixed(plan.fixed); setFixNotice(plan.notice); }
    else if (plan.action === 'notify') { appliedIdsRef.current = plan.ids; setFixNotice(plan.notice); }
  }, [applySig, fixedActive]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    copySequenceRef.current++;
    setCopied(false);
  }, [fixed]);

  const TAGS = { review:'확인 필요', protected:'보호 구간', checking:'AI 확인 중' };
  const shownText = fixed ?? checkedText ?? '';

  return (
    <>
      <header>
        <div className="header-brand">
          <div className="logo">바른 한마디 <Icon name="pencil" /></div>
          <p className="tagline">맞춤법은 바르게, 축하와 위로는 알맞게</p>
        </div>
        <div className="font-ctrl">
          <span className="font-lbl">글자 크기</span>
          <button className="font-btn" aria-label="글자 작게" onClick={() => setFontScale(s => Math.max(-2, s-1))} disabled={fontScale <= -2}>가-</button>
          <button className="font-btn" aria-label="글자 크게" onClick={() => setFontScale(s => Math.min(4, s+1))} disabled={fontScale >= 4}>가+</button>
        </div>
      </header>

      <main>
        <nav className="app-feature-switch" aria-label="기능 선택">
          <button type="button" ref={checkFeatureRef} aria-pressed={!showTemplates && !showExpressionSearch} onClick={closeTemplates}>글 검사</button>
          <button type="button" aria-pressed={showTemplates} disabled={isRecording} onClick={() => { setShowExpressionSearch(false); setShowTemplates(true); }}>경조사 문구</button>
          <button type="button" aria-pressed={showExpressionSearch} onClick={() => { setShowTemplates(false); setPendingTemplate(null); setShowExpressionSearch(true); }}>자주 헷갈리는 표현</button>
        </nav>
        {(showTemplates || showExpressionSearch) && aiBusy && <div className="notice-card" role="status">
          <p>{loading ? 'AI 검사 또는 사전 찾기가 진행 중입니다.' : '검사 결과를 자료와 대조 중입니다.'} 완료까지 시간이 걸릴 수 있습니다.</p>
          <button type="button" className="check-cancel" onClick={cancelInspection}>검사 취소</button>
        </div>}
        {(showTemplates || showExpressionSearch) && !loading && errorMsg && <div className="notice-card" role="alert"><p>{errorMsg.text}</p><button type="button" className="check-cancel" onClick={closeTemplates}>글 검사로 돌아가기</button></div>}
        <div hidden={!showTemplates} className="phrase-panel">
          <p className="phrase-panel-note">예문은 AI 없이 이용합니다. 글을 검사하면 외부 AI(Anthropic)에 전송됩니다. 개인정보·민감정보는 넣지 마세요.</p>
          {pendingTemplate !== null && <section className="template-confirm" role="alert" tabIndex={-1} ref={templatePromptRef} aria-label="기존 글 보존 확인">
            <h3>입력해 둔 글이 있습니다</h3>
            <p>선택한 문구를 어떻게 넣을까요? 글을 바꾸거나 붙이면 이전 검사 결과는 초기화됩니다.</p>
            <div className="template-confirm-actions">
              <button type="button" onClick={() => applyTemplate(pendingTemplate, 'replace')}>기존 글 바꾸기</button>
              <button type="button" onClick={() => applyTemplate(pendingTemplate, 'append')}>기존 글 뒤에 붙이기</button>
              <button type="button" onClick={cancelTemplateInsertion}>취소</button>
            </div>
          </section>}
          {templateNotice && <p className="template-inline-notice" role="alert">{templateNotice}</p>}
          <MessageTemplates onUse={requestTemplate} onClose={closeTemplates} onFindDictionary={findCeremonyTerm} />
        </div>
        {showExpressionSearch && <section id="expression-search" className="expression-search" aria-labelledby="expression-title">
          <h2 id="expression-title">자주 헷갈리는 표현</h2>
          <p>전체 {confusables.length}개 표현을 살펴보고, 궁금한 항목을 눌러 설명과 출처를 확인하세요.</p>
          <form onSubmit={searchExpressions}>
            <label htmlFor="expression-query">표현 찾아보기 (선택)</label>
            <div className="expression-search-row"><input id="expression-query" value={expressionQuery} onChange={e => { expressionRunRef.current++; expressionControllerRef.current?.abort(); setExpressionQuery(e.target.value); setExpressionResults(null); setExpressionStatus(''); }} placeholder="예) 오랜만에" /><button type="submit">찾기</button></div>
          </form>
          {expressionStatus && <p role="status">{expressionStatus}</p>}
          <p className="expression-count" aria-live="polite">{expressionResults === null ? '전체 표현' : '찾은 표현'} {(expressionResults ?? confusables).length}개</p>
          {expressionResults !== null && <button type="button" className="expression-reset" onClick={() => { expressionRunRef.current++; expressionControllerRef.current?.abort(); setExpressionQuery(''); setExpressionResults(null); setExpressionStatus(''); }}>전체 표현 다시 보기</button>}
          {(expressionResults ?? confusables).map((item, i) => <details className="expression-item" key={item.id ?? i}>
            <summary>{item.label || item.correct}</summary>
            {item.wrong ? <p>헷갈리는 표현: {Array.isArray(item.wrong) ? item.wrong.join(', ') : item.wrong}</p> : <p>쓰임에 따라 구분하는 표현입니다.</p>}
            <p>{item.explanation}</p>{item.example && <p>예) {item.example}</p>}
            {item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl) ? <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">출처: {item.sourceName || item.sourceUrl}</a> : item.sourceName && <p>출처: {item.sourceName}</p>}
          </details>)}
        </section>}
        {showExpressionSearch && <section id="expression-search" className="expression-search" aria-labelledby="expression-title">
          <h2 id="expression-title">자주 헷갈리는 표현</h2>
          <p>전체 {confusables.length}개 표현을 살펴보고, 궁금한 항목을 눌러 설명과 출처를 확인하세요.</p>
          <form onSubmit={searchExpressions}>
            <label htmlFor="expression-query">표현 찾아보기 (선택)</label>
            <div className="expression-search-row"><input id="expression-query" value={expressionQuery} onChange={e => { expressionRunRef.current++; expressionControllerRef.current?.abort(); setExpressionQuery(e.target.value); setExpressionResults(null); setExpressionStatus(''); }} placeholder="예) 오랜만에" /><button type="submit">찾기</button></div>
          </form>
          {expressionStatus && <p role="status">{expressionStatus}</p>}
          <p className="expression-count" aria-live="polite">{expressionResults === null ? '전체 표현' : '찾은 표현'} {(expressionResults ?? confusables).length}개</p>
          {expressionResults !== null && <button type="button" className="expression-reset" onClick={() => { expressionRunRef.current++; expressionControllerRef.current?.abort(); setExpressionQuery(''); setExpressionResults(null); setExpressionStatus(''); }}>전체 표현 다시 보기</button>}
          {(expressionResults ?? confusables).map((item, i) => <details className="expression-item" key={item.id ?? i}>
            <summary>{item.label || item.correct}</summary>
            {item.wrong ? <p>헷갈리는 표현: {Array.isArray(item.wrong) ? item.wrong.join(', ') : item.wrong}</p> : <p>쓰임에 따라 구분하는 표현입니다.</p>}
            <p>{item.explanation}</p>{item.example && <p>예) {item.example}</p>}
            {item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl) ? <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">출처: {item.sourceName || item.sourceUrl}</a> : item.sourceName && <p>출처: {item.sourceName}</p>}
          </details>)}
        </section>}
        <div hidden={showTemplates || showExpressionSearch}>
        {/* 입력 카드: 검사 전에는 입력창, 검사 후에는 틀린 곳이 붉게 표시된 글 */}
        <div className="card input-card">
          <div className="card-head">
            <span className="icon"><Icon name="pencil" /></span>
            <h2>{reviewing ? '검사한 글' : mode === 'check' ? '글을 입력해 주세요' : '단어를 입력해 주세요'}</h2>
            <button className="btn-clear-head" onClick={clearAll}>지우기</button>
          </div>
          {photoBusy && <p className="photo-status" role="status"><span>사진 속 글을 읽는 중이에요…</span><button type="button" onClick={clearPhoto}>취소</button></p>}
          {photoUrl && mode === 'check' && <div className="photo-thumb-row">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="photo-thumb" src={photoUrl} alt="고른 사진 (작게 보기)" />
            <span className="photo-thumb-label">사진에서 읽은 글이에요</span>
            <button type="button" className="photo-clear" onClick={clearPhoto}>사진 지우기</button>
          </div>}
          {!reviewing && mode === 'check' && <div className="photo-row">
            <div className="photo-btns">
              <button type="button" className="photo-btn" onClick={() => cameraInputRef.current?.click()} disabled={aiBusy || photoBusy}><Icon name="camera" /> 사진 찍기</button>
              <button type="button" className="photo-btn" onClick={() => galleryInputRef.current?.click()} disabled={aiBusy || photoBusy}><Icon name="image" /> 사진 고르기</button>
            </div>
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden aria-label="사진 찍기 파일 선택" onChange={onPhotoInput} />
            <input ref={galleryInputRef} type="file" accept="image/*" hidden aria-label="사진 고르기 파일 선택" onChange={onPhotoInput} />
          </div>}
          {photoNotes.length > 0 && mode === 'check' && <div className="photo-notes" role="status">{photoNotes.map((n, i) => <p key={i}>{n}</p>)}</div>}
          {reviewing ? (
            <div className="hl-box" aria-label="검사한 글 (틀린 곳은 붉은 글자)" lang="ko">
              {segments.map((seg, i) => seg.id ? <span key={i} data-kind={seg.kind} className={seg.status === 'apply' ? 'hl-bad' : 'hl-skip'}>{seg.text}</span> : <span key={i}>{seg.text}</span>)}
            </div>
          ) : (
            <div className="input-split">
            <div className="ta-wrap">
              <textarea
                ref={inputRef}
                aria-label={mode === 'dict' ? '찾을 단어' : '검사할 글'}
                value={text}
                onChange={e => updateInput(e.target.value)}
                placeholder={mode === 'check'
                  ? "여기에 글을 입력하거나 붙여넣기 하세요.\n예) 내일 뵈요. 오늘은 몇일인가요?"
                  : "찾고 싶은 단어를 입력하세요.\n예) 설레다, 어이없다, 금세"}
                maxLength={2000}
              />
            </div>
            {/* 입력창 오른쪽 고정 열: 키보드가 올라와도 바로 누를 수 있게 두 버튼을 세로로 둡니다. */}
            <div className="action-col">
              <div className="action-stick">
                <button
                  className={`btn-mode action-btn${mode === 'check' ? ' active' : ''}`}
                  aria-label="맞춤법 검사"
                  onClick={() => { setMode('check'); checkSpellingDirect(); }}
                  disabled={aiBusy}
                >검사</button>
                <button
                  className={`btn-mode action-btn${mode === 'dict' ? ' active' : ''}`}
                  aria-label="사전 찾기"
                  onClick={() => searchDictDirect()}
                  disabled={aiBusy}
                >사전</button>
              </div>
            </div>
            </div>
          )}
          {!reviewing && <div className="voice-row">
            <span className="voice-label"><Icon name="mic" /> 음성 입력:</span>
            <button className={`voice-btn${isRecording ? ' recording' : ''}`} onClick={toggleVoice}>
              <Icon name={isRecording ? 'stop' : 'mic'} />
              <span>{isRecording ? '중지' : '말하기 시작'}</span>
            </button>
            {isRecording && <span className="rec-status show">● 녹음 중...</span>}
          </div>}
          {!reviewing && <p className="ai-disclosure">사진과 입력한 글은 외부 AI(Anthropic)에 전송됩니다. 개인정보·민감정보는 넣지 마세요.</p>}
          {reviewing && <div className="btn-row">
            <button className="btn-mode" onClick={stopReview}>글 고치기</button>
          </div>}
        </div>

        {/* 안내·오류 메시지 (알림창 대신 화면에 표시) */}
        {errorMsg && !loading && (
          <div className="notice-card" role="alert">
            <p>⚠️ {errorMsg.text}</p>
            {errorMsg.retry && (
              <button className="btn-retry" onClick={() => errorMsg.retry === 'dict' ? searchDictDirect() : checkSpellingDirect()}>
                🔄 다시 해 보기
              </button>
            )}
          </div>
        )}

        {/* 사전 찾는 중 */}
        {loading && mode === 'dict' && (
          <div className="loading-card show">
            <div className="spinner"></div>
            <p className="loading-text">사전을 찾고 있습니다...</p>
            <button type="button" className="check-cancel" onClick={cancelInspection}>검사 취소</button>
          </div>
        )}

        {/* 검사 결과: 틀린 곳 목록 → 전체 수정 → 교정본 → 복사·보내기 */}
        {reviewing && (
          <div className="result-card show fix-card" ref={resultRef} aria-live="polite">
            <div className="fix-head">
              <h3>{items.length ? `틀린 곳 ${items.length}곳` : aiBusy ? '틀린 곳을 찾는 중이에요' : '틀린 곳이 없어요'}</h3>
              {aiBusy && <div className="fix-ai" role="status">
                <span className="spinner small"></span>
                <span>{progress || 'AI가 더 살펴보고 있어요'}</span>
                <button type="button" className="check-cancel" onClick={cancelInspection}>취소</button>
              </div>}
            </div>
            {result?.truncated && <p className="fix-note" role="status">후보가 많아 일부만 표시합니다. 글을 나누어 다시 검사해 주세요.</p>}
            {items.length === 0 ? (
              <p className="fix-none">{aiBusy ? '먼저 찾은 틀린 곳은 없어요. AI가 더 살펴보는 중이에요.' : '틀린 곳을 찾지 못했어요. 결과가 정확하다는 보장은 아닙니다.'}</p>
            ) : (
              <div className="fix-list">
                {items.map((it, i) => (
                  <div key={it.id} className={`error-item fix-item${it.status === 'apply' ? '' : ' fix-item-skip'}`}>
                    <div className="err-num">{i + 1}</div>
                    <div className="err-body">
                      <div className="err-words">
                        <span className="word-wrong">{it.showWrong ?? it.wrong}</span>
                        <span style={{color:'var(--ink-faint)'}}>→</span>
                        <span className="word-right">{it.showRight ?? it.right}</span>
                        {TAGS[it.status] && <span className="fix-tag">{TAGS[it.status]}</span>}
                      </div>
                      <div className="err-reason">{it.reason}</div>
                      {it.note && <div className="fix-note">{it.note}</div>}
                      {it.link && <p><a href={it.link.sourceUrl} target="_blank" rel="noopener noreferrer">관련 자료 보기: {it.link.sourceName}</a></p>}
                    </div>
                    <button className="btn-star" aria-label="저장하기" onClick={() => toggleSave({wrong:it.showWrong ?? it.wrong,right:it.showRight ?? it.right,explain:it.reason,type:'맞춤법'})}>
                      {isItemSaved(it.showWrong ?? it.wrong, it.showRight ?? it.right) ? '⭐' : '☆'}
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button type="button" className="btn-fixall" onClick={doFixAll} disabled={counts.apply === 0}>전체 수정</button>
            <p className="fix-count">{counts.apply ? `${counts.apply}곳을 한 번에 고쳐요` : '고칠 곳이 없어요'}{counts.checking ? ` · AI 확인 중 ${counts.checking}곳` : ''}{counts.review + counts.protected ? ` · 제외 ${counts.review + counts.protected}곳` : ''}</p>
            {fixed !== null && <div className="fixed-sec" ref={fixedRef} id="fixed-text">
              <div className="sec-label">교정된 글 (직접 고칠 수 있어요)</div>
              <textarea className="fixed-text" aria-label="교정된 글" value={fixed} onChange={e => editFixed(e.target.value)} rows={Math.min(14, Math.max(5, fixed.split('\n').length + Math.ceil(fixed.length / 28)))} />
              {fixNotice && <p className="fix-notice" role="status">{fixNotice}</p>}
            </div>}
            <div className="fix-actions">
              <button type="button" className={`btn-copy${copied === shownText ? ' copied' : ''}`} onClick={copyText}>
                {copied === shownText ? '✅ 복사됨' : '📋 복사'}
              </button>
              {canShare && <button type="button" className="btn-share" onClick={shareText}>💬 카톡·문자로 보내기</button>}
              {fixed !== null && <button type="button" className="btn-undo" onClick={undoFix}>↩ 되돌리기</button>}
            </div>
          </div>
        )}

        {/* 사전 결과 */}
        {dictResult && (
          <div className="result-card show" ref={resultRef}>
            <div className="score-banner has-errors" style={{background:'#e8f0fe',borderBottom:'2px solid #93b4f7'}}>
              <span className="score-emoji">📖</span>
              <div className="score-text">
                <h3 style={{color:'#1a3a8f'}}>
                  {dictResult.word}
                  {dictResult.hanja && <span style={{fontSize:'0.85rem',fontWeight:500,color:'#5a7abf'}}> ({dictResult.hanja})</span>}
                </h3>
                {dictResult.pronunciation && <p>[ {dictResult.pronunciation} ]</p>}
              </div>
            </div>
            <div className="errors-sec">
              <p role="note">{dictResult.sourceType === 'local' ? '앱에 저장된 부고 용어 설명입니다.' : 'AI가 작성한 뜻풀이이며 공식 사전을 실시간 조회한 결과가 아닙니다. 아래 사전 링크에서 확인해 주세요.'}</p>
              {dictResult.meanings?.map((m, i) => (
                <div key={i} className="error-item" style={{animationDelay: i*0.05+'s'}}>
                  <div className="err-num">{i+1}</div>
                  <div className="err-body">
                    <div className="err-words">
                      <span className="err-type">{m.pos}</span>
                    </div>
                    <div className="err-reason" style={{fontWeight:600,color:'var(--ink)',marginBottom:'4px'}}>{m.definition}</div>
                    {m.example && <div className="err-example">예) {m.example}</div>}
                  </div>
                </div>
              ))}
              {(dictResult.synonyms?.length > 0 || dictResult.antonyms?.length > 0) && (
                <div style={{padding:'10px 4px',fontSize:'0.9rem',color:'var(--ink-light)'}}>
                  {dictResult.synonyms?.length > 0 && <div style={{marginBottom:'4px'}}>📌 유의어: <b>{dictResult.synonyms.join(', ')}</b></div>}
                  {dictResult.antonyms?.length > 0 && <div>🔄 반의어: <b>{dictResult.antonyms.join(', ')}</b></div>}
                </div>
              )}
              {dictResult.note && (
                <div style={{marginTop:'8px',padding:'12px 16px',background:'#f0f4ff',borderRadius:'10px',border:'1.5px solid #93b4f7',fontSize:'0.9rem',color:'var(--ink-light)'}}>
                  📝 {dictResult.note}
                </div>
              )}
            </div>
            <div className="copy-row">
              <a
                href={`https://stdict.korean.go.kr/search/searchResult.do?searchKeyword=${encodeURIComponent(dictResult.searchWord || dictResult.word)}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{display:'block',width:'100%',padding:'14px',borderRadius:'10px',border:'2px solid #3b5bdb',background:'white',color:'#3b5bdb',fontSize:'1rem',fontWeight:700,textAlign:'center',textDecoration:'none',transition:'all 0.2s'}}
              >
                📚 국립국어원 표준국어대사전에서 확인하기
              </a>
            </div>
          </div>
        )}

        {/* 저장 목록 */}
        <div className="saved-card">
          <div className="saved-head">
            <div className="saved-head-title"><Icon name="star" /> 저장한 오류 <span className="saved-count">{saved.length}개</span></div>
            {saved.length > 0 && <button className="btn-clear-all" onClick={clearAllSaved}>전체 삭제</button>}
          </div>
          <div className="saved-list">
            {saved.length === 0 ? (
              <div className="saved-empty">저장된 항목이 없습니다.<br/>오류 항목의 ☆ 버튼을 눌러 저장하세요.</div>
            ) : saved.map((s, i) => (
              <div key={i} className="saved-item">
                <div className="saved-item-body">
                  <div className="saved-words">
                    <span className="saved-wrong">{s.wrong}</span>
                    <span style={{color:'var(--ink-faint)'}}>→</span>
                    <span className="saved-right">{s.right}</span>
                    <span className="saved-type">{s.type}</span>
                  </div>
                  <div className="saved-reason">{s.explain || s.reason}</div>
                  <div className="saved-date">📅 {s.savedAt}</div>
                </div>
                <button className="btn-del-saved" onClick={() => deleteSaved(i)}>✕</button>
              </div>
            ))}
          </div>
        </div>

        {/* 오늘의 팁 */}
        <div className="tips-card">
          <div className="tips-head">
            <div className="tips-title"><Icon name="bulb" /> 오늘의 맞춤법 팁 <span>— 국립국어원 기준</span></div>
            <button className="btn-refresh" onClick={loadTips}><Icon name="refresh" /> 다른 팁 보기</button>
          </div>
          {tips.map((t, i) => (
            <div key={i} className="tip-item">
              <span className="tip-dot">◆</span>
              <span><b>{t.wrong} → {t.right}</b> &nbsp;{t.desc}</span>
            </div>
          ))}
          <p className="tips-src">출처: 국립국어원 한글 맞춤법 (문화체육관광부 고시 제2017-12호) · 표준어 규정 · 표준국어대사전</p>
        </div>
        </div>
      </main>
      <footer style={{ textAlign: 'center', padding: '20px' }}>
        <a href="/privacy">개인정보처리방침</a> · <a href="/sources">자료와 검증 방식</a>
      </footer>

    </>
  );
}
