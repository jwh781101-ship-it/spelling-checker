// 브라우저에서 사진을 줄여 JPEG로 만듭니다. 사진은 기기 밖으로 나가기 전에 여기서 줄어듭니다.
export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_QUALITY = 0.8;
export const PHOTO_MAX_BYTES = 2_800_000; // base64로 부풀어도 서버 본문 상한(4MB) 안에 들어오는 크기

export function fitSize(width, height, maxEdge = PHOTO_MAX_EDGE) {
  const w = Math.max(1, Number(width) || 1), h = Math.max(1, Number(height) || 1);
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export function isHeicLike(file) {
  return /hei[cf]/i.test(file?.type || '') || /\.hei[cf]$/i.test(file?.name || '');
}

export const PHOTO_DECODE_MESSAGE = '이 사진 형식은 이 기기에서 열 수 없어요. 카메라 설정에서 호환성 우선(JPEG)으로 찍거나, 사진을 JPEG로 저장한 뒤 다시 골라 주세요.';

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close?.() }; } catch { /* 아래 방법으로 다시 시도 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('decode')); i.src = url; });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally { URL.revokeObjectURL(url); }
}

function toBlob(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('decode')), 'image/jpeg', quality));
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('decode'));
    r.readAsDataURL(blob);
  });
}

// 긴 변 약 1600px, JPEG 품질 0.8로 줄입니다. 그래도 크면 한 단계씩 더 줄입니다.
export async function shrinkPhoto(file) {
  let img;
  try { img = await decode(file); } catch { const e = new Error('decode'); e.code = 'decode'; throw e; }
  try {
    if (!img.width || !img.height) { const e = new Error('decode'); e.code = 'decode'; throw e; }
    const steps = [[PHOTO_MAX_EDGE, PHOTO_QUALITY], [1280, 0.7], [1000, 0.6]];
    let blob = null, size = null;
    for (const [edge, quality] of steps) {
      size = fitSize(img.width, img.height, edge);
      const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size.width, size.height); // 투명 PNG 배경을 흰색으로
      ctx.drawImage(img.source, 0, 0, size.width, size.height);
      blob = await toBlob(canvas, quality);
      canvas.width = canvas.height = 0;
      if (blob.size <= PHOTO_MAX_BYTES) break;
    }
    if (!blob || blob.size > PHOTO_MAX_BYTES) { const e = new Error('too-large'); e.code = 'too-large'; throw e; }
    return { blob, base64: await toBase64(blob), width: size.width, height: size.height };
  } finally { img.close(); }
}
