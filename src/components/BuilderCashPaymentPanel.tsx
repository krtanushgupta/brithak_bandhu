import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { initiateCashPaymentApi, listBuilderCashPaymentsApi } from '../services/apiClient';
import { OtpDigitInput } from './ui/OtpDigitInput';
import type {
  CashPaymentStatus,
  CashPaymentTransactionDto,
  ProjectRecord,
  SiteAssignment,
} from '../types';

interface BuilderCashPaymentPanelProps {
  activeUid: string;
  builderName: string;
  defaultPhone?: string;
  canSwitchDemoPersonas: boolean;
  projects: ProjectRecord[];
  assignments: SiteAssignment[];
}

interface WorkerChoice {
  key: string;
  workerId: string;
  workerName: string;
  siteId: string;
  siteName: string;
  suggestedWageInr: number;
  trade: string;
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

function statusPillClass(status: CashPaymentStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'DISPUTED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    case 'NO_RESPONSE':
      return 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35';
    default:
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cash_${crypto.randomUUID()}`;
  }
  return `cash_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function BuilderCashPaymentPanel({
  activeUid,
  builderName,
  defaultPhone,
  canSwitchDemoPersonas,
  projects,
  assignments,
}: BuilderCashPaymentPanelProps) {
  const workerChoices = useMemo<WorkerChoice[]>(() => {
    const list: WorkerChoice[] = [];
    const seenIds = new Set<string>();

    // In single-account preview/demo mode, always expose the exact worker IDs
    // used by Skilled Worker & Profile-Less Dihadi Worker personas so end-to-end
    // OTP generation → Pay by Cash → Confirm/Dispute works seamlessly.
    if (canSwitchDemoPersonas && activeUid) {
      const primarySite = projects[0];
      const skilledId = `${activeUid}::skilled`;
      const dihadiId = `${activeUid}::dihadi`;
      list.push({
        key: skilledId,
        workerId: skilledId,
        workerName: 'Ramesh Kumar (Skilled Mason)',
        siteId: primarySite?.id || 'site-horizon-towers',
        siteName: primarySite?.name || 'Horizon Heights Tower B',
        suggestedWageInr: 950,
        trade: 'Master Mason',
      });
      seenIds.add(skilledId);
      list.push({
        key: dihadiId,
        workerId: dihadiId,
        workerName: 'Babu Lal (Profile-Less Dihadi)',
        siteId: primarySite?.id || 'site-horizon-towers',
        siteName: primarySite?.name || 'Horizon Heights Tower B',
        suggestedWageInr: 650,
        trade: 'General Dihadi',
      });
      seenIds.add(dihadiId);
    }

    for (const a of assignments) {
      if (!a.workerId || seenIds.has(a.workerId)) continue;
      seenIds.add(a.workerId);
      list.push({
        key: a.id,
        workerId: a.workerId,
        workerName: a.workerName,
        siteId: a.projectId,
        siteName: a.projectName,
        suggestedWageInr: a.dailyWageInr || 850,
        trade: a.trade,
      });
    }

    if (list.length === 0 && activeUid) {
      list.push({
        key: activeUid,
        workerId: activeUid,
        workerName: 'Assigned Site Worker',
        siteId: projects[0]?.id || 'site-primary',
        siteName: projects[0]?.name || 'Primary Construction Site',
        suggestedWageInr: 850,
        trade: 'Site Workforce',
      });
    }

    return list;
  }, [activeUid, assignments, canSwitchDemoPersonas, projects]);

  const [selectedKey, setSelectedKey] = useState<string>('');
  const [workerPhone, setWorkerPhone] = useState<string>(defaultPhone || '+917563965747');
  const [amountInput, setAmountInput] = useState<string>('950');
  const [siteNameOverride, setSiteNameOverride] = useState<string>('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Builder cash payment history
  const [transactions, setTransactions] = useState<CashPaymentTransactionDto[]>([]);
  const [loadingTx, setLoadingTx] = useState(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (defaultPhone && workerPhone === '+917563965747') {
      setWorkerPhone(defaultPhone);
    }
  }, [defaultPhone, workerPhone]);

  useEffect(() => {
    if (workerChoices.length > 0 && !workerChoices.some((w) => w.key === selectedKey)) {
      const first = workerChoices[0];
      setSelectedKey(first.key);
      setAmountInput(String(first.suggestedWageInr));
      setSiteNameOverride(first.siteName);
    }
  }, [workerChoices, selectedKey]);

  const selectedWorker = useMemo(
    () => workerChoices.find((w) => w.key === selectedKey) || workerChoices[0] || null,
    [workerChoices, selectedKey],
  );

  const loadBuilderTransactions = useCallback(async () => {
    setLoadingTx(true);
    try {
      const res = await listBuilderCashPaymentsApi();
      setTransactions(res.transactions);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load cash payment records.',
      });
    } finally {
      setLoadingTx(false);
    }
  }, []);

