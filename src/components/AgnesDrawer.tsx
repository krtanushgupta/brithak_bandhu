import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Camera,
  Eye,
  History,
  Loader2,
  MessageSquarePlus,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  runAgnesModerationApi,
  runAgnesVisionApi,
  streamAgnesApi,
} from '../services/apiClient';
import {
  appendAgnesConversationMessage,
  archiveAgnesConversation,
  createAgnesConversation,
  listAgnesConversationMessages,
  listAgnesConversations,
  saveAgnesCaseAndAudit,
} from '../services/firestoreService';
import { StatusText } from './StatusText';
import {
  AGNES_EASE,
  AGNES_STATE_META,
  AgnesMascot,
  AgnesMessageInterface,
  getRoleGreeting,
  getRoleSuggestedActions,
  type AgnesChatMessage,
  type AgnesState,
} from './agnes';
import type {
  AccountRole,
  AgnesConversationRecord,
  AgnesModerationResult,
  AgnesVisionResult,
} from '../types';

interface AgnesDrawerProps {
  open: boolean;
  onClose: () => void;
  role: AccountRole;
  uid: string;
  userName: string;
  contextSummary: Record<string, unknown>;
  systemState?: AgnesState;
  onAuditSaved?: () => void;
  theme?: 'dark' | 'light';
}

type AgnesTab = 'assist' | 'moderate' | 'vision';

function buildConversationTitle(message: string): string {
  const singleLine = message.replace(/\s+/g, ' ').trim();
  if (!singleLine) return 'New Agnes Conversation';
  if (singleLine.length <= 58) return singleLine;
  return `${singleLine.slice(0, 55).trimEnd()}...`;
}

function formatConversationDate(conv: AgnesConversationRecord): string {
  const ts = conv.updatedAt || conv.createdAt;
  if (!ts) return 'Just now';
  const date = ts.toDate();
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return e.name === 'AbortError' || Boolean(e.message && /aborted/i.test(e.message));
}

