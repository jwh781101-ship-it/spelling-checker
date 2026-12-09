// 띄어쓰기 일반 규칙: 낱말 목록에 없어도 잡는 두 가지 패턴.
//  A. 한 줄 안 글자 사이의 연속 공백(2칸 이상)은 한 칸으로.
//  B. 앞말과 떨어져 있는 조사·서술격 조사(이라도, 에서, 까지 …)는 앞말에 붙여 씀.
// 위치는 모두 검사한 원문(UTF-16)의 반열린 구간이고, 보호 구간(인용·코드·주소) 판정은 부른 쪽이 합니다.

// 가로 공백: 스페이스, 탭, 전각 공백(U+3000), 줄바꿈 없는 공백(U+00A0). 줄바꿈은 포함하지 않는다.
const HSPACE = ' \\t\\u3000\\u00a0';
const wordChar = /[\p{L}\p{M}\p{N}_]/u;

// 단독 낱말이 될 수 없는 조사. 앞말에 붙여 씁니다.
// 일부러 뺀 것(오탐 위험): 보다·같이·만·도·가·이·은·을·로·에·의·와·과·인·하고·랑·이랑·마저·이란·이야·이고·이면·인지·인가·만큼·대로·뿐·밖에·씩·라면
const PARTICLES = [
  '에게서', '에게', '에서', '한테서', '한테', '으로서', '으로써', '으로부터', '로서', '로써', '로부터', '으로', '부터', '까지', '조차', '처럼', '마다', '께서', '께',
  '라도', '라고', '라는', '라서', '예요', '를', '는',
];
// 서술격 조사 '이다'와 '이' 계열. 관형사형 뒤의 의존명사 '이'(예: 아는 이라도)와 헷갈릴 수 있어 아래 가드를 둔다.
const I_PARTICLES = [
  '이라도', '이라고', '이라는', '이라면', '이라서', '이나마', '이야말로', '이든지', '이든가', '이든', '이며', '이에요', '이다', '이지만', '이므로', '이니까', '이나',
  '이었다', '이었고', '이었던', '이었으며', '이었지만', '이었어요', '이었습니다', '이었는데', '이었기', '이었을', '이었음',
];
// '입니다' 꼴은 항상 서술격 조사라 가드가 필요 없다.
const IMNIDA = ['입니다', '입니까'];
// 조사 뒤에 더 붙을 수 있는 조사들(에서는, 에게도, 까지만 …)
const TAILS = ['까지', '부터', '라도', '조차', '마저', '밖에', '는', '도', '만', '의', '은', '야', '나', '요'];

const byLen = (a, b) => b.length - a.length;
const ALL = [...PARTICLES, ...I_PARTICLES, ...IMNIDA].sort(byLen);
const I_SET = new Set(I_PARTICLES);
const DETERMINERS = new Set(['그', '저', '이', '어떤', '무슨', '어느', '다른', '새', '몇', '모든', '아무', '한', '두', '세', '네', '여러', '온갖', '어떠한', '이런', '그런', '저런']);
const PARTICLE_RE = new RegExp(
  '(?<![\\p{L}\\p{M}\\p{N}_])([\\p{L}\\p{N}]+)([' + HSPACE + ']+)(' + ALL.join('|') + ')((?:' + [...TAILS].sort(byLen).join('|') + ')?)(?![\\p{L}\\p{M}\\p{N}_])', 'gu');
const SPACE_RE = new RegExp('(?<=\\S)[' + HSPACE + ']{2,}(?=\\S)', 'gu');

const batchimOf = (ch) => { const c = ch.charCodeAt(0); return c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 : -1; };

// 이 계열 조사가 의존명사 '이'(사람·것) + 조사일 수 있는 앞말이면 건드리지 않는다.
function iGuard(prev, particle) {
  if (DETERMINERS.has(prev)) return true;
  const last = prev[prev.length - 1];
  if ('는은던을'.includes(last)) return true;
  if (prev.length === 1) { const b = batchimOf(last); if (b === 4 || b === 8) return true; }
  // 동사 '잇다'의 과거형(뒤를 이었다)과 구별: 목적어 뒤의 '이었-'은 서술격 조사가 아니다.
  if (particle.startsWith('이었') && '을를'.includes(last)) return true;
  return false;
}

const describeGap = (gap) => {
  const n = [...gap].length;
  const allSpace = /^ +$/.test(gap);
  return allSpace ? '공백 ' + n + '칸' : '공백 ' + n + '칸(탭·전각 포함)';
};

// 반환: [{kind:'particle'|'space', start, end, wrong, right, reason, ...}] (시작 위치 순, 서로 겹치지 않음)
export function findSpacingErrors(text) {
  if (typeof text !== 'string' || !text) return [];
  const out = [];
  for (const m of text.matchAll(PARTICLE_RE)) {
    const [whole, prev, gap, particle, tail] = m;
    if (!/[가-힣\p{Nd}]$/u.test(prev)) continue;
    if (I_SET.has(particle) && iGuard(prev, particle)) continue;
    const start = m.index, end = start + whole.length;
    out.push({
      kind: 'particle', start, end, wrong: whole, right: prev + particle + tail,
      prevEnd: start + prev.length, tailRight: particle + tail,
      reason: "띄어쓰기 오류: '" + particle + "'은(는) 앞말에 붙여 씁니다.",
    });
  }
  for (const m of text.matchAll(SPACE_RE)) {
    const start = m.index, end = start + m[0].length;
    if (out.some(e => start < e.end && e.start < end)) continue; // 조사 붙이기가 공백까지 정리한다
    const before = (text.slice(Math.max(0, start - 12), start).match(/[^\s]{1,6}$/u) || [''])[0];
    const after = (text.slice(end, end + 12).match(/^[^\s]{1,6}/u) || [''])[0];
    out.push({
      kind: 'space', start, end, wrong: m[0], right: ' ',
      reason: '띄어쓰기 오류: 공백 한 칸으로',
      showWrong: before + '[' + describeGap(m[0]) + ']' + after, showRight: before + ' ' + after,
    });
  }
  return out.sort((a, b) => a.start - b.start);
}
