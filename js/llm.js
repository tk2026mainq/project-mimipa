import { RELAY_URL } from './config.js';

export const FALLBACK_NOTE = '자연스러운 답변을 만들지 못해 기본 답변을 보여 드려요';
const citation = /\[(f[1-9]\d*)\]/g;
const forbidden = /합격|지원\s*불가|지원할\s*수\s*없|확실히|보장/;
export const compact = text => text.replace(/[\s,]/g, '');

// Keep a date, time, percentage or signed decimal together. A matching digit in a
// different date, code or unit is insufficient evidence for the whole expression.
export const number = /\d{4}\s*년\s*\d{1,2}\s*월(?:\s*\d{1,2}\s*일)?(?:\s+\d{1,2}:\d{2})?|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,4}(?:\s*[-/.]\s*\d{1,2}){2}|\d{1,2}:\d{2}(?::\d{2})?|[+−-]?\d+(?:(?:,|[ \u00a0])\d{3})*(?:\.\d+)?(?:\s*(?:퍼센트|프로|포인트|회차|개월|시간|킬로그램|센티미터|cm|kg|[%％년월일시분명개점급배]))?/gi;
// 앞에 한글이 붙어 있으면 숫자가 아니다('궁금한 점'의 '한 점', '필요한 곳'의 '한 곳').
export const writtenCount = /(?<![가-힣])(?:[영공일이삼사오육칠팔구십백천만억]+|하나|둘|셋|넷|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?:퍼센트|프로|개월|시간|명|개|회차|번|차례|곳|배|점|급)(?=[은는이가의을를와과에입예이\s.,!?]|$)/g;

// A date may be quoted without the time. Ordinary counts can also be quoted
// without their counter. Never peel digits out of a date, code or percentage.
export function supportedNumbers(value) {
  const tokens = (value.match(number) || []).map(compact);
  const supported = new Set(tokens);
  for (const token of tokens) {
    const date = /^(\d{4}년\d{1,2}월\d{1,2}일)(\d{1,2}:\d{2})?$/.exec(token);
    if (date) {
      supported.add(date[1]);
      if (date[2]) supported.add(date[2]);
    }
    if (/^\d+(개|명)$/.test(token)) supported.add(token.slice(0, -1));
  }
  return supported;
}

function maskLinks(answer, allowedLinks) {
  let valid = true;
  const masked = answer.replace(/https?:\/\/[^\s\[\]<>"'()]+/gi, match => {
    const url = match.replace(/[.,!?。]+$/, '');
    if (!allowedLinks.includes(url)) valid = false;
    return '공식링크' + match.slice(url.length);
  });
  // Also reject unapproved bare hosts, scheme-relative URLs and other schemes.
  if (!valid || /\/\/|[a-z][a-z\d+.-]*:|(?:[\p{L}\d_-]+\.)+(?:[a-z]{2,}\b|한국\b|한국(?=\s|\/|$))|\b(?:\d{1,3}\.){3}\d{1,3}\b/iu.test(masked)) return null;
  return masked;
}

// 원문에서 문장 경계(처음, 문장부호·근거 ID 뒤)에 있는 해당 문장과 끝 문장부호를 지운다. 못 찾으면 null.
function dropSentences(answer, dropped) {
  let text = answer;
  for (const sentence of dropped) {
    const escaped = sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|[.!?。！？\\]\\n]\\s*)${escaped}\\s*[.!?。！？]*\\s*`, 'u');
    if (!pattern.test(text)) return null;
    text = text.replace(pattern, '$1');
  }
  return text.trim();
}

export function verifyAnswer(json, { facts, allowedLinks }) {
  let result;
  try { result = JSON.parse(json); } catch { return null; }
  if (typeof result?.answer !== 'string' || !Array.isArray(result.usedFactIds)) return null;
  const answer = result.answer.trim();
  if (!answer || answer.length > 2400 || forbidden.test(answer) || !/[가-힣]/.test(answer)) return null;
  const masked = maskLinks(answer, allowedLinks);
  if (masked === null || /[\[\]<>]/.test(masked.replace(citation, ''))) return null;
  // label도 공식 자료(특기명 등)이므로 숫자 대조 범위에 포함한다. 예: 'K239포병'.
  const byId = new Map(facts.map(fact => [fact.id, `${fact.label} ${fact.value}`]));
  const used = new Set(result.usedFactIds);
  if (!used.size || used.size !== result.usedFactIds.length || [...used].some(id => !byId.has(id))) return null;
  const seen = new Set();
  // Accept citations immediately before or after their sentence's final punctuation.
  const punctuated = masked.replace(/([.!?。！？])\s*((?:\[f\d+\]\s*)+)/g, '$2$1 ');
  const sentences = punctuated.split(/(?<!\d)\.|\.(?!\d)|[!?。！？\n]+/u).map(s => s.trim()).filter(Boolean);
  if (!sentences.length || sentences.length > 10) return null;
  let uncited = 0, cited = 0;
  const dropped = [];
  for (const sentence of sentences) {
    const ids = [...sentence.matchAll(citation)].map(match => match[1]);
    if (!ids.length) {
      // 근거 없는 문장에 숫자·수량이 있으면 지어낸 값일 수 있으므로 답변 전체를 버린다.
      // '다시 한번', '한 번'은 수량이 아니라 말버릇이므로 세지 않는다.
      const plain = sentence.replace(/(?:다시\s*)?한\s*번/g, '');
      if (/\p{N}/u.test(sentence) || (plain.match(writtenCount) || []).length) return null;
      // 제안형 어미(…세요, …어때요)로 끝나는 문장은 두 개까지 그대로 둔다(예: 비교함에 담아 보세요).
      // 나머지(‘관심이 있으시군요’ 같은 인사·공감, 근거 없는 단정)는 화면에 보이지 않게 뺀다.
      if (/(세요|어때요)$/.test(sentence) && ++uncited <= 2) continue;
      dropped.push(sentence);
      continue;
    }
    cited++;
    if (ids.some(id => !used.has(id))) return null;
    ids.forEach(id => seen.add(id));
    const claim = sentence.replace(citation, '').trim();
    if (!claim || /\p{N}/u.test(claim.replace(/[0-9]/g, ''))) return null;
    const values = ids.map(id => byId.get(id));
    const numbers = new Set(values.flatMap(value => [...supportedNumbers(value)]));
    if ((claim.match(number) || []).some(token => !numbers.has(compact(token)))) return null;
    if ((claim.match(writtenCount) || []).some(token => !values.some(value => compact(value).includes(compact(token))))) return null;
  }
  if (seen.size !== used.size || !cited || sentences.length - dropped.length > 6) return null;
  const kept = dropSentences(answer, dropped);
  return kept && { answer: kept, usedFactIds: [...used], chart: result.chart };
}

export async function requestAnswer(payload, { url = RELAY_URL, fetcher = fetch, timeout = 8000 } = {}) {
  if (!url || !payload.facts.length || payload.question.length > 300) return null;
  const controller = new AbortController();
  let timer;
  try {
    // Race the whole response, including a stalled body after headers arrive.
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, timeout);
    });
    const request = async () => {
      const response = await fetcher(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
        referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal, body: JSON.stringify(payload),
      });
      return response.ok ? verifyAnswer(await response.text(), payload) : null;
    };
    return await Promise.race([request(), deadline]);
  } catch { return null; }
  finally { clearTimeout(timer); }
}
