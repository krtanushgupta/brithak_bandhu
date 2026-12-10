import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  MessageSquareWarning,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  confirmCashPaymentApi,
  disputeCashPaymentApi,
  generateWorkerCashOtpApi,
  getActiveWorkerCashOtpApi,
  listWorkerCashPaymentsApi,
} from '../services/apiClient';
import type {
  ActiveWorkerCashOtpMeta,
  CashPaymentStatus,
  CashPaymentTransactionDto,
  WorkerCashOtpResponse,
} from '../types';

interface WorkerCashVerificationPanelProps {
  workerId: string;
  workerName: string;
  onStatusChanged?: () => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCountdown(expiresAt: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function statusBadge(status: CashPaymentStatus): { label: string; className: string } {
  switch (status) {
    case 'CONFIRMED':
      return {
        label: 'CONFIRMED',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      };
    case 'DISPUTED':
      return {
        label: 'DISPUTED',
        className: 'bg-rose-50 text-rose-800 border-rose-300',
      };
    case 'NO_RESPONSE':
      return {
        label: 'NO RESPONSE',
        className: 'bg-zinc-100 text-zinc-700 border-zinc-300',
      };
    default:
      return {
        label: 'AWAITING YOUR CONFIRMATION',
        className: 'bg-amber-50 text-amber-900 border-amber-300',
      };
  }
}

export function WorkerCashVerificationPanel({
  workerId,
  workerName,
  onStatusChanged,
}: WorkerCashVerificationPanelProps) {
  const [issuedOtp, setIssuedOtp] = useState<WorkerCashOtpResponse | null>(null);
  const [activeOtpMeta, setActiveOtpMeta] = useState<ActiveWorkerCashOtpMeta | null>(null);
  const [generatingOtp, setGeneratingOtp] = useState(false);
  const [copiedOtp, setCopiedOtp] = useState(false);

  const [transactions, setTransactions] = useState<CashPaymentTransactionDto[]>([]);
  const [loadingTx, setLoadingTx] = useState(true);
  const [busyTxId, setBusyTxId] = useState<string | null>(null);
  const [disputeOpenId, setDisputeOpenId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadCashState = useCallback(async () => {
    if (!workerId) {
      setLoadingTx(false);
      return;
    }
    setLoadingTx(true);
    try {
      const [metaRes, txRes] = await Promise.all([
        getActiveWorkerCashOtpApi(workerId).catch(() => ({ activeOtp: null })),
        listWorkerCashPaymentsApi(workerId),
      ]);
      setActiveOtpMeta(metaRes.activeOtp);
      setTransactions(txRes.transactions);
      if (!metaRes.activeOtp) {
        setIssuedOtp(null);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load cash payment verification records.',
      });
    } finally {
      setLoadingTx(false);
    }
  }, [workerId]);

  useEffect(() => {
    setIssuedOtp(null);
    setDisputeOpenId(null);
    setDisputeReason('');
    setFeedback(null);
    void loadCashState();
  }, [loadCashState]);

  useEffect(() => {
    if (!issuedOtp && !activeOtpMeta) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [issuedOtp, activeOtpMeta]);

  const handleGenerateOtp = async () => {
    if (generatingOtp || !workerId) return;
    setGeneratingOtp(true);
    setFeedback(null);
    setCopiedOtp(false);
    try {
      const otpRes = await generateWorkerCashOtpApi({ workerId, workerName });
      setIssuedOtp(otpRes);
      setActiveOtpMeta({
        otpId: otpRes.otpId,
        workerId: otpRes.workerId,
        expiresAt: otpRes.expiresAt,
        attemptsUsed: 0,
        maxAttempts: 5,
        createdAt: otpRes.createdAt,
      });
      setFeedback({
        type: 'ok',
        text: 'Single-use 6-digit Cash Payment OTP generated. Share it with your builder only while receiving cash.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to generate cash payment OTP.',
      });
    } finally {
      setGeneratingOtp(false);
    }
  };

  const handleCopyOtp = async () => {
    if (!issuedOtp?.code) return;
    try {
      await navigator.clipboard.writeText(issuedOtp.code);
      setCopiedOtp(true);
      window.setTimeout(() => setCopiedOtp(false), 2000);
    } catch {
      // Clipboard unavailable in restricted frame
    }
  };

  const handleConfirm = async (tx: CashPaymentTransactionDto) => {
    if (busyTxId) return;
    setBusyTxId(tx.id);
    setFeedback(null);
    try {
      const res = await confirmCashPaymentApi(tx.id, workerId);
      setFeedback({ type: 'ok', text: res.message });
      await loadCashState();
      onStatusChanged?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to confirm cash payment.',
      });
    } finally {
      setBusyTxId(null);
    }
  };

  const handleSubmitDispute = async (tx: CashPaymentTransactionDto) => {
    if (busyTxId) return;
    const trimmed =
      disputeReason.trim() ||
      'Worker reported that the recorded cash wage payment was not received.';
    setBusyTxId(tx.id);
    setFeedback(null);
    try {
      const res = await disputeCashPaymentApi(tx.id, trimmed, workerId);
      setDisputeOpenId(null);
      setDisputeReason('');
      setFeedback({ type: 'ok', text: res.message });
      await loadCashState();
      onStatusChanged?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit payment dispute.',
      });
    } finally {
      setBusyTxId(null);
    }
  };

  const awaitingCount = transactions.filter((t) => t.status === 'AWAITING_WORKER_CONFIRMATION').length;
  const activeExpiry = issuedOtp?.expiresAt || activeOtpMeta?.expiresAt || null;
  const isOtpExpired = activeExpiry ? new Date(activeExpiry).getTime() <= nowMs : false;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Stage 1: Worker Cash Payment OTP Generator */}
      <section className="p-6 rounded-2xl bb-glass-light-elevated border border-zinc-900/10 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-red-700">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Stage 1 · Worker Cash Handover OTP</span>
            </div>
            <h2 className="font-display text-xl font-bold text-zinc-950">
              Cash Payment Verification Code
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600 max-w-2xl">
              Generate a single-use, 10-minute 6-digit code exclusively for your worker account.
              Your builder must enter this code before recording any cash payment to you.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateOtp}
            disabled={generatingOtp || !workerId}
            className="px-4 py-2.5 bg-red-700 hover:bg-red-800 disabled:opacity-55 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors shrink-0 cursor-pointer"
          >
            {generatingOtp ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Generating...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>{issuedOtp && !isOtpExpired ? 'Generate Fresh OTP' : 'Generate 6-Digit Cash OTP'}</span>
              </>
            )}
          </button>
        </div>

        {issuedOtp && !isOtpExpired ? (
          <div className="p-5 rounded-xl bg-white border-2 border-red-700/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                Your Active Single-Use Cash OTP ({workerName})
              </div>
              <div
                data-testid="worker-cash-otp-code"
                className="font-mono text-3xl sm:text-4xl font-extrabold tracking-[0.28em] text-zinc-950 select-all"
              >
                {issuedOtp.code}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-600 pt-1">
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-red-700">
                  <Clock className="w-3.5 h-3.5" />
                  Expires in {formatCountdown(issuedOtp.expiresAt, nowMs)}
                </span>
                <span>·</span>
                <span>Single-use · Separate from Login OTP</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyOtp}
              className="px-3.5 py-2 rounded-lg border border-zinc-900/15 bg-zinc-50 hover:bg-zinc-100 text-xs font-semibold text-zinc-900 inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-center"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedOtp ? 'Copied' : 'Copy Code'}</span>
            </button>
          </div>
        ) : activeOtpMeta && !isOtpExpired ? (
          <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
            <div className="space-y-0.5">
              <p className="font-semibold">
                An active cash payment OTP exists for this account (expires in{' '}
                <span className="font-mono">{formatCountdown(activeOtpMeta.expiresAt, nowMs)}</span>).
              </p>
              <p className="text-amber-800">
                For security, generated codes are stored as salted hashes and never re-displayed after leaving the screen. Click &quot;Generate 6-Digit Cash OTP&quot; to issue a new visible code.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-zinc-950/[0.03] border border-zinc-900/10 text-xs text-zinc-600">
            No active cash OTP right now. Click <strong className="text-zinc-900">Generate 6-Digit Cash OTP</strong> when your builder is ready to hand over cash wages.
          </div>
        )}
      </section>

      {/* Stage 2: Cash Payment Confirmations & Dispute Controls */}
      <section className="p-6 rounded-2xl bb-glass-light-elevated border border-zinc-900/10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-600">
              <Banknote className="w-3.5 h-3.5 text-emerald-700" />
              <span>Stage 2 · Delayed Cash Receipt Verification</span>
            </div>
            <h2 className="font-display text-xl font-bold text-zinc-950 mt-0.5">
              Cash Payment Confirmations
              {awaitingCount > 0 && (
                <span className="ml-2 font-mono text-sm font-semibold text-amber-800">
                  ({awaitingCount} awaiting your response)
                </span>
              )}
            </h2>
            <p className="text-xs text-zinc-600 mt-0.5">
              After a builder records a cash handover, you also receive a delayed Twilio SMS reminder. Confirm only if you actually received the cash in hand.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadCashState()}
            disabled={loadingTx}
            className="px-3 py-2 rounded-lg border border-zinc-900/15 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTx ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {loadingTx ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-500">
            <Loader2 className="w-4 h-4 animate-spin text-red-700" />
            <span>Loading cash payment records...</span>
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-6 text-sm text-zinc-600">
            No cash payments have been recorded for your worker account yet.
          </div>
        ) : (
          <div className="space-y-4">
            {transactions.map((tx) => {
              const badge = statusBadge(tx.status);
              const isAwaiting = tx.status === 'AWAITING_WORKER_CONFIRMATION';
              const isBusy = busyTxId === tx.id;

              return (
                <article
                  key={tx.id}
                  className={`p-5 rounded-xl border space-y-4 transition-colors ${
                    isAwaiting
                      ? 'bg-amber-50/40 border-amber-300/80'
                      : tx.status === 'DISPUTED'
                        ? 'bg-rose-50/40 border-rose-200'
                        : 'bg-white border-zinc-900/10'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-zinc-900 bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200">
                          {tx.transactionReference}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-zinc-900 text-white">
                          {tx.paymentMethod}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-zinc-950">
                        {tx.siteName} · Paid by {tx.builderName}
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600">
                        <span>Recorded: {formatDateTime(tx.createdAt)}</span>
                        <span>Response Deadline: {formatDateTime(tx.responseDeadlineAt)}</span>
                        {tx.notification && (
                          <span>
                            SMS Alert:{' '}
                            <strong className="font-mono text-zinc-800">
                              {tx.notification.deliveryStatus}
                            </strong>
                            {tx.notification.deliveryStatus === 'SCHEDULED'
                              ? ` (scheduled ${formatDateTime(tx.notification.scheduledAt)})`
                              : tx.notification.sentAt
                                ? ` (sent ${formatDateTime(tx.notification.sentAt)})`
                                : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="sm:text-right shrink-0">
                      <div className="font-mono text-2xl font-extrabold text-zinc-950 tabular-nums">
                        ₹{tx.amountInr.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[11px] text-zinc-500">Cash Handover Amount</div>
                    </div>
                  </div>

                  {isAwaiting && (
                    <div className="pt-3 border-t border-zinc-900/10 space-y-3">
                      <p className="text-xs font-medium text-zinc-800">
                        Did you physically receive{' '}
                        <strong className="font-mono">₹{tx.amountInr.toLocaleString('en-IN')}</strong>{' '}
                        in cash from <strong>{tx.builderName}</strong>?
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleConfirm(tx)}
                          className="flex-1 py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-55 text-white text-xs sm:text-sm font-bold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4" />
                          )}
                          <span>YES, I RECEIVED THE PAYMENT</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setDisputeOpenId(disputeOpenId === tx.id ? null : tx.id);
                            setDisputeReason('');
                          }}
                          className="flex-1 py-2.5 px-4 bg-rose-700 hover:bg-rose-800 disabled:opacity-55 text-white text-xs sm:text-sm font-bold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          <MessageSquareWarning className="w-4 h-4" />
                          <span>NO, I DID NOT RECEIVE THE PAYMENT</span>
                        </button>
                      </div>

                      {disputeOpenId === tx.id && (
                        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5">
                          <label
                            htmlFor={`dispute-reason-${tx.id}`}
                            className="block text-xs font-semibold text-rose-950"
                          >
                            Explain what happened (optional — opens an Admin-monitored dispute):
                          </label>
                          <textarea
                            id={`dispute-reason-${tx.id}`}
                            rows={2}
                            value={disputeReason}
                            onChange={(e) => setDisputeReason(e.target.value)}
                            placeholder="Example: Builder asked for OTP earlier but has not handed over the cash yet."
                            className="w-full px-3 py-2 bg-white border border-rose-300 rounded-lg text-xs text-zinc-900 focus:outline-none focus:border-rose-600"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setDisputeOpenId(null)}
                              className="px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSubmitDispute(tx)}
                              className="px-4 py-1.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-55 text-white text-xs font-bold rounded-lg cursor-pointer"
                            >
                              {isBusy ? 'Submitting Dispute...' : 'Confirm & Open Dispute'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {tx.status === 'CONFIRMED' && (
                    <div className="pt-2 border-t border-emerald-200/80 text-xs text-emerald-900 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        Confirmed received on <strong>{formatDateTime(tx.workerConfirmedAt)}</strong>.
                      </span>
                    </div>
                  )}

                  {tx.status === 'DISPUTED' && (
                    <div className="pt-2 border-t border-rose-200 text-xs text-rose-900 space-y-1">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                        <span>
                          Dispute Logged ({tx.disputeStatus || 'OPEN'}) on{' '}
                          {formatDateTime(tx.workerConfirmedAt || tx.updatedAt)} — Admin &amp;
                          Builder alerted.
                        </span>
                      </div>
                      {tx.disputeReason && (
                        <p className="text-rose-800 pl-5">Reason: {tx.disputeReason}</p>
                      )}
                    </div>
                  )}

                  {tx.status === 'NO_RESPONSE' && (
                    <div className="pt-2 border-t border-zinc-200 text-xs text-zinc-700">
                      Response window expired without worker confirmation. Marked <strong>NO_RESPONSE</strong> (never auto-confirmed).
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