  useEffect(() => {
    void loadBuilderTransactions();
  }, [loadBuilderTransactions]);

  const handleOpenOtpModal = (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setModalError(null);
    const amount = Number(amountInput);
    if (!selectedWorker) {
      setBanner({ type: 'err', text: 'Select a worker before initiating cash payment.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setBanner({ type: 'err', text: 'Enter a valid cash amount in ₹ greater than zero.' });
      return;
    }
    if (!workerPhone.trim()) {
      setBanner({
        type: 'err',
        text: "Enter the worker's mobile number (E.164) for the delayed Twilio SMS confirmation.",
      });
      return;
    }
    setOtpInput('');
    setIdempotencyKey(createIdempotencyKey());
    setModalOpen(true);
  };

  const handleSubmitCashPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorker || submitting) return;
    setModalError(null);
    setSubmitting(true);
    try {
      const res = await initiateCashPaymentApi({
        workerId: selectedWorker.workerId,
        workerName: selectedWorker.workerName,
        workerPhone: workerPhone.trim(),
        builderName,
        siteId: selectedWorker.siteId,
        siteName: siteNameOverride.trim() || selectedWorker.siteName,
        amountInr: Number(amountInput),
        otpCode: otpInput.trim(),
        idempotencyKey: idempotencyKey || createIdempotencyKey(),
      });
      setModalOpen(false);
      setOtpInput('');
      setBanner({
        type: 'ok',
        text: `${res.message} Reference: ${res.transaction.transactionReference}.`,
      });
      await loadBuilderTransactions();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Cash payment OTP verification failed.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Stage 1 Builder Cash Payment Initiation Card */}
      <section className="p-6 rounded-2xl bb-glass-dark border border-white/10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-red-400">
              <Banknote className="w-3.5 h-3.5" />
              <span>Two-Stage Fraud-Resistant Cash Wage Verification</span>
            </div>
            <h3 className="font-display text-lg font-bold text-white mt-0.5">
              Pay by Cash (Worker OTP + Delayed SMS Confirmation)
            </h3>
            <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
              Stage 1 verifies the worker&apos;s live single-use 6-digit Cash OTP. Stage 2
              automatically schedules a Twilio SMS confirmation to the worker 2–3 hours later to
              confirm cash receipt or flag a dispute.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadBuilderTransactions()}
            disabled={loadingTx}
            className="px-3 py-2 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTx ? 'animate-spin' : ''}`} />
            <span>Refresh Ledger</span>
          </button>
        </div>

