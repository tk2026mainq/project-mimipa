import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { matchPositions, normalizeCompare, toggleCompare } from '../js/logic.js';

const positions = JSON.parse(await readFile(new URL('../data/positions.json', import.meta.url)));
const options = JSON.parse(await readFile(new URL('../data/options.json', import.meta.url)));
const ids = positions.map(position => position.id);
const original = JSON.stringify(positions);

assert.equal(matchPositions(positions).length, 8, '조건이 없으면 전체 육군 후보');
const matches = matchPositions(positions, { major: '컴퓨터공학', certificates: ['정보처리기사', '정보처리기사'], interests: ['정보보호'] });
assert.equal(matches[0].position.id, 'army-security');
assert.equal(matches[0].score, 3, '중복 선택으로 점수가 부풀려지지 않음');
assert.deepEqual(matches[0].reasons, ['전공 일치: 컴퓨터공학', '자격·면허 일치: 정보처리기사', '관심 업무 일치: 정보보호']);
assert.equal(matches[1].score, 2);
assert.deepEqual(matchPositions(positions, { major: '기타·해당 없음' }), [], '결과 없음');
assert.equal(matchPositions(positions, { certificates: ['자동차정비기능사'] })[0].position.id, 'army-vehicle');
assert.equal(matchPositions(positions, { interests: ['사진·영상'] })[0].position.id, 'army-media');
assert.equal(matchPositions(positions, { major: '기타·해당 없음', interests: ['화생방'] }).length, 1, '하나 이상의 조건 일치');
assert.deepEqual(matchPositions(positions, { branch: '해군' }), [], '군종 필터');
assert.equal(JSON.stringify(positions), original, '원본 데이터 불변');
assert.deepEqual(matchPositions(positions).map(result => result.position.id), ids, '동점은 데이터 순서 유지');

// 특정 첫 항목에만 담기가 동작했던 회귀를 모든 후보와 모든 쌍으로 검사합니다.
for (const first of ids) {
  for (const second of ids.filter(id => id !== first)) {
    const empty = [];
    const one = toggleCompare(empty, first, ids);
    const two = toggleCompare(one.ids, second, ids);
    assert.equal(one.status, 'added');
    assert.deepEqual(two.ids, [first, second]);
    assert.deepEqual(empty, []);
    assert.deepEqual(one.ids, [first], '입력 배열 불변');
    const removed = toggleCompare(two.ids, first, ids);
    assert.equal(removed.status, 'removed');
    assert.deepEqual(removed.ids, [second]);
  }
}
let compare = [];
for (const id of ids.slice(0, 3)) compare = toggleCompare(compare, id, ids).ids;
assert.equal(toggleCompare(compare, ids[3], ids).status, 'full');
assert.deepEqual(toggleCompare(compare, ids[3], ids).ids, compare);
compare = toggleCompare(compare, ids[1], ids).ids;
assert.deepEqual(toggleCompare(compare, ids[3], ids).ids, [ids[0], ids[2], ids[3]], '제거 후 다른 후보 추가');
assert.equal(toggleCompare(compare, 'unknown', ids).status, 'invalid');
assert.deepEqual(normalizeCompare(JSON.parse(JSON.stringify(compare)), ids), compare, '저장 형식 복원');
assert.deepEqual(normalizeCompare([ids[0], ids[0], 'unknown', null, ...ids], ids), ids.slice(0, 3));
for (const invalid of [null, {}, 'invalid', 3]) assert.deepEqual(normalizeCompare(invalid, ids), []);

const fields = ['id', '군종', '모집구분', '특기명', '분야', '업무설명', '관련전공', '관련자격', '지원요건', '모집시기', '출처URL', '확인일', '검증상태', '비고'];
assert.equal(new Set(ids).size, positions.length, '보직 ID 고유성');
for (const position of positions) {
  assert.deepEqual(Object.keys(position).sort(), [...fields].sort());
  assert.equal(position.군종, '육군');
  assert.equal(position.모집구분, '기술행정병');
  assert.equal(position.지원요건, '확인 필요');
  assert.equal(position.모집시기, '확인 필요');
  assert.equal(position.검증상태, '확인 필요');
  assert.equal(position.확인일, null);
  assert.equal(position.출처URL, 'https://www.mma.go.kr');
  assert.ok(options.관심분야.includes(position.분야));
  assert.ok(position.관련전공.every(value => options.전공.includes(value)));
  assert.ok(position.관련자격.every(value => options.자격면허.includes(value)));
}
console.log('통과: 조건 매칭·근거·정렬, 모든 후보 쌍의 담기·빼기, 3개 제한, 저장 데이터 복원, 초기 데이터 규칙');
