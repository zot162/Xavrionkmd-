import { useState } from 'react';
import { Send, Terminal } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { Lang } from '../i18n/translations';

interface AiAgentPageProps {
  lang: Lang;
  activeSymbol: string;
  timeframe: string;
  analysisSummary: string;
}

export function AiAgentPage({ lang, activeSymbol, timeframe, analysisSummary }: AiAgentPageProps) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; source?: string }>>([
    {
      role: 'assistant',
      text:
        lang === 'hi'
          ? `नमस्ते! यह XAVRIONKMD रिसर्च डेस्क है। आप अभी ${activeSymbol} (${timeframe}) देख रहे हैं। चार्ट, RSI/MACD/Supertrend, Stop-Loss, या रिस्क लिमिट्स के बारे में कुछ भी पूछें।`
          : `Welcome to XAVRIONKMD Research Desk. You are currently tracking ${activeSymbol} (${timeframe}). Ask about chart setups, Stop-Loss placement, leverage risk, connected accounts, or automated risk policies.`,
    },
  ]);
  const [loading, setLoading] = useState(false);

  const starterPrompts =
    lang === 'hi'
      ? [
          `${activeSymbol} पर अभी LONG या SHORT का क्या संकेत है?`,
          'Stop-Loss और Take-Profit कैसे तय करें?',
          '50x लीवरेज कब सुरक्षित है और कब खतरनाक?',
          'Auto Mode हर दिन 5 ट्रेड पूरा करने के लिए जबरदस्ती ट्रेड क्यों नहीं करता?',
        ]
      : [
          `Analyze ${activeSymbol} (${timeframe}) and explain key support/resistance`,
          'How should a beginner size Stop-Loss and leverage safely?',
          'Why does Auto Mode skip trades instead of forcing 5 trades/day?',
          'How do I connect Zerodha or Binance without risking withdrawal access?',
        ];

  async function sendMessage(text: string) {
    if (!text.trim() || loading) return;
    const msg = text.trim();
    setMessages((prev) => [...prev, { role: 'user', text: msg }]);
    setInput('');
    setLoading(true);
    try {
      const res = await apiRequest<{ reply: string; poweredBy: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: msg,
          pageContext: 'Research Desk',
          activeSymbol,
          timeframe,
          analysisSummary,
        }),
      });
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply, source: res.poweredBy }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err instanceof Error ? err.message : 'Unable to reach Research Desk.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-indigo-400" />
            <h1 className="font-display text-base font-semibold text-white">Quantitative Research Desk</h1>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Context-aware across your active chart, connected broker accounts, and deterministic Risk Engine. Advisory commentary never bypasses backend risk validation.
          </p>
          <div className="pt-2 border-t border-slate-800/70 text-xs font-mono text-slate-300 space-y-1">
            <div>Active Symbol: {activeSymbol}</div>
            <div>Timeframe: {timeframe}</div>
            <div>Language: {lang === 'hi' ? 'Hindi (हिन्दी)' : 'English'}</div>
          </div>
        </div>

        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4 space-y-2">
          <h2 className="text-xs font-semibold text-slate-300">Suggested Prompts</h2>
          {starterPrompts.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => sendMessage(p)}
              className="w-full text-left px-3 py-2 text-xs bg-[#070A10] hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-200 transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-8 bg-[#0D111A] border border-slate-800/90 rounded-xl flex flex-col h-[600px]">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-4 rounded-xl text-xs leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-indigo-600/20 border border-indigo-500/40 text-indigo-100 ml-12'
                  : 'bg-[#070A10] border border-slate-800 text-slate-200 mr-8'
              }`}
            >
              {m.text}
              {m.source && (
                <div className="mt-2 text-[10px] font-mono text-slate-500">Engine: {m.source}</div>
              )}
            </div>
          ))}
          {loading && <p className="text-xs text-slate-400">Analyzing...</p>}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="p-4 border-t border-slate-800 flex items-center gap-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={lang === 'hi' ? 'चार्ट, रिस्क या रणनीति के बारे में पूछें...' : 'Ask about chart setups, indicators, or risk rules...'}
            aria-label="Message Research Desk"
            className="flex-1 px-4 py-2.5 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg inline-flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" /> Send
          </button>
        </form>
      </div>
    </div>
  );
}
