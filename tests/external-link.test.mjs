import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { link, aboutDuty } from '../js/view.js';

test('새 창 링크는 글자 (새 창) 대신 아이콘을 쓰고, 화면 읽기용 안내는 남긴다', () => {
  for (const html of [link('https://www.mma.go.kr', '병무청'), aboutDuty({ 군: '육군', 특기명: '보병' }), readFileSync(new URL('../index.html', import.meta.url), 'utf8')]) {
    assert.doesNotMatch(html.replace(/<span class="sr-only">[^<]*<\/span>/g, ''), /\(새 ?창\)/);
    assert.match(html, /<svg class="ext-icon" aria-hidden="true"/);
    assert.match(html, /<span class="sr-only">\(새 창에서 열림\)<\/span>/);
  }
});
