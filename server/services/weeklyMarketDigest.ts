export interface WeeklyMarketDigestInput {
  reportWeek: string;
  generatedAt: string;
  dataSource: string;
  regime: { label: string; score: number; confidence: string; summary: string };
  indices: Array<{ symbol: string; name: string; price: number; changePct: number; trend: string }>;
  sectors: Array<{ sector: string; etf: string; change1w: number; change1m: number; rank: number }>;
  researchWatchlist: Array<{ ticker: string; company: string; sector: string; price: number; changePct: number; setupScore: number; confidence: string }>;
  catalysts: Array<{ date: string; ticker: string; title: string; importance: string; source: string }>;
  news: Array<{ publishedAt: string; ticker: string; headline: string; source: string; sentiment: string }>;
  warnings: string[];
}
export interface WeeklyMarketDigest { subject: string; html: string; text: string }
const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c] as string));
const pct = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
const price = (value: number): string => Number.isFinite(value)
  ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : 'Unavailable';
const section = (title: string, body: string) => `<h2 style="font-size:15px;color:#dbeafe;margin:26px 0 10px">${title}</h2>${body}`;
const table = (headers: string[], rows: string[][]): string => {
  if (!rows.length) return '<p style="color:#94a3b8">No verified items available for this section.</p>';
  return `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>${headers.map(h => `<th align="left" style="padding:8px;border-bottom:1px solid #334155;color:#94a3b8">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td style="padding:8px;border-bottom:1px solid #1e293b;color:#e2e8f0;vertical-align:top">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
};

