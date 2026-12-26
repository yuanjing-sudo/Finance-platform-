import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { authFetch } from '../lib/firebase';

interface PreferencesResponse {
  email: string;
  emailVerified: boolean;
  weeklyMarketUpdates: boolean;
}
export default function EmailUpdatesView() {
  const [preferences, setPreferences] = useState<PreferencesResponse | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/email/preferences')
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load email preferences. Please sign in again.');
        return response.json() as Promise<PreferencesResponse>;
      })
      .then((data) => {
        if (!active) return;
        setPreferences(data);
        setEnabled(data.weeklyMarketUpdates);
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'Unable to load preferences.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function save() {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const response = await authFetch('/api/email/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weeklyMarketUpdates: enabled }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to save email preferences.');
      setPreferences(data);
      setEnabled(data.weeklyMarketUpdates);
      setMessage(data.weeklyMarketUpdates
        ? 'Weekly market updates enabled. You will receive one briefing each week.'
        : 'Weekly market updates disabled. No further weekly briefings will be sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <div className="border border-sky-500/30 bg-sky-500/10 p-3"><Mail className="h-5 w-5 text-sky-300" /></div>
        <div>
          <h1 className="text-xl font-semibold text-white">Weekly Market Emails</h1>
          <p className="mt-1 text-xs text-slate-400">A concise research briefing delivered once per week.</p>
        </div>
      </div>

      <section className="border border-slate-800 bg-[#0D1320] p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-white">Market briefing subscription</h2>
            <p className="mt-1 text-xs text-slate-400">Delivery address</p>
            <p className="mt-1 text-sm text-slate-200">{preferences?.email ?? 'Loading account email…'}</p>
          </div>
          <span className={enabled ? 'border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300' : 'border border-slate-700 px-2 py-1 text-[10px] text-slate-400'}>
            {enabled ? 'SUBSCRIBED' : 'NOT SUBSCRIBED'}
          </span>
        </div>

        <label className="mt-6 flex cursor-pointer items-start gap-3 border border-slate-800 bg-[#090D16] p-4">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            disabled={loading || saving || !preferences?.emailVerified}
            className="mt-0.5 h-4 w-4 accent-sky-500"
          />
          <span>
            <span className="block text-sm font-medium text-slate-100">Send me the weekly market update</span>
            <span className="mt-1 block text-xs leading-5 text-slate-400">Includes market regime, major indices, sector rotation, research watchlist, upcoming catalysts, selected news and data-quality warnings.</span>
          </span>
        </label>

        {!preferences?.emailVerified && !loading && <p className="mt-3 text-xs text-amber-300">Your sign-in provider has not confirmed this email address. Verify it before subscribing.</p>}

        <div className="mt-4 flex items-center gap-2 text-[11px] text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          You can unsubscribe at any time. Subscription is off until you explicitly enable it.
        </div>

        {error && <p role="alert" className="mt-4 text-xs text-rose-300">{error}</p>}
        {message && <p role="status" className="mt-4 flex items-center gap-2 text-xs text-emerald-300"><CheckCircle2 className="h-4 w-4" />{message}</p>}

        <button
          onClick={() => void save()}
          disabled={loading || saving || !preferences || (enabled && !preferences.emailVerified)}
          className="mt-5 inline-flex items-center gap-2 bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading || saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {saving ? 'Saving…' : 'Save email preferences'}
        </button>
      </section>

      <section className="border border-slate-800 bg-[#0D1320] p-5">
        <h2 className="text-sm font-semibold text-white">What the email contains</h2>
        <ul className="mt-3 space-y-2 text-xs text-slate-400">
          <li>• Market regime and major index levels / changes</li>
          <li>• Sector leadership and one-week / one-month performance</li>
          <li>• Research-universe screening diagnostics (not recommendations)</li>
          <li>• Upcoming company and macro catalysts</li>
          <li>• Selected news headlines and source attribution</li>
          <li>• Explicit warnings whenever data is stale, simulated or incomplete</li>
        </ul>
        <p className="mt-4 border-t border-slate-800 pt-3 text-[11px] leading-5 text-slate-500">This is an informational research summary, not investment advice. Live delivery requires the platform email provider and weekly scheduler to be configured by the administrator.</p>
      </section>
    </div>
  );
}