export function AgnesDrawer({
  open,
  onClose,
  role,
  uid,
  userName,
  contextSummary,
  systemState = 'idle',
  onAuditSaved,
  theme = 'dark',
}: AgnesDrawerProps) {
  const isLight = theme === 'light';
  const [tab, setTab] = useState<AgnesTab>('assist');
  const [input, setInput] = useState('');
  const [inputFocused, setInputFocused] = useState(false);
  const [justOpened, setJustOpened] = useState(false);
  const [transientMood, setTransientMood] = useState<AgnesState | null>(null);

  // Persistent conversation history state
  const [conversations, setConversations] = useState<AgnesConversationRecord[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [persistenceNotice, setPersistenceNotice] = useState<string | null>(null);

  const [messages, setMessages] = useState<AgnesChatMessage[]>([
    {
      id: 'greeting',
      sender: 'agnes',
      text: getRoleGreeting(role, userName),
    },
  ]);
  const [sending, setSending] = useState(false);
  const [activeToolNote, setActiveToolNote] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Moderation state
  const [modScope, setModScope] = useState('Full Attendance, Work & Wage Audit');
  const [modLoading, setModLoading] = useState(false);
  const [modResult, setModResult] = useState<AgnesModerationResult | null>(null);

  // Agnes Vision state
  const [visionType, setVisionType] = useState<'work_proof' | 'identity_document_assist'>(
    role === 'worker' ? 'identity_document_assist' : 'work_proof',
  );
  const [visionNote, setVisionNote] = useState('');
  const [visionFile, setVisionFile] = useState<{ base64: string; mimeType: string; name: string } | null>(
    null,
  );
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionResult, setVisionResult] = useState<AgnesVisionResult | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const moodTimerRef = useRef<number | null>(null);
  const activeCountRef = useRef<number>(0);
  const initializedUidRef = useRef<string | null>(null);

  const flashMood = useCallback((mood: AgnesState, durationMs = 2600) => {
    if (moodTimerRef.current) {
      window.clearTimeout(moodTimerRef.current);
    }
    setTransientMood(mood);
    moodTimerRef.current = window.setTimeout(() => {
      setTransientMood((curr) => (curr === mood ? null : curr));
      moodTimerRef.current = null;
    }, durationMs);
  }, []);

  const abortActiveStream = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  // Cleanup timers and active streams on unmount or close
  useEffect(() => {
    return () => {
      abortActiveStream();
      if (moodTimerRef.current) {
        window.clearTimeout(moodTimerRef.current);
      }
    };
  }, [abortActiveStream]);

  useEffect(() => {
    if (!open) {
      abortActiveStream();
      setSending(false);
      setActiveToolNote(null);
      return;
    }
    setJustOpened(true);
    const timer = window.setTimeout(() => setJustOpened(false), 1700);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, abortActiveStream]);

  const loadConversationThread = useCallback(
    async (conv: AgnesConversationRecord) => {
      abortActiveStream();
      setSending(false);
      setActiveToolNote(null);
      setLastFailedPrompt(null);
      setError(null);
      setActiveConversationId(conv.id);
      setLoadingMessages(true);
      try {
        const stored = await listAgnesConversationMessages(conv.id, uid);
        activeCountRef.current = Math.max(conv.messageCount || 0, stored.length);
        if (stored.length === 0) {
          setMessages([
            {
              id: 'greeting',
              sender: 'agnes',
              text: getRoleGreeting(role, userName),
            },
          ]);
        } else {
          setMessages(
            stored.map((m) => ({
              id: m.id,
              sender: m.sender,
              text: m.text,
              createdAt: m.createdAt ? m.createdAt.toDate().toISOString() : null,
              model: m.model || undefined,
              toolsUsed: m.toolsUsed && m.toolsUsed.length > 0 ? m.toolsUsed : undefined,
            })),
          );
        }
        setPersistenceNotice(null);
      } catch {
        setPersistenceNotice('Could not load saved messages for this conversation.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [abortActiveStream, role, uid, userName],
  );

  // Load saved conversations from Firestore when opened for a user
  useEffect(() => {
    if (!open || !uid) return;
    if (initializedUidRef.current === uid) return;
    initializedUidRef.current = uid;

    let cancelled = false;
    setLoadingConversations(true);
    setPersistenceNotice(null);

    void (async () => {
      try {
        const list = await listAgnesConversations(uid);
        if (cancelled) return;
        setConversations(list);
        if (list.length > 0) {
          await loadConversationThread(list[0]);
        } else {
          setActiveConversationId(null);
          activeCountRef.current = 0;
          setMessages([
            {
              id: 'greeting',
              sender: 'agnes',
              text: getRoleGreeting(role, userName),
            },
          ]);
        }
      } catch {
        if (!cancelled) {
          setPersistenceNotice(
            'Conversation history could not be synced from cloud storage right now.',
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingConversations(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, uid, role, userName, loadConversationThread]);

  // Reset greeting on role switch only if in a fresh unsaved conversation
  useEffect(() => {
    if (!activeConversationId && messages.length <= 1) {
      setMessages([
        {
          id: 'greeting',
          sender: 'agnes',
          text: getRoleGreeting(role, userName),
        },
      ]);
    }
  }, [role, userName, activeConversationId, messages.length]);

  const handleStartNewChat = () => {
    abortActiveStream();
    setSending(false);
    setActiveToolNote(null);
    setLastFailedPrompt(null);
    setError(null);
    setActiveConversationId(null);
    activeCountRef.current = 0;
    setShowHistoryPanel(false);
    setMessages([
      {
        id: 'greeting',
        sender: 'agnes',
        text: getRoleGreeting(role, userName),
      },
    ]);
    flashMood('greeting', 1800);
  };

  const handleSelectConversation = async (conv: AgnesConversationRecord) => {
    setShowHistoryPanel(false);
    if (conv.id === activeConversationId) return;
    await loadConversationThread(conv);
  };

  const handleArchiveConversation = async (
    e: React.MouseEvent,
    conv: AgnesConversationRecord,
  ) => {
    e.stopPropagation();
    if (archivingId) return;
    setArchivingId(conv.id);
    try {
      await archiveAgnesConversation(conv.id);
      const remaining = conversations.filter((c) => c.id !== conv.id);
      setConversations(remaining);
      if (activeConversationId === conv.id) {
        if (remaining.length > 0) {
          await loadConversationThread(remaining[0]);
        } else {
          handleStartNewChat();
        }
      }
    } catch {
      setPersistenceNotice('Could not archive that conversation. Please try again.');
    } finally {
      setArchivingId(null);
    }
  };

  // Derive Agnes's live animated expression strictly from real states
  const activeMascotState: AgnesState = (() => {
    if (sending || modLoading || visionLoading) return 'thinking';
    if (error) return 'error';
    if (transientMood) return transientMood;
    if (tab === 'moderate' && modResult && modResult.riskLevel !== 'Low') return 'warning';
    if (tab === 'vision' && visionResult && visionResult.discrepancyFlags.length > 0) return 'warning';
    if (tab === 'assist' && (inputFocused || input.trim().length > 0)) return 'listening';
    if (justOpened) return 'greeting';
    return systemState;
  })();

  const stateMeta = AGNES_STATE_META[activeMascotState];

  const sendMessageText = async (rawText: string, options?: { isRetry?: boolean }) => {
    const text = rawText.trim();
    if (!text || sending) return;

    const isRetry = Boolean(options?.isRetry);
    const nowIso = new Date().toISOString();
    setInput('');
    setError(null);
    setLastFailedPrompt(null);
    setActiveToolNote(null);

    // Build clean history for Gemini context (exclude synthetic greeting & error bubbles)
    const priorRealHistory = messages
      .filter((m) => m.id !== 'greeting' && !m.isError && m.text.trim().length > 0)
      .map((m) => ({ sender: m.sender, text: m.text }));

    const streamingMsgId = `stream_${Date.now()}`;
    const userMsgId = `usr_${Date.now()}`;

    setMessages((prev) => {
      const cleaned = prev.filter((m) => !m.isError);
      const withUser = isRetry
        ? cleaned
        : [...cleaned, { id: userMsgId, sender: 'user' as const, text, createdAt: nowIso }];
      return [
        ...withUser,
        {
          id: streamingMsgId,
          sender: 'agnes' as const,
          text: '',
          createdAt: nowIso,
          streaming: true,
        },
      ];
    });

    setSending(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Step 1: Ensure conversation exists & persist user message to Firestore (non-blocking fallback)
    let conversationId = activeConversationId;
    let convTitle = buildConversationTitle(text);

    if (uid) {
      try {
        if (!conversationId) {
          const created = await createAgnesConversation({
            ownerUid: uid,
            role,
            title: convTitle,
          });
          conversationId = created.id;
          activeCountRef.current = 0;
          setActiveConversationId(created.id);
          setConversations((prev) => [created, ...prev]);
        }

        if (!isRetry && conversationId) {
          const nextCount = activeCountRef.current + 1;
          await appendAgnesConversationMessage({
            conversationId,
            ownerUid: uid,
            sender: 'user',
            text,
            nextMessageCount: nextCount,
            nextTitle: nextCount === 1 ? convTitle : undefined,
          });
          activeCountRef.current = nextCount;
          setConversations((prev) => {
            const updated = prev.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    title: nextCount === 1 ? convTitle : c.title,
                    lastMessagePreview: text.slice(0, 240),
                    messageCount: nextCount,
                  }
                : c,
            );
            const target = updated.find((c) => c.id === conversationId);
            return target ? [target, ...updated.filter((c) => c.id !== conversationId)] : updated;
          });
        }
        setPersistenceNotice(null);
      } catch {
        setPersistenceNotice(
          'Live AI conversation is active, but cloud history could not be saved for this turn.',
        );
      }
    }

    // Step 2: Stream real Gemini response with full multi-turn history & authorized context
    let accumulatedText = '';
    const observedTools: string[] = [];

    try {
      const done = await streamAgnesApi(
        {
          role,
          userName,
          message: text,
          history: isRetry ? priorRealHistory.slice(0, -1) : priorRealHistory,
          contextSummary,
        },
        {
          onTool: (tool) => {
            if (tool.toolName && !observedTools.includes(tool.toolName)) {
              observedTools.push(tool.toolName);
            }
            setActiveToolNote(
              tool.summary || 'Agnes is checking your authorized workspace records...',
            );
          },
          onDelta: (delta) => {
            accumulatedText += delta;
            setActiveToolNote(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamingMsgId ? { ...m, text: accumulatedText, streaming: true } : m,
              ),
            );
          },
        },
        controller.signal,
      );

      const finalReply = (done?.reply || accumulatedText).trim();
      const finalTools =
        done?.toolsUsed && done.toolsUsed.length > 0 ? done.toolsUsed : observedTools;
      const finalModel = done?.model || undefined;
      const finalTimestamp = done?.timestamp || new Date().toISOString();

      if (!finalReply) {
        throw new Error('Agnes returned an empty response. Please try again.');
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamingMsgId
            ? {
                ...m,
                text: finalReply,
                createdAt: finalTimestamp,
                model: finalModel,
                toolsUsed: finalTools.length > 0 ? finalTools : undefined,
                streaming: false,
              }
            : m,
        ),
      );

      // Step 3: Persist Agnes's final response to Firestore
      if (uid && conversationId) {
        try {
          const nextCount = activeCountRef.current + 1;
          await appendAgnesConversationMessage({
            conversationId,
            ownerUid: uid,
            sender: 'agnes',
            text: finalReply,
            model: finalModel,
            provider: 'agnes',
            toolsUsed: finalTools,
            nextMessageCount: nextCount,
          });
          activeCountRef.current = nextCount;
          setConversations((prev) => {
            const updated = prev.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    lastMessagePreview: finalReply.replace(/\s+/g, ' ').slice(0, 240),
                    messageCount: nextCount,
                  }
                : c,
            );
            const target = updated.find((c) => c.id === conversationId);
            return target ? [target, ...updated.filter((c) => c.id !== conversationId)] : updated;
          });
        } catch {
          setPersistenceNotice(
            'Reply delivered, but cloud history could not be updated for this turn.',
          );
        }
      }

      // Expressive Agnes mascot reaction based on reply context
      const mentionsRiskOrWarning =
        /\b(discrepanc|unpaid|flagged|overdue|mismatch|escalat|human review)\b/i.test(finalReply);
      flashMood(mentionsRiskOrWarning ? 'warning' : 'success', 2600);
    } catch (err) {
      if (isAbortError(err)) {
        // User clicked Stop or switched threads: keep partial text cleanly if any arrived
        setMessages((prev) =>
          prev
            .map((m) =>
              m.id === streamingMsgId
                ? accumulatedText.trim()
                  ? { ...m, text: `${accumulatedText.trim()} (stopped)`, streaming: false }
                  : null
                : m,
            )
            .filter((m): m is AgnesChatMessage => Boolean(m)),
        );
      } else {
        const messageText =
          err instanceof Error
            ? err.message
            : 'Agnes AI service is currently unavailable. Please try again shortly.';
        setError(messageText);
        setLastFailedPrompt(text);
        setMessages((prev) =>
          prev.filter((m) => !(m.id === streamingMsgId && !m.text.trim())),
        );
        flashMood('error', 3000);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setSending(false);
      setActiveToolNote(null);
    }
  };

  const handleStopStreaming = () => {
    abortActiveStream();
  };

  const handleRetryLast = () => {
    if (!lastFailedPrompt || sending) return;
    void sendMessageText(lastFailedPrompt, { isRetry: true });
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendMessageText(input);
  };

  const handleRunModeration = async () => {
    setModLoading(true);
    setError(null);
    try {
      const result = await runAgnesModerationApi({
        scope: modScope,
        role,
        records: contextSummary,
      });
      setModResult(result);
      await saveAgnesCaseAndAudit({
        createdByUid: uid,
        builderId: role === 'builder' ? uid : '',
        contractorId: role === 'contractor' ? uid : '',
        workerId: role === 'worker' ? uid : '',
        caseType: 'Moderation',
        riskLevel: result.riskLevel,
        category: result.category,
        summary: result.summary,
        recommendedAction: result.recommendedAction,
        requiresHumanReview: result.requiresHumanReview,
      });
      onAuditSaved?.();
      flashMood(result.riskLevel === 'Low' ? 'success' : 'warning', 3200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Moderation scan failed.');
      flashMood('error', 3000);
    } finally {
      setModLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError('Please select an image smaller than 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setVisionFile({
          base64: reader.result,
          mimeType: file.type || 'image/jpeg',
          name: file.name,
        });
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRunVision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visionFile) {
      setError('Please upload a site work-proof or document photo first.');
      return;
    }
    setVisionLoading(true);
    setError(null);
    try {
      const result = await runAgnesVisionApi({
        inspectionType: visionType,
        imageBase64: visionFile.base64,
        mimeType: visionFile.mimeType,
        claimNote: visionNote.trim() || 'Standard visual inspection request',
      });
      setVisionResult(result);
      await saveAgnesCaseAndAudit({
        createdByUid: uid,
        builderId: role === 'builder' ? uid : '',
        contractorId: role === 'contractor' ? uid : '',
        workerId: role === 'worker' ? uid : '',
        caseType: 'Vision',
        riskLevel: result.discrepancyFlags.length > 0 ? 'Medium' : 'Low',
        category:
          visionType === 'work_proof' ? 'Work Proof Visual Review' : 'Document Quality Assist',
        summary: result.observations,
        recommendedAction: `${result.recommendedStatus} — ${result.disclaimer}`,
        requiresHumanReview: true,
      });
      onAuditSaved?.();
      flashMood(result.discrepancyFlags.length > 0 ? 'warning' : 'success', 3200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agnes Vision inspection failed.');
      flashMood('error', 3000);
    } finally {
      setVisionLoading(false);
    }
  };

  const quickPrompts = getRoleSuggestedActions(role);
  const activeConversation = conversations.find((c) => c.id === activeConversationId) || null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className={`fixed inset-0 z-50 flex justify-end backdrop-blur-md ${
            isLight ? 'bg-zinc-950/35' : 'bg-black/68'
          }`}
        >
          <motion.div
            initial={{ x: 48, opacity: 0.85 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 48, opacity: 0 }}
            transition={{ duration: 0.28, ease: AGNES_EASE }}
            className={`w-full max-w-xl h-full flex flex-col border-l ${
              isLight
                ? 'bb-glass-light-elevated text-zinc-900 border-zinc-900/10'
                : 'bb-glass-dark-elevated text-zinc-100 border-white/[0.12]'
            }`}
          >
            {/* Animated Mascot Assistant Header */}
            <div
              className={`px-6 py-4 border-b flex items-center justify-between gap-4 relative overflow-hidden ${
                isLight ? 'border-zinc-900/10' : 'border-white/10'
              }`}
            >
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: isLight
                    ? 'radial-gradient(60% 100% at 12% 0%, rgba(220, 38, 38, 0.08) 0%, rgba(255, 255, 255, 0) 100%)'
                    : 'radial-gradient(60% 100% at 12% 0%, rgba(220, 38, 38, 0.22) 0%, rgba(12, 12, 18, 0) 100%)',
                }}
              />
              <div className="relative flex items-center gap-3.5 min-w-0">
                <div className="shrink-0">
                  <AgnesMascot
                    state={activeMascotState}
                    size="sm"
                    theme={theme}
                    interactive
                    ariaLabel={`Agnes status: ${stateMeta.label}`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2
                      className={`font-display text-base font-bold truncate ${
                        isLight ? 'text-zinc-950' : 'text-white'
                      }`}
                    >
                      Agnes Worksite Guide
                    </h2>
                    <span
                      className="text-[11px] font-semibold shrink-0"
                      style={{ color: stateMeta.accentHex }}
                    >
                      · {stateMeta.label}
                    </span>
                  </div>
                  <p
                    className={`text-xs truncate mt-0.5 ${
                      isLight ? 'text-zinc-600' : 'text-zinc-400'
                    }`}
                  >
                    {stateMeta.shortNote} · {role.charAt(0).toUpperCase() + role.slice(1)} View
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Agnes panel"
                className={`relative min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  isLight
                    ? 'hover:bg-zinc-900/5 text-zinc-600 hover:text-zinc-950'
                    : 'hover:bg-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mode Tabs */}
            <div
              className={`px-6 py-3 border-b flex items-center justify-between gap-2 ${
                isLight ? 'border-zinc-900/10 bg-[#FAF9F6]' : 'border-white/10 bg-[#0B0C12]'
              }`}
            >
              <div className="flex items-center gap-2 overflow-x-auto">
                {(
                  [
                    { id: 'assist' as const, label: 'Assistant' },
                    { id: 'moderate' as const, label: 'Moderation Audit' },
                    { id: 'vision' as const, label: 'Agnes Vision' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      tab === item.id
                        ? isLight
                          ? 'bg-red-700 text-white'
                          : 'bg-red-600 text-white'
                        : isLight
                          ? 'bg-white text-zinc-600 hover:text-zinc-950 border border-zinc-900/10'
                          : 'bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/[0.09]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {tab === 'assist' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowHistoryPanel((v) => !v)}
                    aria-label="Toggle Agnes conversation history"
                    aria-expanded={showHistoryPanel}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      showHistoryPanel
                        ? isLight
                          ? 'bg-zinc-900 text-white'
                          : 'bg-white/15 text-white'
                        : isLight
                          ? 'bg-white text-zinc-700 hover:text-zinc-950 border border-zinc-900/12'
                          : 'bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      History{conversations.length > 0 ? ` (${conversations.length})` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleStartNewChat}
                    aria-label="Start new Agnes conversation"
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isLight
                        ? 'bg-white text-zinc-700 hover:text-zinc-950 border border-zinc-900/12'
                        : 'bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">New</span>
                  </button>
                </div>
              )}
            </div>

            {/* Active Thread Bar + Collapsible Persistent History Panel */}
            {tab === 'assist' && showHistoryPanel && (
              <div
                className={`px-6 py-3 border-b max-h-60 overflow-y-auto space-y-2 ${
                  isLight
                    ? 'border-zinc-900/10 bg-[#F4F2EC]'
                    : 'border-white/10 bg-[#090A10]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-wider ${
                      isLight ? 'text-zinc-600' : 'text-zinc-400'
                    }`}
                  >
                    Saved Conversations
                  </span>
                  {loadingConversations && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-red-500" />
                  )}
                </div>

                {conversations.length === 0 && !loadingConversations ? (
                  <p
                    className={`text-xs py-2 ${
                      isLight ? 'text-zinc-600' : 'text-zinc-400'
                    }`}
                  >
                    No saved conversations yet. Send a message to start your persistent thread.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {conversations.map((conv) => {
                      const isActive = conv.id === activeConversationId;
                      return (
                        <div
                          key={conv.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => void handleSelectConversation(conv)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void handleSelectConversation(conv);
                            }
                          }}
                          className={`group flex items-start justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors cursor-pointer border ${
                            isActive
                              ? isLight
                                ? 'bg-white border-red-600/50 text-zinc-950'
                                : 'bg-red-600/15 border-red-500/50 text-white'
                              : isLight
                                ? 'bg-white/70 border-zinc-900/8 hover:bg-white text-zinc-800'
                                : 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.07] text-zinc-200'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold truncate">{conv.title}</span>
                              <span
                                className={`text-[10px] shrink-0 ${
                                  isLight ? 'text-zinc-500' : 'text-zinc-400'
                                }`}
                              >
                                {formatConversationDate(conv)}
                              </span>
                            </div>
                            {conv.lastMessagePreview && (
                              <p
                                className={`text-[11px] truncate mt-0.5 ${
                                  isLight ? 'text-zinc-600' : 'text-zinc-400'
                                }`}
                              >
                                {conv.lastMessagePreview}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={archivingId === conv.id}
                            onClick={(e) => void handleArchiveConversation(e, conv)}
                            aria-label={`Archive conversation ${conv.title}`}
                            className={`p-1.5 rounded-md opacity-70 hover:opacity-100 transition-opacity cursor-pointer shrink-0 ${
                              isLight
                                ? 'text-zinc-500 hover:text-rose-700 hover:bg-rose-50'
                                : 'text-zinc-400 hover:text-rose-300 hover:bg-rose-950/40'
                            }`}
                          >
                            {archivingId === conv.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === 'assist' && activeConversation && !showHistoryPanel && (
              <div
                className={`px-6 py-2 border-b flex items-center justify-between gap-2 text-[11px] ${
                  isLight
                    ? 'border-zinc-900/8 bg-white text-zinc-600'
                    : 'border-white/[0.07] bg-[#090A10] text-zinc-400'
                }`}
              >
                <span className="truncate font-medium">{activeConversation.title}</span>
                <span className="shrink-0">
                  {activeConversation.messageCount}{' '}
                  {activeConversation.messageCount === 1 ? 'message' : 'messages'} saved
                </span>
              </div>
            )}

            {persistenceNotice && (
              <div
                className={`mx-6 mt-3 px-3 py-2 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                  isLight
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-amber-950/40 border-amber-500/30 text-amber-200'
                }`}
              >
                <span>{persistenceNotice}</span>
                <button
                  type="button"
                  onClick={() => setPersistenceNotice(null)}
                  className="underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className={`mx-6 mt-4 p-3 rounded-lg border text-xs flex items-start justify-between gap-2 ${
                  isLight
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                }`}
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isLight ? 'text-rose-700' : 'text-rose-400'
                    }`}
                  />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className={`text-[11px] underline shrink-0 cursor-pointer ${
                    isLight ? 'text-red-700' : 'text-red-300'
                  }`}
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Tab 1: Interactive Assistant */}
            {tab === 'assist' && (
              <AgnesMessageInterface
                messages={messages}
                input={input}
                onInputChange={setInput}
                onInputFocus={() => setInputFocused(true)}
                onInputBlur={() => setInputFocused(false)}
                onSubmit={handleSendChat}
                onSelectSuggestion={(prompt) => void sendMessageText(prompt)}
                onStopStreaming={handleStopStreaming}
                onRetryLast={handleRetryLast}
                canRetry={Boolean(lastFailedPrompt)}
                activeToolNote={activeToolNote}
                loadingHistory={loadingMessages}
                suggestions={quickPrompts}
                sending={sending}
                theme={theme}
                placeholder={
                  role === 'worker'
                    ? 'Ask Agnes about your wages, attendance, or site assignment...'
                    : 'Ask Agnes about site attendance, wage reconciliation, or disputes...'
                }
              />
            )}

            {/* Tab 2: Background Hybrid Moderation Audit */}
            {tab === 'moderate' && (
              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                <div className="space-y-2">
                  <h3
                    className={`font-display text-base font-bold ${
                      isLight ? 'text-zinc-950' : 'text-white'
                    }`}
                  >
                    Run Authorized Site Moderation Scan
                  </h3>
                  <p
                    className={`text-xs leading-relaxed ${
                      isLight ? 'text-zinc-600' : 'text-zinc-400'
                    }`}
                  >
                    Agnes inspects your authorized attendance, work submissions, payment records,
                    and disputes to flag contradictions or exploitation risks. Consequential actions
                    always escalate to human review.
                  </p>
                </div>

                <div className="space-y-2">
                  <label
                    className={`block text-xs font-medium ${
                      isLight ? 'text-zinc-700' : 'text-zinc-400'
                    }`}
                  >
                    Audit Scope
                  </label>
                  <select
                    value={modScope}
                    onChange={(e) => setModScope(e.target.value)}
                    className={`w-full rounded-lg px-3 py-2.5 text-sm ${
                      isLight ? 'bb-glass-light-input' : 'bb-glass-dark-input'
                    }`}
                  >
                    <option value="Full Attendance, Work & Wage Audit">
                      Full Attendance, Work &amp; Wage Audit
                    </option>
                    <option value="Attendance Discrepancy Check">
                      Attendance Discrepancy Check
                    </option>
                    <option value="Wage Payment & Failure Analysis">
                      Wage Payment &amp; Failure Analysis
                    </option>
                    <option value="Dispute Contradiction Review">
                      Dispute Contradiction Review
                    </option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleRunModeration}
                  disabled={modLoading}
                  className={`w-full py-2.5 px-4 rounded-lg disabled:opacity-50 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-red-700 hover:bg-red-800 text-white'
                      : 'bg-red-600 hover:bg-red-500 text-white'
                  }`}
                >
                  {modLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Analyzing Site Records...</span>
                    </>
                  ) : (
                    <>
                      <Shield className="w-4 h-4" />
                      <span>Run Agnes Moderation Audit</span>
                    </>
                  )}
                </button>

                {modResult && (
                  <div
                    className={`rounded-xl p-5 space-y-4 ${
                      isLight ? 'bb-glass-light' : 'bb-glass-dark-subtle'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between gap-2 border-b pb-3 ${
                        isLight ? 'border-zinc-900/10' : 'border-white/10'
                      }`}
                    >
                      <span
                        className={`text-sm font-semibold ${
                          isLight ? 'text-zinc-950' : 'text-white'
                        }`}
                      >
                        {modResult.category}
                      </span>
                      <StatusText status={modResult.riskLevel} theme={theme} />
                    </div>
                    <p
                      className={`text-sm leading-relaxed ${
                        isLight ? 'text-zinc-700' : 'text-zinc-300'
                      }`}
                    >
                      {modResult.summary}
                    </p>
                    {modResult.contradictions.length > 0 && (
                      <div className="space-y-1.5">
                        <div
                          className={`text-xs font-medium ${
                            isLight ? 'text-zinc-600' : 'text-zinc-400'
                          }`}
                        >
                          Detected Discrepancies
                        </div>
                        <ul
                          className={`space-y-1 text-xs list-disc pl-4 ${
                            isLight ? 'text-zinc-700' : 'text-zinc-300'
                          }`}
                        >
                          {modResult.contradictions.map((c, idx) => (
                            <li key={idx}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div
                      className={`pt-2 border-t space-y-1 ${
                        isLight ? 'border-zinc-900/10' : 'border-white/10'
                      }`}
                    >
                      <div
                        className={`text-xs font-medium ${
                          isLight ? 'text-zinc-600' : 'text-zinc-400'
                        }`}
                      >
                        Recommended Action
                      </div>
                      <p className={`text-xs ${isLight ? 'text-zinc-800' : 'text-zinc-200'}`}>
                        {modResult.recommendedAction}
                      </p>
                    </div>
                    <div
                      className={`text-xs font-medium ${
                        isLight ? 'text-amber-700' : 'text-amber-400'
                      }`}
                    >
                      {modResult.requiresHumanReview
                        ? 'Escalated: Consequential review requires human verification before enforcement.'
                        : 'Low-risk classification logged to append-only Agnes audit trail.'}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Agnes Vision */}
            {tab === 'vision' && (
              <form
                onSubmit={handleRunVision}
                className="flex-1 overflow-y-auto px-6 py-5 space-y-5"
              >
                <div className="space-y-2">
                  <h3
                    className={`font-display text-base font-bold flex items-center gap-2 ${
                      isLight ? 'text-zinc-950' : 'text-white'
                    }`}
                  >
                    <Eye className={`w-4 h-4 ${isLight ? 'text-red-700' : 'text-red-400'}`} />
                    <span>Agnes Vision Inspection</span>
                  </h3>
                  <p
                    className={`text-xs leading-relaxed ${
                      isLight ? 'text-zinc-600' : 'text-zinc-400'
                    }`}
                  >
                    Upload site work-proof photos or verification images for discrepancy checks. AI
                    inspection assists human review only and never makes automated decisions on
                    wages, disputes, or worker eligibility.
                  </p>
                </div>

                <div className="space-y-2">
                  <label
                    className={`block text-xs font-medium ${
                      isLight ? 'text-zinc-700' : 'text-zinc-400'
                    }`}
                  >
                    Inspection Mode
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setVisionType('work_proof')}
                      className={`px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        visionType === 'work_proof'
                          ? isLight
                            ? 'bg-red-50 border-red-700 text-red-800 font-semibold'
                            : 'bg-red-600/15 border-red-500 text-red-300 font-semibold'
                          : isLight
                            ? 'bg-white border-zinc-900/12 text-zinc-600 hover:text-zinc-950'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      Site Work Proof
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisionType('identity_document_assist')}
                      className={`px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        visionType === 'identity_document_assist'
                          ? isLight
                            ? 'bg-red-50 border-red-700 text-red-800 font-semibold'
                            : 'bg-red-600/15 border-red-500 text-red-300 font-semibold'
                          : isLight
                            ? 'bg-white border-zinc-900/12 text-zinc-600 hover:text-zinc-950'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      Document Review Assist
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    className={`block text-xs font-medium ${
                      isLight ? 'text-zinc-700' : 'text-zinc-400'
                    }`}
                  >
                    Work / Verification Note
                  </label>
                  <input
                    type="text"
                    value={visionNote}
                    onChange={(e) => setVisionNote(e.target.value)}
                    placeholder="e.g., Level 6 rebar tying completed or photo clarity check"
                    maxLength={500}
                    className={`w-full rounded-lg px-3.5 py-2.5 text-sm ${
                      isLight
                        ? 'bb-glass-light-input placeholder:text-zinc-400'
                        : 'bb-glass-dark-input placeholder:text-zinc-500'
                    }`}
                  />
                </div>

                <label
                  className={`block border border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                    isLight
                      ? 'border-zinc-900/20 hover:border-red-700 bg-[#FAF9F6]'
                      : 'border-white/20 hover:border-red-500 bg-white/[0.03]'
                  }`}
                >
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <Upload
                    className={`w-6 h-6 mx-auto mb-2 ${
                      isLight ? 'text-zinc-500' : 'text-zinc-400'
                    }`}
                  />
                  <div
                    className={`text-sm font-medium ${
                      isLight ? 'text-zinc-950' : 'text-white'
                    }`}
                  >
                    {visionFile ? visionFile.name : 'Select Image (JPEG, PNG, WebP)'}
                  </div>
                  <div
                    className={`text-xs mt-1 ${
                      isLight ? 'text-zinc-500' : 'text-zinc-500'
                    }`}
                  >
                    Max 4 MB · Images are inspected in memory and not stored raw in Firestore
                  </div>
                </label>

                <button
                  type="submit"
                  disabled={visionLoading || !visionFile}
                  className={`w-full py-2.5 px-4 rounded-lg disabled:opacity-50 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-red-700 hover:bg-red-800 text-white'
                      : 'bg-red-600 hover:bg-red-500 text-white'
                  }`}
                >
                  {visionLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Inspecting Visual Evidence...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4" />
                      <span>Run Agnes Vision</span>
                    </>
                  )}
                </button>

                {visionResult && (
                  <div
                    className={`rounded-xl p-5 space-y-3 ${
                      isLight ? 'bb-glass-light' : 'bb-glass-dark-subtle'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between border-b pb-2 ${
                        isLight ? 'border-zinc-900/10' : 'border-white/10'
                      }`}
                    >
                      <span
                        className={`text-xs font-medium ${
                          isLight ? 'text-zinc-600' : 'text-zinc-400'
                        }`}
                      >
                        {visionResult.qualityAssessment}
                      </span>
                      <StatusText status={visionResult.recommendedStatus} theme={theme} />
                    </div>
                    <p
                      className={`text-sm leading-relaxed ${
                        isLight ? 'text-zinc-800' : 'text-zinc-200'
                      }`}
                    >
                      {visionResult.observations}
                    </p>
                    {visionResult.discrepancyFlags.length > 0 && (
                      <ul
                        className={`text-xs list-disc pl-4 space-y-1 ${
                          isLight ? 'text-amber-700' : 'text-amber-300'
                        }`}
                      >
                        {visionResult.discrepancyFlags.map((flag, i) => (
                          <li key={i}>{flag}</li>
                        ))}
                      </ul>
                    )}
                    <p
                      className={`text-xs pt-2 border-t ${
                        isLight
                          ? 'text-zinc-500 border-zinc-900/10'
                          : 'text-zinc-500 border-white/10'
                      }`}
                    >
                      {visionResult.disclaimer}
                    </p>
                  </div>
                )}
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
