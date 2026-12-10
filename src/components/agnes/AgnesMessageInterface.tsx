import React, { useEffect, useRef } from 'react';
import { Loader2, RotateCcw, Send, ShieldCheck, Square } from 'lucide-react';
import type { AgnesChatMessage } from './types';

interface AgnesMessageInterfaceProps {
  messages: AgnesChatMessage[];
  input: string;
  onInputChange: (val: string) => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onSelectSuggestion: (prompt: string) => void;
  onStopStreaming?: () => void;
  onRetryLast?: () => void;
  canRetry?: boolean;
  activeToolNote?: string | null;
  loadingHistory?: boolean;
  suggestions: string[];
  sending: boolean;
  placeholder?: string;
  theme?: 'dark' | 'light';
}

const TOOL_LABELS: Record<string, string> = {
  get_workspace_summary: 'Workspace summary',
  get_otp_verification_ledger: 'OTP attendance ledger',
  analyze_wage_and_attendance_consistency: 'Wage & attendance audit',
  get_workflow_guide: 'Workflow guide',
};

function formatMessageTime(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatToolLabel(toolName: string): string {
  return TOOL_LABELS[toolName] || toolName.replace(/_/g, ' ');
}

export function AgnesMessageInterface({
  messages,
  input,
  onInputChange,
  onInputFocus,
  onInputBlur,
  onSubmit,
  onSelectSuggestion,
  onStopStreaming,
  onRetryLast,
  canRetry = false,
  activeToolNote = null,
  loadingHistory = false,
  suggestions,
  sending,
  placeholder = 'Ask Agnes about wages, attendance, or disputes...',
  theme = 'dark',
}: AgnesMessageInterfaceProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isLight = theme === 'light';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending, activeToolNote]);

  const hasStreamingMessage = messages.some((m) => m.streaming);

  return (
    <>
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {loadingHistory ? (
          <div className="space-y-3 py-6">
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
              <span>Loading your conversation history...</span>
            </div>
            <div
              className={`h-16 rounded-xl animate-pulse ${
                isLight ? 'bg-zinc-900/5' : 'bg-white/[0.04]'
              }`}
            />
            <div
              className={`h-12 w-3/4 ml-auto rounded-xl animate-pulse ${
                isLight ? 'bg-zinc-900/5' : 'bg-white/[0.04]'
              }`}
            />
          </div>
        ) : (
          <>
            {messages.map((m, i) => {
              const timeLabel = formatMessageTime(m.createdAt);
              const isUser = m.sender === 'user';
              return (
                <div
                  key={m.id || `${m.sender}-${i}`}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                      isUser
                        ? isLight
                          ? 'bg-red-700 text-white'
                          : 'bg-red-600 text-white font-medium'
                        : m.isError
                          ? isLight
                            ? 'bg-rose-50 border border-rose-200 text-rose-900'
                            : 'bg-rose-950/40 border border-rose-500/35 text-rose-100'
                          : isLight
                            ? 'bg-[#FAF9F6] border border-zinc-900/10 text-zinc-900'
                            : 'bg-white/[0.05] border border-white/[0.11] text-zinc-100'
                    }`}
                  >
                    {m.text}
                    {m.streaming && (
                      <span
                        aria-hidden="true"
                        className={`inline-block w-1.5 h-4 ml-1 align-middle rounded-xs animate-pulse ${
                          isLight ? 'bg-red-700' : 'bg-red-400'
                        }`}
                      />
                    )}
                  </div>

                  {/* Subtle metadata row: tool checks + timestamp */}
                  {((!isUser && m.toolsUsed && m.toolsUsed.length > 0) || timeLabel) && (
                    <div
                      className={`mt-1 px-1 flex flex-wrap items-center gap-2 text-[11px] ${
                        isLight ? 'text-zinc-500' : 'text-zinc-500'
                      }`}
                    >
                      {!isUser && m.toolsUsed && m.toolsUsed.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck
                            className={`w-3 h-3 ${
                              isLight ? 'text-emerald-700' : 'text-emerald-400'
                            }`}
                          />
                          <span>
                            Checked {m.toolsUsed.map(formatToolLabel).join(', ')}
                          </span>
                        </span>
                      )}
                      {timeLabel && <span>{timeLabel}</span>}
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (!hasStreamingMessage || activeToolNote) && (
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
                <span>
                  {activeToolNote
                    ? activeToolNote
                    : 'Agnes is inspecting your authorized records...'}
                </span>
              </div>
            )}

            {canRetry && !sending && onRetryLast && (
              <div className="flex justify-start">
                <button
                  type="button"
                  onClick={onRetryLast}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-white border-zinc-900/15 text-zinc-800 hover:bg-zinc-100'
                      : 'bg-white/[0.05] border-white/15 text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry last message</span>
                </button>
              </div>
            )}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Contextual Role-Aware Suggested Follow-Up Prompts */}
      <div
        className={`px-6 py-3 border-t flex flex-wrap gap-2 ${
          isLight ? 'border-zinc-900/10 bg-[#FAF9F6]' : 'border-white/[0.08] bg-[#0B0C12]'
        }`}
      >
        {suggestions.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={sending || loadingHistory}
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
          disabled={loadingHistory}
          className={`flex-1 rounded-lg px-3.5 py-2.5 text-sm disabled:opacity-60 ${
            isLight
              ? 'bb-glass-light-input placeholder:text-zinc-400'
              : 'bb-glass-dark-input placeholder:text-zinc-500'
          }`}
        />
        {sending && onStopStreaming ? (
          <button
            type="button"
            onClick={onStopStreaming}
            className={`min-w-[44px] min-h-[44px] px-3 rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              isLight
                ? 'bg-zinc-900 hover:bg-zinc-800 text-white'
                : 'bg-zinc-200 hover:bg-white text-zinc-950'
            }`}
            aria-label="Stop Agnes response"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={sending || loadingHistory || !input.trim()}
            className={`min-w-[44px] min-h-[44px] rounded-lg disabled:opacity-40 flex items-center justify-center transition-colors cursor-pointer ${
              isLight
                ? 'bg-red-700 hover:bg-red-800 text-white'
                : 'bg-red-600 hover:bg-red-500 text-white'
            }`}
            aria-label="Send message to Agnes"
          >
            <Send className="w-4 h-4" />
          </button>
        )}
      </form>
    </>
  );
}
