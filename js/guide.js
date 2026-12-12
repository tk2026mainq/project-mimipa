// 입대 안내 탭: 군대 가는 과정, 특기의 뜻, 언제 무엇을 하는지 쉬운 말로 설명한다.
// - 모든 설명 끝에 병무청 공식 안내 링크를 단다. 세부 기준은 해마다·군마다 달라지므로 숫자는 '예시'로만 쓰고 원문 확인을 권한다.
// - 목차는 주소(#/...)로 화면을 바꾸는 구조라 앵커 링크 대신 버튼(data-jump)으로 스크롤한다.
// - 합격 가능성 예측, 지원율 해석, 자격 판정은 넣지 않는다(docs/00 6장).
import { escape, link, URLS } from './view.js';

export const GUIDE_LINKS = {
  checkup: ['https://www.mma.go.kr/gwangju/contents.do?mc=usr0000167', '병무청 병역판정검사 안내'],
  physical: ['https://www.mma.go.kr/contents.do?mc=mma0001994', '병무청 신체등급 판정기준'],
  procedure: ['https://www.mma.go.kr/contents.do?mc=mma0000386', '병무청 모집안내·지원절차 (육군 기술행정병 예시)'],
  plan: [URLS.plan, '병무청 이달의 모집계획'],
  requirements: [URLS.requirements, '병무청 지원요건 검색'],
  duties: ['https://mma.go.kr/conscription/recruit_service/procedure/army/S_board_text.do?gun_gbcd=1&mojip_gbcd=1', '병무청 군사특기임무 및 설명'],
  scoring: ['https://www.mma.go.kr/contents.do?mc=mma0000387', '병무청 평가요소 및 배점기준'],
  apply: ['https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22041', '병무청 군지원(지원서 접수)'],
};

const ref = key => `<p class="guide-ref">${link(...GUIDE_LINKS[key])}</p>`;

const STEPS = [
  ['병역판정검사', '보통 19세가 되는 해에 받아요. 몸과 마음 상태를 검사해 신체등급(1~7급)을 정하고, 이 등급으로 현역·보충역 등 병역 처분이 나뉘어요.', 'checkup'],
  ['입대 방법 고르기', '정해진 날짜에 입영하는 방법도 있고, 원하는 특기를 골라 지원하는 <strong>모집병</strong>도 있어요. 미미파는 모집병 특기를 고를 때 돕는 서비스예요.', 'procedure'],
  ['모집계획 보고 특기 고르기', '병무청이 달마다 군별 모집 일정과 특기를 공지해요. 특기마다 필요한 전공·자격, 신체 조건, 면접 여부가 달라요.', 'plan'],
  ['지원서 접수', '병무청 누리집에서 접수해요. 예를 들어 2026년 육군 기술행정병은 1~3지망까지 특기를 골라 지원했어요. 동시에 지원할 수 있는 모집구분은 정해져 있어요.', 'apply'],
  ['1차 발표 · 서류 · 면접 · 신체검사', '자격·전공 등 평가 기준으로 1차 선발을 하고, 필요하면 증빙 서류를 내요. 면접이나 신체검사가 있는 특기도 있어요.', 'procedure'],
  ['최종 발표 · 입영', '최종 선발되면 입영 통지를 받아요. 입영은 접수한 달로부터 몇 달 뒤예요(2026년 육군 기술행정병 예: 약 3개월 뒤). 기초 훈련을 마친 뒤 부대에 배치돼요.', 'procedure'],
];

const TERMS = [
  ['군사특기(특기)', '군에서 맡는 업무 분야예요. 예: 정보보호병, 조리병, 운전병. 특기마다 하는 일과 지원 조건이 달라요.', 'duties'],
  ['모집병', '특기를 직접 골라 지원해서 선발되면 입영하는 방식이에요.', 'procedure'],
  ['모집구분', '모집병을 묶는 큰 분류예요. 예: 육군 기술행정병, 전문특기병, 어학병. 모집구분마다 절차와 동시 지원 가능 여부가 달라요.', 'procedure'],
  ['회차', '같은 해 안에서 몇 번째 모집인지 나타내요. 회차마다 접수 기간과 입영 시기가 따로 있어요.', 'plan'],
  ['신체등급', '병역판정검사로 정해지는 1~7급 등급이에요. 현역 입영 대상인지, 특기 신체 조건에 맞는지 볼 때 쓰여요.', 'physical'],
  ['지원요건 · 배점', '특기별로 필요한 전공·자격·면허와 평가 점수 기준이에요. 미미파는 점수를 계산하거나 합격 가능성을 예측하지 않아요.', 'scoring'],
];

