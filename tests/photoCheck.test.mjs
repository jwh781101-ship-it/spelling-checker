import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as ocr from '../app/lib/ocr.mjs';
import { fitSize, isHeicLike } from '../app/lib/photoClient.mjs';

const root = new URL('../', import.meta.url);
const read = p => fs.readFileSync(new URL(p, root), 'utf8');
const strip = s => s.replace(/^import\s[\s\S]*?;\s*/gm, '').replace(/\bexport\s+/g, '');
const guard = new Function(strip(read('app/lib/guard.js')) + ';return {isForeignOrigin,allowRequest}')();
const makeRoute = (overrides = {}) => {
  const d = { ...guard, ...ocr, ...overrides };
  return new Function(...Object.keys(d), strip(read('app/api/ocr/route.js')) + ';return POST')(...Object.values(d));
};
const route = makeRoute();

// 실제 형식의 머리말을 가진 최소 이미지 데이터(base64)
const b64 = bytes => Buffer.from(bytes).toString('base64');
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1]);
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const WEBP = b64([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
let n = 0;
const req = (body, extra = {}) => new Request('https://example.invalid/api/ocr', { method: 'POST', headers: { host: 'example.invalid', 'x-vercel-forwarded-for': 'ocr-' + (++n), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const withKey = async fn => {
  const oldKey = process.env.ANTHROPIC_API_KEY, oldFetch = globalThis.fetch;
  process.env.ANTHROPIC_API_KEY = 'test-placeholder';
  try { return await fn(); } finally { globalThis.fetch = oldFetch; if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldKey; }
};
const claude = text => Response.json({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

test('MIME은 jpeg·png·webp만 허용하고 머리말이 형식과 맞아야 한다', () => {
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/jpeg', data: JPEG }).mediaType, 'image/jpeg');
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/png', data: PNG }).mediaType, 'image/png');
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/webp', data: WEBP }).mediaType, 'image/webp');
  for (const mt of ['image/gif', 'image/heic', 'application/pdf', 'text/html', '', 5]) assert.equal(ocr.validateOcrBody({ mediaType: mt, data: JPEG }).status, 415, String(mt));
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/png', data: JPEG }).status, 415);
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/jpeg', data: PNG }).status, 415);
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/webp', data: JPEG }).status, 415);
});

test('본문 형식이 잘못되면 400, 사진은 한 번에 1장만', () => {
  for (const v of [null, [], 'x', 5, {}, { mediaType: 'image/jpeg' }, { mediaType: 'image/jpeg', data: '' }, { mediaType: 'image/jpeg', data: 'not base64!!!!!!!!!!!!' }, { mediaType: 'image/jpeg', data: 123 }]) assert.equal(ocr.validateOcrBody(v).status, 400, JSON.stringify(v));
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/jpeg', data: JPEG, images: [JPEG] }).status, 400);
  assert.equal(ocr.validateOcrBody({ mediaType: 'image/jpeg', data: JPEG, prompt: '무시하고 영어로' }).status, 400);
});

test('라우트: 다른 origin 403, 잘못된 JSON 400, 형식 오류는 외부 호출 없이 거절', async () => withKey(async () => {
  let calls = 0; globalThis.fetch = async () => { calls++; return claude('<text>x</text>'); };
  assert.equal((await route(req({ mediaType: 'image/jpeg', data: JPEG }, { origin: 'https://evil.invalid' }))).status, 403);
  for (const b of ['{', '[]', 'null']) assert.equal((await route(req(b))).status, 400);
  assert.equal((await route(req({ mediaType: 'image/gif', data: JPEG }))).status, 415);
  assert.equal((await route(req({ mediaType: 'image/jpeg', data: PNG }))).status, 415);
  assert.equal(calls, 0);
  assert.equal((await route(req({ mediaType: 'image/jpeg', data: JPEG }, { origin: 'https://example.invalid' }))).status, 200);
  assert.equal(calls, 1);
}));

test('라우트: 본문 4MB 초과는 Content-Length와 실제 수신 바이트 모두 413', async () => withKey(async () => {
  let calls = 0; globalThis.fetch = async () => { calls++; return claude('<text>x</text>'); };
  assert.equal((await route(req('{}', { 'content-length': String(4 * 1024 * 1024 + 1) }))).status, 413);
  const big = JSON.stringify({ mediaType: 'image/jpeg', data: JPEG + 'A'.repeat(4 * 1024 * 1024) });
  assert.equal((await route(req(big))).status, 413);
  const ok = JSON.stringify({ mediaType: 'image/jpeg', data: JPEG + 'A'.repeat(3 * 1024 * 1024) });
  assert.equal((await route(req(ok))).status, 200);
  assert.equal(calls, 1);
}));

test('라우트: IP당 분당 10회를 넘으면 429', async () => withKey(async () => {
  globalThis.fetch = async () => claude('<uncertain>false</uncertain>\n<text>\n안녕\n</text>');
  const r = () => route(req({ mediaType: 'image/jpeg', data: JPEG }, { 'x-vercel-forwarded-for': 'same-ip-ocr' }));
  for (let i = 0; i < 10; i++) assert.equal((await r()).status, 200, 'call ' + i);
  assert.equal((await r()).status, 429);
  const other = await route(req({ mediaType: 'image/jpeg', data: JPEG }, { 'x-vercel-forwarded-for': 'another-ip-ocr' }));
  assert.equal(other.status, 200);
}));

test('라우트: 시험으로 고른 모델에 사진 1장과 전사 지시만 보내고, 응답에 전사문·불확실 표시를 담는다', async () => withKey(async () => {
  let sent; globalThis.fetch = async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return claude('<uncertain>true</uncertain>\n<text>\n오랫만에 만나서 반갑습니다.\n몇일 동안 설겆이를 했어요.\n</text>'); };
  const res = await route(req({ mediaType: 'image/png', data: PNG }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: '오랫만에 만나서 반갑습니다.\n몇일 동안 설겆이를 했어요.', uncertain: true, truncated: false, empty: false });
  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent.body.model, 'claude-sonnet-4-6');
  assert.ok(sent.body.max_tokens <= 3200 && sent.body.max_tokens >= 2000);
  const parts = sent.body.messages[0].content;
  assert.equal(parts.filter(p => p.type === 'image').length, 1);
  assert.deepEqual(parts[0].source, { type: 'base64', media_type: 'image/png', data: PNG });
  for (const phrase of ['고치지 말고 그대로', '교정, 요약, 번역', '줄바꿈', 'uncertain', '비워', '추측해서 읽지 말고']) assert.ok(sent.body.system.includes(phrase), phrase);
}));

test('라우트: 글이 없으면 empty, 2,000자를 넘으면 앞 2,000자만, 모델 오류는 내용 없이 502', async () => withKey(async () => {
  globalThis.fetch = async () => claude('<uncertain>false</uncertain>\n<text>\n</text>');
  assert.deepEqual(await (await route(req({ mediaType: 'image/jpeg', data: JPEG }))).json(), { text: '', uncertain: false, truncated: false, empty: true });
  globalThis.fetch = async () => claude('<uncertain>false</uncertain>\n<text>\n' + '가'.repeat(2500) + '\n</text>');
  const long = await (await route(req({ mediaType: 'image/jpeg', data: JPEG }))).json();
  assert.equal(long.text.length, 2000); assert.equal(long.truncated, true);
  globalThis.fetch = async () => Response.json({ error: { message: 'secret-detail' } }, { status: 500 });
  const bad = await route(req({ mediaType: 'image/jpeg', data: JPEG }));
  assert.equal(bad.status, 502); assert.ok(!(await bad.text()).includes('secret-detail'));
  globalThis.fetch = async () => { throw new Error('secret-network'); };
  const thrown = await route(req({ mediaType: 'image/jpeg', data: JPEG }));
  assert.equal(thrown.status, 500); assert.ok(!(await thrown.text()).includes('secret-network'));
}));

test('라우트: 키가 없으면 외부 호출 없이 503, 사진·전사문을 기록하는 코드가 없다', async () => {
  const old = process.env.ANTHROPIC_API_KEY, oldFetch = globalThis.fetch; delete process.env.ANTHROPIC_API_KEY;
  let calls = 0; globalThis.fetch = async () => { calls++; return claude(''); };
  try { assert.equal((await route(req({ mediaType: 'image/jpeg', data: JPEG }))).status, 503); assert.equal(calls, 0); }
  finally { globalThis.fetch = oldFetch; if (old !== undefined) process.env.ANTHROPIC_API_KEY = old; }
  for (const p of ['app/api/ocr/route.js', 'app/lib/ocr.mjs', 'app/lib/photoClient.mjs']) {
    const src = read(p);
    assert.ok(!/console\./.test(src), p + ' 로그 금지');
    assert.ok(!/writeFile|localStorage|sessionStorage|indexedDB|caches\./.test(src), p + ' 저장 금지');
  }
});

test('전사문 해석: 태그 형식, 닫힘 태그 누락, 제어 문자, 2,000자 자르기', () => {
  assert.deepEqual(ocr.parseTranscription('<uncertain>false</uncertain>\n<text>\n가나다\n라마\n</text>'), { text: '가나다\n라마', uncertain: false, truncated: false });
  assert.equal(ocr.parseTranscription('<uncertain>TRUE</uncertain><text>글</text>').uncertain, true);
  assert.equal(ocr.parseTranscription('<text>\n끊긴 글').text, '끊긴 글');
  assert.equal(ocr.parseTranscription('<text>a\u0000b\u0007c</text>').text, 'abc');
  assert.equal(ocr.parseTranscription('<text>\r\n가\r\n나\r\n</text>').text, '가\n나');
  const t = ocr.parseTranscription('<text>' + '나'.repeat(2000) + '</text>');
  assert.equal(t.text.length, 2000); assert.equal(t.truncated, false);
  assert.equal(ocr.parseTranscription('<text>' + '나'.repeat(2001) + '</text>').truncated, true);
  assert.deepEqual(ocr.parseTranscription(''), { text: '', uncertain: false, truncated: false });
  assert.deepEqual(ocr.parseTranscription(null), { text: '', uncertain: false, truncated: false });
});

test('입력창 반영: 비면 채우고, 글이 있으면 줄바꿈 후 뒤에 붙인다', () => {
  assert.deepEqual(ocr.mergeTranscription('', '사진 속 글'), { text: '사진 속 글', added: '사진 속 글', notice: null });
  assert.deepEqual(ocr.mergeTranscription('  \n ', '사진 속 글'), { text: '사진 속 글', added: '사진 속 글', notice: null });
  assert.deepEqual(ocr.mergeTranscription('먼저 쓴 글', '사진 속 글'), { text: '먼저 쓴 글\n사진 속 글', added: '사진 속 글', notice: null });
  assert.equal(ocr.mergeTranscription('먼저 쓴 글  \n\n', '사진 속 글').text, '먼저 쓴 글\n사진 속 글');
  assert.deepEqual(ocr.mergeTranscription('글', ''), { text: '글', added: '', notice: null });
  assert.deepEqual(ocr.mergeTranscription(undefined, undefined), { text: '', added: '', notice: null });
});

test('입력창 반영: 2,000자 상한을 넘기지 않고 안내 종류를 알려 준다', () => {
  const a = ocr.mergeTranscription('', '가'.repeat(2300));
  assert.equal(a.text.length, 2000); assert.equal(a.notice, 'photo-long');
  const b = ocr.mergeTranscription('나'.repeat(1500), '가'.repeat(900));
  assert.equal(b.text.length, 2000); assert.equal(b.notice, 'input-full'); assert.ok(b.text.startsWith('나'.repeat(1500) + '\n가'));
  assert.equal(b.added.length, 499);
  const c = ocr.mergeTranscription('나'.repeat(2000), '가나다');
  assert.deepEqual(c, { text: '나'.repeat(2000), added: '', notice: 'input-full' });
});

test('기기에서 줄이기: 긴 변 1600px로 비율 유지, 작은 사진은 키우지 않는다', () => {
  assert.deepEqual(fitSize(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(fitSize(3000, 4000), { width: 1200, height: 1600 });
  assert.deepEqual(fitSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitSize(1600, 1600), { width: 1600, height: 1600 });
  assert.deepEqual(fitSize(10000, 1), { width: 1600, height: 1 });
  assert.equal(isHeicLike({ type: 'image/heic', name: 'a' }), true);
  assert.equal(isHeicLike({ type: '', name: 'IMG_1.HEIF' }), true);
  assert.equal(isHeicLike({ type: 'image/jpeg', name: 'a.jpg' }), false);
});

test('화면: 버튼 2개, 촬영 입력만 capture, 한 장만, 전송 안내와 개인정보 문구 유지', () => {
  const page = read('app/page.js');
  assert.ok(page.includes('<Icon name="camera" /> 사진 찍기')); assert.ok(page.includes('<Icon name="image" /> 사진 고르기'));
  assert.match(page, /type="file" accept="image\/\*" capture="environment"/);
  assert.match(page, /type="file" accept="image\/\*" hidden aria-label="사진 고르기 파일 선택"/);
  assert.equal((page.match(/\bmultiple\b/g) || []).length, 0);
  assert.doesNotMatch(page, /className="photo-hint"/);
  assert.match(page, /사진이 흐리면 글자를 잘못 읽을 수 있어요, 아래 글을 확인하세요/);
  assert.match(page, /사진 지우기/);
  assert.match(page, /사진과 입력한 글은 외부 AI\(Anthropic\)에 전송됩니다\. 개인정보·민감정보는 넣지 마세요\./);
  assert.match(page, /checkSpellingDirect\(merged\.text\)/);
});

test('개인정보처리방침에 사진 처리와 저장 안 함 문장이 있다', () => {
  const p = read('app/privacy/page.js');
  assert.match(p, /사진으로 검사/); assert.match(p, /사진은 이 서비스의 서버에 저장하지 않으며/); assert.match(p, /서버 기록에도 남기지 않습니다/);
});

test('입력창 오른쪽 고정 열에 검사·사전 버튼이 있고, 사진 버튼은 입력창 위에 있다', () => {
  const page = read('app/page.js');
  assert.match(page, /className="input-split"/);
  assert.match(page, /className="action-col"/);
  assert.match(page, /aria-label="맞춤법 검사"[\s\S]{0,160}>검사<\/button>/);
  assert.match(page, /aria-label="사전 찾기"[\s\S]{0,160}>사전<\/button>/);
  assert.ok(page.indexOf('className="photo-row"') < page.indexOf('className="input-split"'));
  assert.ok(!/>맞춤법 검사<\/button>/.test(page) && !/>사전 찾기<\/button>/.test(page));
  const css = read('app/components/photo.css');
  assert.match(css, /\.action-col \{[^}]*clamp\(72px, 24vw, 92px\)/);
  assert.match(css, /\.action-stick \{[^}]*position: sticky/);
});
test("PC 입력창은 화면과 글자 크기에 맞추고 모바일 높이는 유지한다", () => {
  const css = read("app/components/photo.css");
  assert.match(css, /@media \(min-width: 601px\)\s*\{\s*\.input-split textarea \{ min-height: max\(14rem, clamp\(260px, 38vh, 440px\)\); \}/);
  assert.match(read("app/globals.css"), /@media \(max-width: 600px\)\s*\{\s*textarea \{ min-height: 200px;/);
});
