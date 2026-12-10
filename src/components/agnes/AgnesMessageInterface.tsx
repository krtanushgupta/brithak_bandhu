import React, { useEffect, useRef } from 'react';
import { Loader2, Send } from 'lucide-react';
import type { AgnesChatMessage } from './types';

interface AgnesMessageInterfaceProps {
  messages: AgnesChatMessage[];
  input: string;
  onInputChange: (val: string) => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onSelectSuggestion: (prompt: string) => void;
  suggestions: string[];
  sending: boolean;
  placeholder?: string;
  theme?: 'dark' | 'light';
}

export function AgnesMessageInterface({
  messages,
  input,
  onInputChange,
  onInputFocus,
  onInputBlur,
  onSubmit,
  onSelectSuggestion,
  suggestions,
  sending,
  placeholder = 'Ask Agnes about wages, attendance, or disputes...',
  theme = 'dark',
}: AgnesMessageInterfaceProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isLight = theme === 'light';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  return (
    <>
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {messages.map((m, i) => (
          <div
            key={i}
            className={`flex ${m.sender === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[86%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                m.sender === 'user'
                  ? isLight
                    ? 'bg-red-700 text-white'
                    : 'bg-red-600 text-white font-medium'
                  : isLight
                    ? 'bg-[#FAF9F6] border border-zinc-900/10 text-zinc-900'
                    : 'bg-white/[0.05] border border-white/[0.11] text-zinc-100'
              }`}
            >
              {m.text}
            </div>
          </div>
        ))}
        {sending && (
          <div
            className={`flex items-center gap-2.5 text-xs ${
              isLight ? 'text-zinc-600' : 'text-zinc-400'
            }`}
          >
            <Loader2
              className={`w-4 h-4 animate-spin shrink-0 ${
                isLight ? 'text-red-700' : 'text-red-400'
              }`}
            />
            <span>Agnes is inspecting your authorized records...</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Contextual Role-Aware Suggested Actions */}
      <div
        className={`px-6 py-3 border-t flex flex-wrap gap-2 ${
          isLight ? 'border-zinc-900/10 bg-[#FAF9F6]' : 'border-white/[0.08] bg-[#0B0C12]'
        }`}
      >
        {suggestions.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={sending}
            onClick={() => onSelectSuggestion(prompt)}
            className={`text-xs rounded-lg px-3 py-1.5 transition-colors text-left cursor-pointer disabled:opacity-50 ${
              isLight
                ? 'text-zinc-900 bg-white hover:bg-zinc-100 border border-zinc-900/12 hover:border-red-600/45'
                : 'text-zinc-200 hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 hover:border-red-500/45'
            }`}
          >
            {prompt}
          </button>
        ))}
      </div>

      <form
        onSubmit={onSubmit}
        className={`p-4 border-t flex items-center gap-2 ${
          isLight ? 'border-zinc-900/10 bg-white' : 'border-white/10 bg-[#07070B]'
        }`}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onFocus={onInputFocus}
          onBlur={onInputBlur}
          placeholder={placeholder}
          maxLength={2000}
          className={`flex-1 rounded-lg px-3.5 py-2.5 text-sm ${
            isLight
              ? 'bb-glass-light-input placeholder:text-zinc-400'
              : 'bb-glass-dark-input placeholder:text-zinc-500'
          }`}
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className={`min-w-[44px] min-h-[44px] rounded-lg disabled:opacity-40 flex items-center justify-center transition-colors cursor-pointer ${
            isLight
              ? 'bg-red-700 hover:bg-red-800 text-white'
              : 'bg-red-600 hover:bg-red-500 text-white'
          }`}
          aria-label="Send message to Agnes"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </>
  );
}