const WHEN = [
  ['입영하고 싶은 시기를 먼저 정해요', '입영은 접수 몇 달 뒤라, 원하는 입영 시기보다 몇 달 앞서 접수 일정을 봐야 해요. 학기·졸업·자격증 시험 일정과 겹치는지도 같이 봐요.', 'plan'],
  ['접수 전에 자격증·전공 서류를 챙겨요', '자격증이나 전공이 점수와 지원 조건에 쓰일 수 있어요. 언제까지 취득한 것을 인정하는지는 모집 공고에서 확인해요.', 'scoring'],
  ['접수 기간 안에 지원해요', '접수 기간에는 지원과 취소가 자유롭지만, 접수가 끝난 뒤 1차 발표 전까지는 취소할 수 없는 등 시기별 규칙이 있어요.', 'procedure'],
  ['발표 뒤 서류 기한을 지켜요', '1차 합격 뒤 증빙 서류를 정해진 날까지 내지 않으면 선발에서 빠질 수 있어요.', 'procedure'],
];

const WHY = [
  '군 생활 동안 매일 하는 일이 특기에 따라 정해져요.',
  '전공이나 자격증과 이어지는 특기를 고르면 배운 것을 살릴 수 있어요.',
  '특기마다 지원 조건, 접수 일정, 신체 조건이 달라서 미리 알아 두면 원하는 시기에 지원하기 쉬워요.',
];

export function renderGuide() {
  return `<section class="page-heading"><span class="eyebrow">처음이라면 여기부터</span><h1>입대 안내</h1>
    <p>군대에 가는 과정과 ‘특기’가 무엇인지, 언제 무엇을 하면 되는지 쉬운 말로 정리했어요. 세부 기준은 해마다·군마다 달라지니, 각 설명 아래 병무청 공식 안내에서 꼭 다시 확인해 주세요.</p></section>
    <nav class="guide-toc" aria-label="이 페이지 목차">${[['guide-steps', '입대 과정'], ['guide-terms', '용어 풀이'], ['guide-when', '언제 무엇을'], ['guide-why', '특기가 왜 중요할까'], ['guide-mimipa', '미미파로 하는 법']].map(([id, label]) => `<button type="button" class="chip" data-jump="${id}">${label}</button>`).join('')}</nav>
    <section class="guide-section" aria-labelledby="guide-steps"><h2 id="guide-steps" tabindex="-1">입대 과정 한눈에 보기</h2>
      <ol class="guide-steps">${STEPS.map(([title, text, key]) => `<li><h3>${escape(title)}</h3><p>${text}</p>${ref(key)}</li>`).join('')}</ol></section>
    <section class="guide-section" aria-labelledby="guide-terms"><h2 id="guide-terms" tabindex="-1">자주 나오는 용어</h2>
      <dl class="guide-terms">${TERMS.map(([term, text, key]) => `<div><dt>${escape(term)}</dt><dd><p>${escape(text)}</p>${ref(key)}</dd></div>`).join('')}</dl></section>
    <section class="guide-section" aria-labelledby="guide-when"><h2 id="guide-when" tabindex="-1">언제 무엇을 하면 될까요</h2>
      <ol class="guide-when">${WHEN.map(([title, text, key]) => `<li><h3>${escape(title)}</h3><p>${escape(text)}</p>${ref(key)}</li>`).join('')}</ol></section>
    <section class="guide-section" aria-labelledby="guide-why"><h2 id="guide-why" tabindex="-1">특기 선택이 왜 중요할까요</h2>
      <ul class="guide-why">${WHY.map(text => `<li>${escape(text)}</li>`).join('')}</ul>${ref('duties')}</section>
    <section class="guide-section panel guide-mimipa" aria-labelledby="guide-mimipa"><h2 id="guide-mimipa" tabindex="-1">미미파로 특기 고르기</h2>
      <ol><li><a href="#/profile">내 프로필</a>에 전공·자격증·면허를 담아요.</li><li><a href="#/search">특기 찾기</a>에서 관심 있는 군을 고르고 연결된 특기를 찾아요.</li><li><a href="#/candidates">후보 목록</a>에서 모집 조건과 일정을 보고 비교함에 담아요.</li><li><a href="#/compare">비교함</a>에서 나란히 본 뒤, 병무청에서 지원해요.</li></ol>
      <p class="hint">미미파는 병무청 공공데이터를 보여 줄 뿐, 지원 자격을 판정하거나 합격 가능성·지원율을 해석하지 않아요. 지원 전에는 반드시 병무청 모집 공고를 확인해 주세요.</p></section>`;
}
