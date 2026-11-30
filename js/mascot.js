// 미미: 화면 위를 오가며 말을 걸고, 누르면 옆에 대화창을 여는 마스코트 에이전트.
// 캐릭터는 이 프로젝트용으로 새로 그린 것이다(둥근 몸통 + 작은 전투모 + 깜빡이는 눈).
import { escape } from './view.js';

const SVG = `<svg viewBox="0 0 64 64" aria-hidden="true" class="mimi-svg">
  <ellipse class="mimi-shadow" cx="32" cy="60" rx="15" ry="3"/>
  <g class="mimi-body-g">
    <rect class="mimi-body" x="11" y="20" width="42" height="36" rx="16"/>
    <path class="mimi-cap" d="M13 26c1-10 9-16 19-16s18 6 19 16z"/>
    <path class="mimi-brim" d="M30 25h26a3 3 0 0 1 0 6H30z"/>
    <circle class="mimi-badge" cx="25" cy="18" r="3"/>
    <g class="mimi-eyes"><ellipse cx="25" cy="38" rx="3" ry="3.6"/><ellipse cx="39" cy="38" rx="3" ry="3.6"/></g>
    <circle class="mimi-cheek" cx="20" cy="45" r="2.6"/><circle class="mimi-cheek" cx="44" cy="45" r="2.6"/>
    <path class="mimi-mouth" d="M28 46q4 3.5 8 0"/>
    <rect class="mimi-foot" x="19" y="53" width="9" height="5" rx="2.5"/><rect class="mimi-foot" x="36" y="53" width="9" height="5" rx="2.5"/>
  </g>
</svg>`;

const SIZE = 80;
const MARGIN = 18;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createMascot({ onOpen }) {
  const root = document.createElement('div');
  root.className = 'mimi';
  root.innerHTML = `<div class="mimi-bubble" role="status" aria-live="polite" hidden><p></p><div class="mimi-actions"></div><button type="button" class="mimi-bubble-close" aria-label="말풍선 닫기">×</button></div>
    <button type="button" class="mimi-button" aria-label="미미 도우미 대화창 열기" aria-expanded="false" aria-controls="assistant-drawer">${SVG}</button>`;
  document.body.append(root);
  const button = root.querySelector('.mimi-button');
  const bubble = root.querySelector('.mimi-bubble');
  const ring = document.createElement('div');
  ring.className = 'mimi-ring';
  ring.hidden = true;
  document.body.append(ring);

  let bubbleTimer, wanderTimer, busy = false, pos = null, target = null;

  function place(x, y, instant = false) {
    const maxX = innerWidth - SIZE - MARGIN, maxY = innerHeight - SIZE - MARGIN;
    pos = { x: Math.max(MARGIN, Math.min(maxX, x)), y: Math.max(MARGIN + 64, Math.min(maxY, y)) };
    root.classList.toggle('instant', instant || reduceMotion());
    root.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    root.classList.toggle('bubble-left', pos.x > innerWidth / 2);
    root.classList.toggle('bubble-below', pos.y < 220);
    root.classList.add('walking');
    clearTimeout(place.timer);
    place.timer = setTimeout(() => root.classList.remove('walking'), 900);
  }
  const corners = () => [
    [innerWidth - SIZE - MARGIN, innerHeight - SIZE - MARGIN],
    [MARGIN, innerHeight - SIZE - MARGIN],
    [innerWidth - SIZE - MARGIN, innerHeight * 0.45],
  ];
  function home(instant = false) { const [x, y] = corners()[0]; place(x, y, instant); }

  function say(text, { actions = [], ms = 6000 } = {}) {
    clearTimeout(bubbleTimer);
    bubble.querySelector('p').textContent = text;
    bubble.querySelector('.mimi-actions').innerHTML = actions.map((a, i) =>
      `<button type="button" class="button ${i ? 'secondary' : 'primary'} mimi-action" data-i="${i}">${escape(a.label)}</button>`).join('');
    bubble._actions = actions;
    bubble.hidden = false;
    root.classList.add('talking');
    setTimeout(() => root.classList.remove('talking'), 1400);
    if (!actions.length && ms) bubbleTimer = setTimeout(hush, ms);
  }
  function hush() { bubble.hidden = true; bubble._actions = []; }

  bubble.addEventListener('click', event => {
    const action = event.target.closest('.mimi-action');
    if (event.target.closest('.mimi-bubble-close')) return hush();
    if (action) { const a = bubble._actions[Number(action.dataset.i)]; hush(); a?.run(); return; }
    onOpen();
  });
  button.addEventListener('click', () => { hush(); clearHighlight(); onOpen(); });

  function clearHighlight() { ring.hidden = true; target = null; }
  function trackRing() {
    if (!target || ring.hidden) return;
    const r = target.getBoundingClientRect();
    Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
  }
  addEventListener('scroll', trackRing, { passive: true });
  addEventListener('resize', () => { trackRing(); if (!busy) home(true); });

  // 대상 요소 옆으로 걸어가 테두리로 강조하고 설명한다.
  async function point(el, text, { actions = [], ms = 0 } = {}) {
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
    await new Promise(r => setTimeout(r, reduceMotion() ? 0 : 450));
    const r = el.getBoundingClientRect();
    const right = r.right + SIZE + MARGIN * 2 < innerWidth;
    place(right ? r.right + 12 : r.left - SIZE - 12, r.top + r.height / 2 - SIZE / 2);
    target = el; ring.hidden = false; trackRing();
    say(text, { actions, ms });
  }

  // 가이드 투어: 단계마다 하이라이트하고 '다음'으로 넘어간다.
  async function tour(steps) {
    stopWander(); busy = true;
    const live = steps.filter(s => document.querySelector(s.selector));
    for (const [i, step] of live.entries()) {
      const next = await new Promise(resolve => point(document.querySelector(step.selector), step.text, {
        actions: [{ label: i === live.length - 1 ? '알겠어요' : '다음', run: () => resolve(true) }, { label: '그만 보기', run: () => resolve(false) }],
      }));
      if (!next) break;
    }
    clearHighlight(); hush(); busy = false; home(); startWander();
  }

  // 한가할 때 정해진 지점(화면 가장자리)만 천천히 오간다. 본문을 가리지 않도록 모서리만 쓴다.
  function startWander() {
    stopWander();
    if (reduceMotion()) return;
    wanderTimer = setInterval(() => {
      if (busy || !bubble.hidden || document.body.classList.contains('drawer-open')) return;
      const spots = corners();
      const [x, y] = spots[Math.floor(Math.random() * spots.length)];
      place(x, y);
    }, 18000);
  }
  function stopWander() { clearInterval(wanderTimer); }

  home(true);
  startWander();
  return {
    say, hush, point, tour, home, clearHighlight,
    setOpen(open) { button.setAttribute('aria-expanded', String(open)); root.classList.toggle('docked', open); if (open) { clearHighlight(); hush(); } },
    get busy() { return busy; },
  };
}
