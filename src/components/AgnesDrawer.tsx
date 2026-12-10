import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Camera,
  Eye,
  Loader2,
  Shield,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import {
  askAgnesApi,
  runAgnesModerationApi,
  runAgnesVisionApi,
} from '../services/apiClient';
import { saveAgnesCaseAndAudit } from '../services/firestoreService';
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
  const [messages, setMessages] = useState<AgnesChatMessage[]>([
    {
      sender: 'agnes',
      text: getRoleGreeting(role, userName),
    },
  ]);
  const [sending, setSending] = useState(false);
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

  // Play brief welcoming gesture whenever the assistant panel opens + Escape close
  useEffect(() => {
    if (!open) return;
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
  }, [open, onClose]);

  // Reset greeting if role changes (e.g., admin preview switcher)
  useEffect(() => {
    setMessages([{ sender: 'agnes', text: getRoleGreeting(role, userName) }]);
  }, [role, userName]);

  const flashMood = (mood: AgnesState, durationMs = 2600) => {
    setTransientMood(mood);
    window.setTimeout(() => {
      setTransientMood((curr) => (curr === mood ? null : curr));
    }, durationMs);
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

  const sendMessageText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;
    setInput('');
    setError(null);
    const nextHistory = [...messages, { sender: 'user' as const, text }];
    setMessages(nextHistory);
    setSending(true);
    try {
      const res = await askAgnesApi({
        role,
        userName,
        message: text,
        history: nextHistory,
        contextSummary,
      });
      setMessages((prev) => [...prev, { sender: 'agnes', text: res.reply }]);
      flashMood('success', 2200);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Agnes AI service is currently unavailable. Please try again shortly.',
      );
    } finally {
      setSending(false);
    }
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
    } finally {
      setVisionLoading(false);
    }
  };

  const quickPrompts = getRoleSuggestedActions(role);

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
              className={`px-6 py-3 border-b flex items-center gap-2 ${
                isLight ? 'border-zinc-900/10 bg-[#FAF9F6]' : 'border-white/10 bg-[#0B0C12]'
              }`}
            >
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