        {banner && (
          <div
            role="status"
            className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${
              banner.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
            }`}
          >
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        <form onSubmit={handleOpenOtpModal} className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4 space-y-1.5">
            <label htmlFor="cash-worker-select" className="block text-xs font-medium text-zinc-300">
              Select Worker
            </label>
            <select
              id="cash-worker-select"
              value={selectedKey}
              onChange={(e) => {
                const nextKey = e.target.value;
                setSelectedKey(nextKey);
                const found = workerChoices.find((w) => w.key === nextKey);
                if (found) {
                  setAmountInput(String(found.suggestedWageInr));
                  setSiteNameOverride(found.siteName);
                }
              }}
              className="w-full px-3 py-2.5 bg-[#0B0B0F] border border-white/15 rounded-xl text-sm text-white focus:outline-none focus:border-red-500"
            >
              {workerChoices.map((w) => (
                <option key={w.key} value={w.key}>
                  {w.workerName} · {w.trade}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 space-y-1.5">
            <label htmlFor="cash-site-name" className="block text-xs font-medium text-zinc-300">
              Construction Site
            </label>
            <input
              id="cash-site-name"
              type="text"
              required
              value={siteNameOverride}
              onChange={(e) => setSiteNameOverride(e.target.value)}
              placeholder="Horizon Heights Tower B"
              className="w-full px-3 py-2.5 bg-[#0B0B0F] border border-white/15 rounded-xl text-sm text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div className="md:col-span-3 space-y-1.5">
            <label htmlFor="cash-worker-phone" className="block text-xs font-medium text-zinc-300">
              Worker Mobile (Twilio SMS)
            </label>
            <input
              id="cash-worker-phone"
              type="tel"
              required
              value={workerPhone}
              onChange={(e) => setWorkerPhone(e.target.value)}
              placeholder="+917563965747"
              className="w-full px-3 py-2.5 bg-[#0B0B0F] border border-white/15 rounded-xl text-sm font-mono text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <label htmlFor="cash-amount-inr" className="block text-xs font-medium text-zinc-300">
              Amount (₹)
            </label>
            <input
              id="cash-amount-inr"
              type="number"
              min={1}
              step="1"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="w-full px-3 py-2.5 bg-[#0B0B0F] border border-white/15 rounded-xl text-sm font-mono text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div className="md:col-span-12 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-zinc-400">
              Ask the worker to generate their 6-digit Cash Payment OTP in their Worker Portal
              before clicking <strong className="text-zinc-200">Pay by Cash</strong>.
            </p>
            <button
              type="submit"
              className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
            >
              <Banknote className="w-4 h-4" />
              <span>Pay by Cash</span>
            </button>
          </div>
        </form>
      </section>

      {/* Builder Cash Payment Transactions Table */}
      <section className="p-6 rounded-2xl bb-glass-dark border border-white/10 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h4 className="font-display text-base font-bold text-white">
            Recorded Cash Wage Transactions ({transactions.length})
          </h4>
          <span className="text-xs font-mono text-zinc-500">
            Status updates automatically upon worker response or deadline expiry
          </span>
        </div>

        {loadingTx ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-red-500" />
            <span>Loading cash transactions...</span>
          </div>
        ) : transactions.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            No cash payments initiated yet. Use the form above to verify a worker&apos;s Cash OTP
            and record a cash wage handover.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-zinc-400">
                  <th className="py-2.5 pr-4 font-semibold">Reference</th>
                  <th className="py-2.5 pr-4 font-semibold">Worker &amp; Site</th>
                  <th className="py-2.5 pr-4 font-semibold">Amount</th>
                  <th className="py-2.5 pr-4 font-semibold">Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Twilio SMS Alert</th>
                  <th className="py-2.5 font-semibold">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {transactions.map((tx) => (
                  <tr key={tx.id} className="text-zinc-200">
                    <td className="py-3 pr-4 font-mono font-semibold text-white whitespace-nowrap">
                      {tx.transactionReference}
                    </td>
                    <td className="py-3 pr-4">
                      <div className="font-medium text-white">{tx.workerName}</div>
                      <div className="text-zinc-400">{tx.siteName}</div>
                    </td>
                    <td className="py-3 pr-4 font-mono font-bold text-white whitespace-nowrap">
                      ₹{tx.amountInr.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${statusPillClass(tx.status)}`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      {tx.notification ? (
                        <div className="space-y-0.5">
                          <span className="font-mono text-[11px] text-zinc-200">
                            {tx.notification.deliveryStatus}
                          </span>
                          <div className="text-[11px] text-zinc-500 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>
                              {tx.notification.sentAt
                                ? formatDateTime(tx.notification.sentAt)
                                : `Scheduled ${formatDateTime(tx.notification.scheduledAt)}`}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="py-3 text-zinc-400 whitespace-nowrap">
                      {formatDateTime(tx.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Worker Cash OTP Verification Modal */}
      {modalOpen && selectedWorker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="builder-cash-otp-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#111116] border border-white/15 shadow-2xl overflow-hidden text-white">
            <div className="h-[3px] w-full bb-crimson-gradient" aria-hidden="true" />
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-red-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Stage 1 Cash Handover Verification</span>
                  </div>
                  <h3
                    id="builder-cash-otp-modal-title"
                    className="font-display text-xl font-bold text-white mt-1"
                  >
                    Enter Worker&apos;s 6-Digit Cash OTP
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => !submitting && setModalOpen(false)}
                  aria-label="Close Cash OTP modal"
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Worker</span>
                  <span className="font-semibold text-white">{selectedWorker.workerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Site</span>
                  <span className="text-zinc-200">{siteNameOverride || selectedWorker.siteName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Agreed Cash Amount</span>
                  <span className="font-mono font-bold text-emerald-400">
                    ₹{Number(amountInput).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">SMS Confirmation Target</span>
                  <span className="font-mono text-zinc-200">{workerPhone}</span>
                </div>
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              <form onSubmit={handleSubmitCashPayment} className="space-y-4">
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-zinc-300">
                    Worker&apos;s Single-Use 6-Digit Cash OTP
                  </span>
                  <OtpDigitInput
                    value={otpInput}
                    onChange={(val) => {
                      setOtpInput(val);
                      if (modalError) setModalError(null);
                    }}
                    disabled={submitting}
                    theme="glass"
                    idPrefix="builder-cash-otp"
                    autoFocus
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl border border-white/15 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || otpInput.length !== 6}
                    className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying OTP...</span>
                      </>
                    ) : (
                      <span>Verify OTP &amp; Record Cash Payment</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
