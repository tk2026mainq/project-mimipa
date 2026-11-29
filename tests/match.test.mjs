import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { matchPositions, blendSimilarity, similarityBucket, cosineSimilarity, normalizeCompare, toggleCompare } from '../js/logic.js';
import { createSimilarityClient } from '../js/ai.js';
import { createDescriptionScorer } from '../js/embeddings.js';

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

// 네트워크 없이 유사도를 주입합니다. AI는 기존 필터와 일치 개수를 바꾸지 않습니다.
const rules = matchPositions(positions, { major: '컴퓨터공학', interests: ['정보보호'] });
const rulesSnapshot = JSON.stringify(rules);
const mockScores = { 'army-information': 1, 'army-security': -1, 'army-vehicle': 1 };
const blended = blendSimilarity(rules, mockScores);
assert.deepEqual(blended.map(result => result.position.id), ['army-security', 'army-information'], 'AI 최대 점수도 규칙 일치 1개 차이를 뒤집지 못함');
assert.deepEqual(blended.map(result => result.score), rules.map(result => result.score), '규칙 점수 유지');
assert.deepEqual(blended[0].reasons, [...rules[0].reasons, 'AI 설명 유사도: 낮음']);
assert.ok(blended[1].reasons.includes('AI 설명 유사도: 높음'));
assert.equal(JSON.stringify(rules), rulesSnapshot, '순서와 근거를 포함한 입력 결과 불변');
assert.deepEqual(mockScores, { 'army-information': 1, 'army-security': -1, 'army-vehicle': 1 }, '점수 입력 불변');
assert.deepEqual(blendSimilarity(matchPositions(positions, { branch: '해군' }), mockScores), [], 'AI가 군종 필터를 우회하지 않음');
assert.deepEqual(blendSimilarity(matchPositions(positions, { major: '기타·해당 없음' }), mockScores), [], '규칙 결과가 비면 AI도 빈 결과');

const tiedRules = matchPositions(positions, { major: '컴퓨터공학' });
const tieAdjusted = blendSimilarity(tiedRules, { 'army-information': 0.74, 'army-security': 0.86 });
assert.deepEqual(tieAdjusted.map(result => result.position.id), ['army-security', 'army-information'], '같은 일치 개수에서는 AI로 정렬');
const allRules = matchPositions(positions, { workText: '컴퓨터로 문제를 해결하는 일' });
assert.equal(allRules.length, positions.length, '자유 입력만 있으면 전체 후보가 대상');
assert.equal(blendSimilarity(allRules, { 'army-media': 0.9 })[0].position.id, 'army-media', '선택 조건이 없으면 AI로 순서 조정');
assert.deepEqual(blendSimilarity(allRules, Object.fromEntries(ids.map(id => [id, 0.8]))).map(result => result.position.id), ids, 'AI까지 동점이면 원래 순서');
for (const unavailable of [undefined, null, {}, { unknown: 1 }]) {
  assert.deepEqual(blendSimilarity(rules, unavailable), rules, '점수 없이 기존 결과로 대체');
}
for (const invalid of [undefined, null, NaN, Infinity, -Infinity, '0.9', {}, 1.1, -1.1]) {
  assert.equal(similarityBucket(invalid), null, '유효하지 않은 점수를 낮음으로 표시하지 않음');
  assert.deepEqual(blendSimilarity(rules, Object.fromEntries(ids.map(id => [id, invalid]))), rules);
}
for (const [value, expected] of [[-1, '낮음'], [0, '낮음'], [0.7499, '낮음'], [0.75, '보통'], [0.8499, '보통'], [0.85, '높음'], [1, '높음']]) {
  assert.equal(similarityBucket(value), expected, `구간 경계 ${value}`);
}
assert.ok(blended.every(result => result.reasons.every(reason => !reason.includes('%'))), '정밀한 확률로 표시하지 않음');
assert.equal(cosineSimilarity([3, 4], [6, 8]), 1, '벡터 크기와 무관한 코사인');
assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
assert.ok(Math.abs(cosineSimilarity(new Float32Array([1, 1]), new Float32Array([1, 0])) - Math.SQRT1_2) < 1e-7);
for (const [left, right] of [[[], []], [[0, 0], [1, 1]], [[1], [1, 2]], [[NaN], [1]], [[1], [Infinity]], [null, [1]]]) {
  assert.equal(cosineSimilarity(left, right), null, '불완전한 임베딩 거부');
}

