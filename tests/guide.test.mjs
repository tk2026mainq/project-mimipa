import test from 'node:test';
import assert from 'node:assert/strict';
import { renderGuide, GUIDE_LINKS } from '../js/guide.js';

test('입대 안내는 병무청 공식 주소만 링크하고 새 창으로 연다', () => {
  for (const [url] of Object.values(GUIDE_LINKS)) assert.match(new URL(url).hostname, /(^|\.)mma\.go\.kr$/);
  const html = renderGuide();
  const external = [...html.matchAll(/href="(https:[^"]+)"/g)].map(m => m[1]);
  assert.ok(external.length >= 10);
  for (const url of external) assert.match(new URL(url.replaceAll('&amp;', '&')).hostname, /(^|\.)mma\.go\.kr$/);
  assert.ok(!/href="#guide-/.test(html), '목차는 주소를 바꾸지 않는 버튼이어야 한다');
});

test('입대 안내는 합격 예측이나 지원율 해석을 하지 않는다고 밝힌다', () => {
  const html = renderGuide();
  assert.match(html, /합격 가능성·지원율을 해석하지 않아요/);
  assert.doesNotMatch(html, /합격할|붙을 확률|유리해요|경쟁률이 낮/);
});

test('시작 화면 아래 안내도 공식 링크만 쓰고, 입대 안내 탭으로 이어진다', async () => {
  const { guideIntro } = await import('../js/guide.js');
  const html = guideIntro();
  assert.match(html, /href="#\/guide"/);
  const external = [...html.matchAll(/href="(https:[^"]+)"/g)].map(m => m[1]);
  assert.ok(external.length >= 6);
  for (const url of external) assert.match(new URL(url.replaceAll('&amp;', '&')).hostname, /(^|\.)mma\.go\.kr$/);
  assert.doesNotMatch(html, /합격할|붙을 확률|유리해요|경쟁률이 낮/);
});
