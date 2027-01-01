import { useState } from 'react';
import { authFetch } from '../lib/firebase';
import { Loader2, Send, Wrench } from 'lucide-react';

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  toolTrace?: Array<{ name: string; args: Record<string, unknown>; summary: string }>;
  error?: boolean;
  jobId?: string;
}

const STARTER_PROMPTS = [
  'Find me the strongest setups today and explain why they rank highest.',
  'What are the biggest risks and overlapping exposures in my portfolio?',
  'Find companies similar to CRDO using semantic search.',
  'Which upcoming catalysts in the next 30 days carry the highest asymmetry?',
  'What changed in the market regime and which sectors are leading?',
];

export default function CopilotView() {
  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      role: 'assistant',
      content:
        'Meridian Copilot is ready. Ask about market regime, setup scores, portfolio concentration, upcoming catalysts, or semantic peers. Every factual answer executes structured backend tools before responding.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [queueStatus, setQueueStatus] = useState<string | null>(null);

  async function sendMessage(text?: string) {
    const prompt = (text ?? input).trim();
    if (!prompt || loading) return;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: prompt }]);
    setLoading(true);
    try {
      const res = await authFetch('/api/ai/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt }),
      });
      const submitted = await res.json();
      if (!res.ok) throw new Error(submitted.error || 'Unable to enqueue Copilot request.');
      const jobId = String(submitted.jobId);
      setQueueStatus('Queued · ' + jobId.slice(0, 8));

      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1_200));
        const statusRes = await authFetch('/api/ai/jobs/' + encodeURIComponent(jobId));
        const status = await statusRes.json();
        if (!statusRes.ok) throw new Error(status.error || 'Unable to retrieve AI job status.');
        setQueueStatus(status.status === 'running' ? 'Researching · ' + jobId.slice(0, 8) : 'Queued · ' + jobId.slice(0, 8));
        if (status.status === 'succeeded') {
          setMessages((prev) => [
            ...prev,
            { role: 'assistant', content: status.result?.answer || 'No response generated.', toolTrace: status.result?.toolTrace || [], jobId },
          ]);
          setQueueStatus(null);
          return;
        }
        if (status.status === 'failed') throw new Error(status.error || 'AI research job failed.');
      }
      throw new Error('This research job is taking longer than expected. Its status is retained; please retry the request later.');
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Unable to reach Copilot service.',
          error: true,
        },
      ]);
    } finally {
      setQueueStatus(null);
      setLoading(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-112px)] flex-col border border-slate-800/80 bg-[#0F1522]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div>
          <h1 className="text-sm font-semibold text-white">AI Market Copilot</h1>
          <p className="text-[11px] text-slate-400">
            Tool-grounded research assistant connected to live quant engines, portfolio risk, catalysts, and semantic search
          </p>
        </div>
        <div className="text-right font-mono text-[11px] text-slate-500">PostgreSQL job queue · Gemini Copilot</div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.map((m, idx) => (
          <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-3xl px-4 py-3 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-sky-600/20 text-sky-100 border border-sky-500/30'
                  : m.error
                  ? 'bg-rose-500/10 text-rose-300 border border-rose-500/30'
                  : 'bg-[#0B101B] text-slate-200 border border-slate-800'
              }`}
            >
              {m.toolTrace && m.toolTrace.length > 0 && (
                <div className="mb-2.5 space-y-1 border-b border-slate-800/80 pb-2">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-sky-400">
                    <Wrench className="h-3 w-3" /> Executed Backend Tools
                  </div>
                  {m.toolTrace.map((t, ti) => (
                    <div key={ti} className="font-mono text-[10px] text-slate-400">
                      {t.name}({Object.keys(t.args).length ? JSON.stringify(t.args) : ''}) → {t.summary}
                    </div>
                  ))}
                </div>
              )}
              <div className="whitespace-pre-wrap">{m.content}</div>
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            {queueStatus || 'Running backend tools and synthesizing grounded answer...'}
          </div>
        )}
      </div>

      <div className="border-t border-slate-800 p-3">
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {STARTER_PROMPTS.map((p) => (
            <button
              key={p}
              onClick={() => sendMessage(p)}
              className="border border-slate-800 bg-[#0B101B] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-slate-600 hover:text-white"
            >
              {p}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about setups, portfolio overlap, catalysts, or similar stocks..."
            className="flex-1 border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="flex items-center gap-1.5 bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" /> Send
          </button>
        </form>
      </div>
    </div>
  );
}