const embeddingCalls = [];
const scorer = createDescriptionScorer(async (text, config) => {
  embeddingCalls.push(text);
  assert.deepEqual(config, { pooling: 'mean', normalize: true });
  return { data: new Float32Array(text.startsWith('query: ') ? [1, 0] : [0, 1]) };
});
const embeddingScores = await scorer('  컴퓨터 업무  ', positions);
assert.equal(embeddingCalls[0], 'query: 컴퓨터 업무', '한국어 검색 문장에도 query 접두사');
assert.equal(embeddingCalls[1], `passage: ${positions[0].특기명}. ${positions[0].분야}. ${positions[0].업무설명}`, '보직명·분야·설명과 passage 접두사');
assert.deepEqual(embeddingScores, Object.fromEntries(ids.map(id => [id, 0])), '등록된 각 보직의 코사인 계산');
assert.equal(embeddingCalls.length, 1 + positions.length);
await scorer('차량 정비 업무', positions);
assert.equal(embeddingCalls.length, 2 + positions.length, '문장만 바꾸면 모든 보직 임베딩 재사용');
const changedPositions = positions.map((position, index) => index === 0 ? { ...position, 업무설명: '변경된 업무 설명' } : position);
await scorer('촬영 업무', changedPositions);
assert.equal(embeddingCalls.length, 4 + positions.length, '설명이 바뀐 보직만 다시 임베딩');
assert.equal(JSON.stringify(positions), original, '임베딩 계산도 원본 데이터 불변');
const invalidScorer = createDescriptionScorer(async () => ({ data: new Float32Array([0, 0]) }));
await assert.rejects(invalidScorer('컴퓨터 업무', positions), '유효하지 않은 모델 출력은 실패 처리');

// 가짜 Worker로 지연 로딩·재사용·취소·오류·시간 초과를 검사합니다. CDN 요청은 없습니다.
const workers = [];
const createWorker = () => {
  const worker = {
    terminated: false,
    postMessage(message) { this.message = message; },
    terminate() { this.terminated = true; },
    reply(data) { this.onmessage({ data: { id: this.message.id, ...data } }); }
  };
  workers.push(worker);
  return worker;
};
const client = createSimilarityClient({ createWorker });
assert.equal(workers.length, 0, '클라이언트 생성 시 Worker 없음');
assert.deepEqual(await client.score('   ', positions), {});
assert.deepEqual(await client.score('컴퓨터 업무', []), {});
assert.equal(workers.length, 0, '빈 입력이나 빈 후보이면 모델 로딩 없음');
let stage;
const firstScoring = client.score('컴퓨터 업무', positions, value => { stage = value; });
workers[0].reply({ type: 'progress', stage: 'computing' });
assert.equal(stage, 'computing');
workers[0].reply({ type: 'result', scores: mockScores });
assert.deepEqual(await firstScoring, mockScores);
const secondScoring = client.score('차량 정비 업무', positions);
assert.equal(workers.length, 1, '성공 후 Worker와 모델·보직 캐시 재사용');
const secondRejected = assert.rejects(secondScoring);
client.cancel();
await secondRejected;
assert.ok(workers[0].terminated, '취소 시 실행과 다운로드 중단');
const retryScoring = client.score('촬영 업무', positions);
workers[0].reply({ type: 'result', scores: { stale: 1 } });
workers[0].onerror({ preventDefault() {} });
workers[0].onmessageerror();
workers[1].reply({ type: 'result', scores: { 'army-media': 0.9 } });
assert.deepEqual(await retryScoring, { 'army-media': 0.9 }, '이전 작업의 늦은 응답·오류 무시');
for (const errorType of ['message', 'worker']) {
  const failing = client.score('컴퓨터 업무', positions);
  const rejected = assert.rejects(failing);
  const worker = workers.at(-1);
  if (errorType === 'message') worker.reply({ type: 'error' });
  else worker.onerror({ preventDefault() {} });
  await rejected;
  assert.ok(worker.terminated, '실패 후 재시도 가능한 상태로 정리');
}
const timedClient = createSimilarityClient({ createWorker, timeoutMs: 5 });
await assert.rejects(timedClient.score('컴퓨터 업무', positions));
assert.ok(workers.at(-1).terminated, '시간 초과 시 작업 종료');
const unsupportedClient = createSimilarityClient({ createWorker: () => { throw new Error('Worker unavailable'); } });
await assert.rejects(unsupportedClient.score('컴퓨터 업무', positions), 'Worker 미지원도 대체 결과로 이어질 수 있음');
client.cancel();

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
console.log('통과: 조건 매칭·AI 보조 정렬·유사도 구간·코사인·임베딩 캐시, AI 지연 로딩·재시도·취소·시간 초과, 모든 후보 쌍의 담기·빼기, 3개 제한, 저장 데이터 복원, 초기 데이터 규칙 (네트워크 없음)');
