import { GoogleGenAI } from '@google/genai';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateTradingAssistantReply(params: {
  message: string;
  pageContext: string;
  language: 'en' | 'hi';
  activeSymbol?: string;
  timeframe?: string;
  analysisSummary?: string;
  accountSummary?: string;
}): Promise<{ reply: string; poweredBy: 'GEMINI' | 'DETERMINISTIC_FALLBACK'; error?: string }> {
  const ai = getAiClient();
  const langInstruction =
    params.language === 'hi'
      ? 'Respond in simple, beginner-friendly Hindi (Devanagari script with common trading terms like Stop-Loss, RSI, LONG, SHORT in English).'
      : 'Respond in clear, beginner-friendly English with actionable risk-management discipline.';

  const systemInstruction = `You are the XAVRIONKMD Quantitative Desk Assistant.
You help users understand markets, charts, technical indicators (RSI, MACD, EMA 20/50/200, Supertrend, ATR, Bollinger Bands, VWAP), manual trading, automated trading, risk management, connected broker accounts, and trading reports.
Rules:
- Never fabricate live prices, account balances, or guaranteed win probabilities.
- Never bypass the deterministic Risk Management Engine or tell users to trade without a Stop-Loss.
- Keep answers concise, structured, and easy to understand for both beginners and experienced traders.
- ${langInstruction}
Current UI Page: ${params.pageContext}
Active Instrument: ${params.activeSymbol || 'None'} (${params.timeframe || '1h'})
Latest Chart Analysis: ${params.analysisSummary || 'Not loaded'}
Connected Account Context: ${params.accountSummary || 'Demo Sandbox'}`;

  if (!ai) {
    return {
      poweredBy: 'DETERMINISTIC_FALLBACK',
      reply:
        params.language === 'hi'
          ? `AI सहायक संदर्भ (${params.pageContext}): ${params.activeSymbol ? `${params.activeSymbol} (${params.timeframe}) पर ` : ''}${params.analysisSummary || 'चार्ट और जोखिम सेटिंग्स सक्रिय हैं।'} नोट: Gemini API कुंजी सेट होने पर विस्तृत संवादात्मक AI विश्लेषण सक्रिय होता है; अभी सभी तकनीकी संकेतक और रिस्क इंजन नियम पूरी तरह सक्रिय हैं।`
          : `Context (${params.pageContext}): ${params.activeSymbol ? `Viewing ${params.activeSymbol} (${params.timeframe}). ` : ''}${params.analysisSummary || 'Technical indicators and the deterministic Risk Engine are active.'} Set GEMINI_API_KEY in Secrets to enable live conversational Gemini reasoning.`,
    };
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: params.message,
      system_instruction: systemInstruction,
      store: false,
    });
    return {
      poweredBy: 'GEMINI',
      reply: interaction.output_text || 'Unable to generate a response for this query.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gemini request failed';
    return {
      poweredBy: 'DETERMINISTIC_FALLBACK',
      error: msg,
      reply:
        params.language === 'hi'
          ? `AI सेवा अस्थायी रूप से उपलब्ध नहीं है (${msg})। तकनीकी विश्लेषण और रिस्क इंजन नियम सामान्य रूप से काम कर रहे हैं।`
          : `Gemini AI service returned an error (${msg}). Deterministic chart analysis and risk checks remain active.`,
    };
  }
}
