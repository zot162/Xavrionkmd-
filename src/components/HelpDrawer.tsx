import { useState } from 'react';
import { HelpCircle, Send, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { Lang } from '../i18n/translations';

interface HelpDrawerProps {
  open: boolean;
  onClose: () => void;
  pageContext: string;
  activeSymbol?: string;
  timeframe?: string;
  analysisSummary?: string;
  language: Lang;
}

const CONTEXT_PROMPTS: Record<string, { en: string[]; hi: string[] }> = {
  Dashboard: {
    en: ['What am I seeing here?', 'How do I start safely as a beginner?'],
    hi: ['मैं यहां क्या देख रहा हूं?', 'शुरुआती लोगों के लिए सुरक्षित शुरुआत कैसे करें?'],
  },
  Trading: {
    en: ['Explain RSI, MACD, and Supertrend on this chart', 'What is LONG and SHORT?'],
    hi: ['इस चार्ट पर RSI, MACD और Supertrend समझाएं', 'LONG और SHORT क्या होता है?'],
  },
  'Auto Mode': {
    en: ['How does automated trading work?', 'Why does Auto Mode skip weak signals?'],
    hi: ['ऑटोमैटिक ट्रेडिंग कैसे काम करती है?', 'ऑटो मोड कमजोर सिग्नल क्यों छोड़ देता है?'],
  },
  'Manual Mode': {
    en: ['What is LONG and SHORT?', 'How is Stop-Loss and leverage calculated?'],
    hi: ['LONG और SHORT क्या है?', 'Stop-Loss और लीवरेज कैसे तय होता है?'],
  },
  'Connected Accounts': {
    en: ['How do I connect my broker safely?', 'Why are some brokers marked UNCONFIGURED?'],
    hi: ['मैं अपना ब्रोकर सुरक्षित रूप से कैसे जोड़ूं?', 'कुछ ब्रोकर UNCONFIGURED क्यों दिखते हैं?'],
  },
  Reports: {
    en: ['Explain my daily performance', 'What is realized vs unrealized P&L?'],
    hi: ['मेरा दैनिक प्रदर्शन समझाएं', 'Realized और Unrealized P&L में क्या अंतर है?'],
  },
};

export function HelpDrawer({
  open,
  onClose,
  pageContext,
  activeSymbol,
  timeframe,
  analysisSummary,
  language,
}: HelpDrawerProps) {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const prompts = CONTEXT_PROMPTS[pageContext]?.[language] ?? CONTEXT_PROMPTS.Dashboard[language];

  async function ask(text: string) {
    if (!text.trim() || loading) return;
    const q = text.trim();
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setQuestion('');
    setLoading(true);
    try {
      const res = await apiRequest<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: q,
          pageContext,
          activeSymbol,
          timeframe,
          analysisSummary,
        }),
      });
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err instanceof Error ? err.message : 'Unable to reach desk assistant.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-[#0D111A] border-l border-slate-800 flex flex-col shadow-2xl"
      role="dialog"
      aria-label="Contextual Desk Help"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-indigo-400" />
          <h2 className="font-display text-sm font-semibold text-white">
            {language === 'hi' ? `डेस्क सहायता · ${pageContext}` : `Desk Help · ${pageContext}`}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close help drawer"
          className="p-1.5 text-slate-400 hover:text-white rounded"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        <div className="space-y-2">
          <p className="text-xs text-slate-400">
            {language === 'hi' ? 'त्वरित प्रश्न:' : 'Quick questions for this section:'}
          </p>
          <div className="flex flex-col gap-2">
            {prompts.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => ask(p)}
                className="text-left px-3 py-2 text-xs bg-[#070A10] hover:bg-slate-800/70 border border-slate-800 rounded-lg text-slate-200 transition-colors"
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-3 rounded-lg text-xs leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-indigo-600/20 border border-indigo-500/30 text-indigo-100 ml-6'
                  : 'bg-[#070A10] border border-slate-800 text-slate-200 mr-4'
              }`}
            >
              {m.text}
            </div>
          ))}
          {loading && <p className="text-xs text-slate-400">Evaluating context...</p>}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="p-4 border-t border-slate-800 flex items-center gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={language === 'hi' ? 'अपना सवाल पूछें...' : 'Ask about this screen or setup...'}
          aria-label="Ask Desk Help"
          className="flex-1 px-3 py-2 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
        />
        <button
          type="submit"
          disabled={loading}
          aria-label="Send help question"
          className="p-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
