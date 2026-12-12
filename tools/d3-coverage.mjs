// 일회성 조사 스크립트(병합하지 않음): D2 지원가능 분야의 특기 508개가
// 운영 /api/status(접수현황 D3)에 기록이 있는지 센다. 키는 쓰지 않고 공개 주소만 부른다.
import fs from 'node:fs';

const BASE = 'https://project-mimipa.vercel.app/api/status';
const idx = JSON.parse(fs.readFileSync('data/eligibility/index.json', 'utf8'));
const rep = JSON.parse(fs.readFileSync('data/join-report.json', 'utf8'));
const logs = [];
const log = line => { if (logs.length < 60) logs.push(line); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(position) {
  const url = `${BASE}?${new URLSearchParams(position)}`;
  let last = 'failed';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'mimipa-coverage-check' }, signal: AbortSignal.timeout(60000) });
      const body = await res.json().catch(() => null);
      log(`${position.군} ${position.특기코드} ${res.status} ${body?.reason ?? ''} ${Date.now() - t0}ms`);
      if (res.ok && body?.ok) return { ok: true, rows: body.rows ?? [] };
      last = body?.reason ?? String(res.status);
      if (res.status === 400 || res.status === 503) break;
    } catch (e) { last = e.name; log(`${position.군} ${position.특기코드} ${e.name} ${Date.now() - t0}ms`); }
    await sleep(3000);
  }
  return { ok: false, reason: last };
}

const results = [];
fs.mkdirSync('tools/out', { recursive: true });
for (const [branch, cfg] of Object.entries(idx.branches)) {
  const joined = new Set((rep.branches[branch]?.matches ?? []).map(m => `${m.code}|${m.name}`));
  for (const [code, name] of Object.values(cfg.specialties)) {
    const r = await get({ 군: branch, 특기코드: code, 특기명: name });
    const rounds = [...new Set((r.rows ?? []).map(row => `${row.년도}-${row.회차}`))];
    results.push({
      군: branch, 특기코드: code, 특기명: name, 조건연결: joined.has(`${code}|${name}`),
      ok: r.ok, reason: r.ok ? undefined : r.reason, 기록행수: r.rows?.length ?? 0, 최근회차: rounds,
      모집구분: [...new Set((r.rows ?? []).map(row => row.모집구분).filter(Boolean))],
    });
    if (results.length % 20 === 0) save();
    if (results.length === 10 && results.every(x => !x.ok)) { log('처음 10개가 모두 실패해 멈춤'); save(); process.exit(1); }
    await sleep(150);
  }
}
save();

function save() {
const summary = {};
for (const r of results) {
  const s = summary[r.군] ??= { 연결: { 전체: 0, 기록있음: 0 }, 미연결: { 전체: 0, 기록있음: 0 }, 실패: 0 };
  if (!r.ok) { s.실패++; continue; }
  const g = r.조건연결 ? s.연결 : s.미연결;
  g.전체++; if (r.기록행수 > 0) g.기록있음++;
}
fs.mkdirSync('tools/out', { recursive: true });
fs.writeFileSync('tools/out/d3-coverage.json', JSON.stringify({ checkedAt: new Date().toISOString(), summary, logs, results }, null, 1));
console.log(results.length, JSON.stringify(summary));
}
