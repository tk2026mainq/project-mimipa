// 일회성 조사 스크립트(병합하지 않음): D2 지원가능 분야의 특기 508개가
// 운영 /api/status(접수현황 D3)에 기록이 있는지 센다. 키는 쓰지 않고 공개 주소만 부른다.
import fs from 'node:fs';

const BASE = 'https://project-mimipa.vercel.app/api/status';
const idx = JSON.parse(fs.readFileSync('data/eligibility/index.json', 'utf8'));
const rep = JSON.parse(fs.readFileSync('data/join-report.json', 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(position) {
  const url = `${BASE}?${new URLSearchParams(position)}`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'mimipa-coverage-check' } });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) return { ok: true, rows: body.rows ?? [] };
      if (res.status === 400 || res.status === 503) return { ok: false, reason: body?.reason ?? res.status };
    } catch {}
    await sleep(2000 * attempt);
  }
  return { ok: false, reason: 'failed' };
}

const results = [];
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
    await sleep(200);
  }
}

const summary = {};
for (const r of results) {
  const s = summary[r.군] ??= { 연결: { 전체: 0, 기록있음: 0 }, 미연결: { 전체: 0, 기록있음: 0 }, 실패: 0 };
  if (!r.ok) { s.실패++; continue; }
  const g = r.조건연결 ? s.연결 : s.미연결;
  g.전체++; if (r.기록행수 > 0) g.기록있음++;
}
fs.mkdirSync('tools/out', { recursive: true });
fs.writeFileSync('tools/out/d3-coverage.json', JSON.stringify({ checkedAt: new Date().toISOString(), summary, results }, null, 1));
console.log(JSON.stringify(summary, null, 1));
