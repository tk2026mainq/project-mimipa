// 인증키를 출력하지 않고 API 응답을 확인하는 점검 스크립트
import { readFileSync } from 'node:fs';
const key = readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^DATA_GO_KR_KEY=(.*)$/m)?.[1].trim();
if (!key) throw new Error('.env에 DATA_GO_KR_KEY가 없습니다');
const urls = process.argv.slice(2);
for (const u of urls) {
  const url = `${u}${u.includes('?') ? '&' : '?'}serviceKey=${encodeURIComponent(key)}&pageNo=1&numOfRows=3`;
  try {
    const r = await fetch(url);
    const t = (await r.text()).replaceAll(key, '***').replaceAll(encodeURIComponent(key), '***');
    console.log('==', u, r.status, r.headers.get('access-control-allow-origin'));
    console.log(t.slice(0, 1500));
  } catch (e) { console.log('==', u, 'ERR', e.message); }
}
