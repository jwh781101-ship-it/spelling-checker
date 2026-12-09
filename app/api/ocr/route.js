import { isForeignOrigin, allowRequest } from '../../lib/guard';
import { OCR_MODEL, OCR_MAX_BODY, OCR_MAX_TOKENS, OCR_RATE_LIMIT, SYSTEM_OCR, readBoundedBody, validateOcrBody, parseTranscription } from '../../lib/ocr.mjs';
// 사진은 메모리에서만 처리해 Anthropic에 전달합니다. 사진과 읽은 글은 저장하지 않고 로그에도 남기지 않습니다.
export const maxDuration = 60;
export async function POST(request) {
  try {
    if (isForeignOrigin(request)) return Response.json({ error: '허용되지 않은 요청입니다.' }, { status: 403 });
    if (!allowRequest(request, 'ocr', OCR_RATE_LIMIT)) return Response.json({ error: '사진 읽기 요청이 많습니다. 1분 후 다시 시도해 주세요.' }, { status: 429 });
    const body = await readBoundedBody(request, OCR_MAX_BODY);
    if (body.error) return Response.json({ error: body.error }, { status: body.status });
    const image = validateOcrBody(body.value);
    if (image.error) return Response.json({ error: image.error }, { status: image.status });
    if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: 'AI 서비스 설정을 확인해 주세요.' }, { status: 503 });
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: OCR_MODEL, max_tokens: OCR_MAX_TOKENS, temperature: 0, system: SYSTEM_OCR,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
          { type: 'text', text: '이 사진의 글자를 규칙대로 그대로 옮겨 주세요.' },
        ] }],
      }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(45000)]),
    });
    const data = await response.json();
    if (!response.ok || data.error) return Response.json({ error: '사진을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 502 });
    const out = parseTranscription((data.content || []).filter(b => b.type === 'text').map(b => b.text).join(''));
    return Response.json({ text: out.text, uncertain: out.uncertain || data.stop_reason === 'max_tokens', truncated: out.truncated || data.stop_reason === 'max_tokens', empty: !out.text.trim() });
  } catch { return Response.json({ error: '사진을 읽지 못했습니다. 다시 시도해 주세요.' }, { status: 500 }); }
}
