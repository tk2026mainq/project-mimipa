import { escape } from './view.js';

// The pattern fixes the title, compatible rows and their order. The model can
// request a subset, but cannot supply display strings, dimensions or values.
export function buildChart({ facts, chart }, choice) {
  if (!chart?.factIds.length || !['bar', 'range', 'timeline', 'list'].includes(chart.type)) return null;
  const ids = choice?.factIds;
  const valid = choice?.type === chart.type && Array.isArray(ids) && ids.length &&
    ids.every(id => chart.factIds.includes(id)) && new Set(ids).size === ids.length &&
    (chart.type !== 'list' || ids.length === 2);
  const selected = new Set(valid ? ids : chart.factIds);
  const rows = [];
  for (const fact of facts.filter(f => chart.factIds.includes(f.id) && selected.has(f.id))) {
    const row = { label: fact.label, value: fact.value };
    if (chart.type === 'bar') {
      if (!/^\d+개$/.test(fact.value)) continue;
      row.count = parseInt(fact.value, 10);
      if (!Number.isSafeInteger(row.count)) continue;
    }
    if (chart.type === 'range') {
      const pair = /^최저 (\d+(?:\.\d+)?) · 최고 (\d+(?:\.\d+)?)$/.exec(fact.value);
      if (!pair) continue;
      row.min = Number(pair[1]);
      row.max = Number(pair[2]);
      if (!Number.isFinite(row.max) || row.min > row.max) continue;
    }
    rows.push(row);
  }
  if (!rows.length || (chart.type === 'list' && rows.length !== 2)) return null;
  return { type: chart.type, title: chart.title, rows };
}

export function renderChart(chart) {
  if (!chart) return '';
  const { type, title, rows } = chart;
  const caption = escape(title);
  if (type === 'list') return `<figure class="advice-chart"><table><caption>${caption}</caption>
    <thead><tr>${rows.map(r => `<th scope="col">${escape(r.label)}</th>`).join('')}</tr></thead>
    <tbody><tr>${rows.map(r => `<td>${escape(r.value)}</td>`).join('')}</tr></tbody></table></figure>`;

  const max = Math.max(1, ...rows.map(row => row.count || 0));
  const marks = rows.map((row, i) => {
    const y = 22 + i * 56;
    const label = `${escape(row.label)} · ${escape(row.value)}`;
    if (type === 'timeline') {
      return `<circle cx="9" cy="${y - 4}" r="5"/><text x="25" y="${y}">${label}</text>`;
    }
    const scale = type === 'bar' ? max : row.max || 1;
    const left = type === 'bar' ? 0 : 320 * row.min / scale;
    const right = type === 'bar' ? 320 * row.count / scale : 320 * row.max / scale;
    return `<text x="8" y="${y}">${label}</text>
      <path class="chart-track" d="M8 ${y + 14}h320"/>
      <path class="chart-mark" d="M${8 + left} ${y + 14}H${8 + right}"/>`;
  }).join('');
  const height = rows.length * 56;
  const desc = { bar: '막대 길이는 연결된 군사특기 수에 비례합니다.', range: '항목마다 0부터 해당 최고값까지의 축에 최저·최고 구간을 표시합니다.',
    timeline: '자료의 단계 순서입니다. 점 사이 간격은 기간을 나타내지 않습니다.' }[type];
  return `<figure class="advice-chart"><figcaption>${caption}</figcaption>
    <svg role="img" aria-label="${caption}" viewBox="0 0 360 ${height}" width="360" height="${height}">
      <title>${caption}</title><desc>${desc} ${escape(rows.map(r => r.label + ' ' + r.value).join(', '))}</desc>
      ${type === 'timeline' ? `<path class="chart-track" d="M9 18v${height - 56}"/>` : ''}${marks}
    </svg><details><summary>표로 보기</summary><table><caption class="sr-only">${caption}</caption>
    <thead><tr><th scope="col">항목</th><th scope="col">자료 값</th></tr></thead><tbody>
    ${rows.map(row => `<tr><th scope="row">${escape(row.label)}</th><td>${escape(row.value)}</td></tr>`).join('')}
    </tbody></table></details></figure>`;
}