/** Source-labelled market research; setup scores are diagnostics, never trade instructions. */
export function buildWeeklyMarketDigest(input: WeeklyMarketDigestInput, unsubscribeUrl: string): WeeklyMarketDigest {
  const dateLabel = new Date(input.generatedAt).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  const subject = `Meridian Weekly Market Brief — ${input.reportWeek}`;
  const indicesRows = input.indices.map(x => [
    `<strong>${escapeHtml(x.symbol)}</strong><br><span style="color:#94a3b8">${escapeHtml(x.name)}</span>`,
    `$${price(x.price)}`, pct(x.changePct), escapeHtml(x.trend),
  ]);
  const sectorRows = input.sectors.map(x => [escapeHtml(x.sector), escapeHtml(x.etf), pct(x.change1w), pct(x.change1m), `#${x.rank}`]);
  const setupRows = input.researchWatchlist.map(x => [
    `<strong>${escapeHtml(x.ticker)}</strong><br><span style="color:#94a3b8">${escapeHtml(x.company)}</span>`,
    escapeHtml(x.sector), `$${price(x.price)}`, pct(x.changePct),
    `${Math.round(x.setupScore)}/100 · ${escapeHtml(x.confidence)}`,
  ]);
  const catalystRows = input.catalysts.map(x => [escapeHtml(x.date), `<strong>${escapeHtml(x.ticker)}</strong>`, escapeHtml(x.title), escapeHtml(x.importance), escapeHtml(x.source)]);
  const newsRows = input.news.map(x => [
    escapeHtml(new Date(x.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })),
    `<strong>${escapeHtml(x.ticker || 'MARKET')}</strong>`, escapeHtml(x.headline), escapeHtml(x.source), escapeHtml(x.sentiment),
  ]);
  const warningHtml = input.warnings.length
    ? `<ul style="padding-left:20px;color:#fbbf24;font-size:12px">${input.warnings.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#080d18;color:#e2e8f0;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:760px;margin:0 auto;padding:28px 18px;background:#0b1220">
    <div style="font-size:11px;letter-spacing:2px;color:#38bdf8;font-weight:bold">MERIDIAN · WEEKLY RESEARCH</div>
    <h1 style="font-size:25px;color:#f8fafc;margin:12px 0 4px">Weekly Market Brief</h1>
    <p style="font-size:12px;color:#94a3b8;margin:0 0 22px">Week ${escapeHtml(input.reportWeek)} · Generated ${escapeHtml(dateLabel)}</p>
    <div style="border:1px solid #334155;background:#111c30;padding:16px">
      <div style="font-size:11px;color:#94a3b8;text-transform:uppercase">Market regime</div>
      <div style="font-size:20px;font-weight:bold;color:#f8fafc;margin-top:5px">${escapeHtml(input.regime.label)}</div>
      <div style="font-size:12px;color:#cbd5e1;margin-top:5px">Regime score ${Math.round(input.regime.score)}/100 · ${escapeHtml(input.regime.confidence)} confidence</div>
      <p style="font-size:13px;line-height:1.6;color:#cbd5e1;margin-bottom:0">${escapeHtml(input.regime.summary)}</p>
    </div>
    ${section('Major market benchmarks', table(['Index','Level','Change','Trend'], indicesRows))}
    ${section('Sector rotation', table(['Sector','ETF','1 week','1 month','Rank'], sectorRows))}
    ${section('Research watchlist', '<p style="font-size:12px;color:#94a3b8">Highest-scoring names in the platform research universe. Scores are screening diagnostics, not forecasts or recommendations.</p>' + table(['Security','Sector','Price','Change','Setup score'], setupRows))}
    ${section('Upcoming catalysts', table(['Date','Ticker','Event','Importance','Source'], catalystRows))}
    ${section('Selected market news', table(['Date','Ticker','Headline','Source','Tone'], newsRows))}
    ${section('Data quality & coverage', `<p style="font-size:12px;color:#cbd5e1">Source status: <strong>${escapeHtml(input.dataSource)}</strong></p>${warningHtml}`)}
    <div style="border-top:1px solid #334155;margin-top:28px;padding-top:16px;font-size:11px;line-height:1.6;color:#94a3b8">
      <p>This briefing is informational research, not investment advice or a recommendation to buy or sell any security. Market data can be delayed, incomplete, simulated or unavailable; verify source and timestamp before relying on it.</p>
      <p><a href="${escapeHtml(unsubscribeUrl)}" style="color:#7dd3fc">Unsubscribe from weekly market updates</a> · <a href="${escapeHtml(unsubscribeUrl)}" style="color:#7dd3fc">Manage email preferences</a></p>
      <p>© Meridian Research Platform</p>
    </div>
  </div></body></html>`;
  const lines = [
    'MERIDIAN — WEEKLY MARKET BRIEF', `Week ${input.reportWeek} · Generated ${dateLabel}`, '',
    `MARKET REGIME: ${input.regime.label} (${Math.round(input.regime.score)}/100, ${input.regime.confidence} confidence)`,
    input.regime.summary, '', 'MAJOR BENCHMARKS',
    ...input.indices.map(x => `${x.symbol}: $${price(x.price)} | ${pct(x.changePct)} | ${x.trend}`),
    '', 'SECTOR ROTATION',
    ...input.sectors.map(x => `${x.sector} (${x.etf}): 1W ${pct(x.change1w)} | 1M ${pct(x.change1m)} | Rank #${x.rank}`),
    '', 'RESEARCH WATCHLIST (DIAGNOSTICS, NOT RECOMMENDATIONS)',
    ...input.researchWatchlist.map(x => `${x.ticker} — ${x.company}: $${price(x.price)}, ${pct(x.changePct)}, score ${Math.round(x.setupScore)}/100`),
    '', 'UPCOMING CATALYSTS',
    ...input.catalysts.map(x => `${x.date} ${x.ticker}: ${x.title} [${x.importance}; ${x.source}]`),
    '', 'SELECTED NEWS',
    ...input.news.map(x => `${x.publishedAt}: ${x.ticker || 'MARKET'} — ${x.headline} (${x.source})`),
    '', `DATA SOURCE: ${input.dataSource}`, ...input.warnings.map(x => `WARNING: ${x}`), '',
    'Informational research only; not investment advice or a recommendation to buy or sell. Data may be delayed, incomplete or simulated.',
    `Unsubscribe: ${unsubscribeUrl}`,
  ];
  return { subject, html, text: lines.join('\n') };
}

export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
