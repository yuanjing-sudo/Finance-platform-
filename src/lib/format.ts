export function fmtPrice(val: number | undefined | null): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '—';
  return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtUsd(val: number | undefined | null, decimals = 0): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '—';
  const sign = val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

export function fmtSignedPct(val: number | undefined | null, decimals = 2): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

export function fmtCap(billions: number): string {
  if (billions >= 1000) return `$${(billions / 1000).toFixed(2)}T`;
  return `$${billions.toFixed(1)}B`;
}

export function pctColor(val: number): string {
  if (val > 0) return 'text-emerald-400';
  if (val < 0) return 'text-rose-400';
  return 'text-slate-400';
}

export function scoreColor(score: number): string {
  if (score >= 76) return 'text-emerald-400';
  if (score >= 58) return 'text-sky-400';
  if (score >= 42) return 'text-amber-400';
  return 'text-rose-400';
}

export function scoreBarColor(score: number): string {
  if (score >= 76) return 'bg-emerald-500';
  if (score >= 58) return 'bg-sky-500';
  if (score >= 42) return 'bg-amber-500';
  return 'bg-rose-500';
}
