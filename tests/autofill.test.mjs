import test from 'node:test';
import assert from 'node:assert/strict';
import { mentionedNames } from '../js/advice.js';

const names = [
  { type: '전공', name: '컴퓨터공학' }, { type: '전공', name: '공학' }, { type: '전공', name: '전기' },
  { type: '전공', name: '전기공학' }, { type: '자격', name: '정보처리기사' }, { type: '전공', name: '화학' },
];
test('질문 속 공식 이름을 낱말 경계로만 찾고, 긴 이름 안의 짧은 이름은 뺀다', () => {
  assert.deepEqual(mentionedNames('나 컴퓨터공학 전공인데 정보처리기사도 있어', names).map(n => n.name), ['컴퓨터공학', '정보처리기사']);
  assert.deepEqual(mentionedNames('전기공학과 다녀요', names).map(n => n.name), ['전기공학']);
  assert.deepEqual(mentionedNames('화학과예요', names).map(n => n.name), ['화학']);
  assert.deepEqual(mentionedNames('생화학 좋아요', names), []);
  assert.deepEqual(mentionedNames('면접 있어?', names), []);
});

import { keywordPattern } from '../js/advice.js';
test('분명한 핵심어는 모델 없이 바로 유형을 고르고, 애매하면 넘긴다', () => {
  assert.equal(keywordPattern('육군 정보보호병 면접 있어?'), 'P05');
  assert.equal(keywordPattern('공군 AI·데이터개발병은 언제 접수해?'), 'P07');
  assert.equal(keywordPattern('정보보호병 키 제한 있어?'), 'P03');
  assert.equal(keywordPattern('컴퓨터공학 전공으로 어떤 특기에 지원할 수 있어?'), 'P01');
  // 특기 이름 대신 자격증 이름만 쓰거나 '갈 수 있는 특기'처럼 물어도 P01
  assert.equal(keywordPattern('해군에서 정보처리기사로 갈 수 있는 특기 알려줘'), 'P01');
  assert.equal(keywordPattern('정보처리기사 있으면 지원 가능한 특기 뭐 있어?'), 'P01');
  assert.equal(keywordPattern('내가 갈 수 있는 보직 추천해줘'), 'P01');
  // 특기에 '연결된 전공·자격'을 묻는 질문은 P01로 잘못 보내지 않는다(예시 문장 그대로)
  assert.equal(keywordPattern('공군 AI·데이터개발병에 연결된 전공과 자격증은 뭐야?'), 'P02');
  assert.equal(keywordPattern('면접 일정이 언제야?'), null);
  assert.equal(keywordPattern('안녕'), null);
});

import { PATTERNS } from '../js/advice.js';
test('핵심어 규칙은 앱의 예시 문장을 다른 유형으로 보내지 않는다', () => {
  for (const { id, examples } of PATTERNS) {
    for (const example of examples) {
      const quick = keywordPattern(example);
      assert(quick === null || quick === id, `${example} → ${quick} (기대 ${id})`);
    }
  }
});
