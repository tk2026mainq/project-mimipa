// 미미 대화 기록 리포트: 미미 답변이 검사에 걸렸거나 실패했을 때(자동), 또는 사용자가 '이 대화 보내기'를 눌렀을 때
// 그 한 차례(질문·미미의 원래 답·뺀 문장과 이유·부른 도구)를 의견 보내기와 같은 비공개 저장소에 이슈로 남긴다.
// 프로필 내용·앞 대화·IP는 보내지 않는다. 받는 곳이 설정되지 않았으면(/api/feedback enabled=false) 아무것도 하지 않는다.
import { FEEDBACK_URL, collectContext } from './feedback.js';
import { escape } from './view.js';

// 한 탭에서 자동으로 보내는 기록 수 상한(서버에도 IP당·시간당 상한이 따로 있다).
export const AUTO_LIMIT = 3;
const clip = (text, max) => [...String(text ?? '')].slice(0, max).join('');
const TOOL_NAMES = new Set(['search_specialties', 'get_specialty_details', 'find_specialties_by_qualification', 'my_profile', 'official_guide']);

// 자동으로 남길 차례인지: 통째로 걸렸거나, 일부 문장이 빠졌거나, 중계가 실패했을 때. 오프라인·취소는 남기지 않는다.
export function shouldAutoReport(trace) {
  if (!trace) return false;
  if (trace.outcome === 'filtered') return true;
  if (trace.outcome === 'answer') return trace.drops.length > 0;
  if (trace.outcome === 'timeout') return true;
  return trace.outcome === 'error' && trace.status !== 'network' && trace.status !== undefined;
}

// 서버(relay/feedback.mjs의 mimiIssue)가 받는 모양으로 만든다.
export function buildMimiReport({ question, trace, shown = '', trigger = 'auto', note = '', context = {} }) {
  const outcome = ['answer', 'filtered', 'error', 'timeout'].includes(trace?.outcome) ? trace.outcome : 'error';
  return {
    mode: 'mimi', trigger, outcome,
    question: clip(question, 300),
    status: trace?.status ?? '',
    rounds: Number.isInteger(trace?.rounds) ? Math.min(trace.rounds, 10) : 0,
    retried: trace?.retried === true,
    calls: (trace?.calls ?? []).map(call => call?.name).filter(name => TOOL_NAMES.has(name)).slice(0, 12),
    drops: (trace?.drops ?? []).slice(0, 20).map(d => ({ reason: d.reason, sentence: clip(d.sentence, 500) })),
    raw: clip(trace?.raw, 4000),
    shown: clip(shown, 3000),
    ...(note.trim() ? { note: clip(note.trim(), 500) } : {}),
    context,
  };
}

export function createMimiReporter({ request = (...args) => fetch(...args), win = typeof window === 'undefined' ? null : window } = {}) {
  let enabled;
  let autoSent = 0;
  const isEnabled = () => enabled ??= request(FEEDBACK_URL, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null)).then(data => data?.enabled === true).catch(() => false);
  async function send(report) {
    if (!(await isEnabled())) return { ok: false, status: 503 };
    try {
      const response = await request(FEEDBACK_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ ...report, context: win ? collectContext(win) : {} }),
      });
      return { ok: response.ok, status: response.status };
    } catch { return { ok: false, status: 0 }; }
  }
  return {
    isEnabled,
    // 자동 기록: 조건에 맞을 때만, 탭당 AUTO_LIMIT번까지. 실패해도 화면에는 아무것도 띄우지 않는다.
    auto({ question, trace, shown }) {
      if (!shouldAutoReport(trace) || autoSent >= AUTO_LIMIT) return null;
      autoSent += 1;
      return send(buildMimiReport({ question, trace, shown, trigger: 'auto' }));
    },
    // 사용자가 직접 보냄.
    user({ question, trace, shown, note }) {
      return send(buildMimiReport({ question, trace, shown, trigger: 'user', note }));
    },
  };
}

// '이 대화 보내기'를 누르면 바로 보내지 않고, 보낼 내용을 보여 주는 확인 단계를 먼저 띄운다.
export const NOTE_MAX = 500;
export function reportConfirmHtml({ question, shown = '', trace }) {
  const answer = clip(shown || '(화면에 보인 미미 답이 없어요. 정해진 방식으로 넘어간 경우예요.)', 160);
  const more = [...String(shown)].length > 160 ? '…' : '';
  const drops = trace?.drops?.length ?? 0;
  return `<form class="report-confirm" data-report-form aria-label="이 대화 보내기 확인">
    <p class="report-confirm-title"><strong>이 대화를 보낼까요?</strong></p>
    <p class="hint">미미 답을 고치는 데만 써요. 비공개 저장소에 저장되고, 프로필·앞 대화·IP는 보내지 않아요.</p>
    <dl class="report-confirm-list">
      <dt>질문</dt><dd>${escape(clip(question, 160))}</dd>
      <dt>미미 답</dt><dd>${escape(answer)}${more}</dd>
      <dt>함께 가는 것</dt><dd>미미의 원래 답${drops ? `, 검사에서 뺀 문장 ${drops}개와 이유` : ''}, 기기 종류·화면 크기·브라우저, 사이트 버전</dd>
    </dl>
    <label class="report-confirm-note"><span>무엇이 이상했나요? <small class="report-optional">(선택)</small></span>
      <textarea data-report-note maxlength="${NOTE_MAX}" rows="2" placeholder="예: 날짜가 빠졌어요, 문장이 어색해요"></textarea></label>
    <div class="report-confirm-actions">
      <button type="submit" class="button primary" data-report-send>보내기</button>
      <button type="button" class="button secondary" data-report-cancel>취소</button>
    </div>
    <p class="hint" role="status" data-report-status></p>
  </form>`;
}
