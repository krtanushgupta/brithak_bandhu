import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  listAdminCashAuditLogsApi,
  listAdminCashPaymentsApi,
  updateAdminCashDisputeApi,
} from '../services/apiClient';
import type {
  CashDisputeStatus,
  CashPaymentAuditLogDto,
  CashPaymentStatus,
  CashPaymentTransactionDto,
} from '../types';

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

export function AdminCashAuditPanel() {
  const [statusFilter, setStatusFilter] = useState<'ALL' | CashPaymentStatus>('ALL');
  const [transactions, setTransactions] = useState<CashPaymentTransactionDto[]>([]);
  const [summary, setSummary] = useState({
    total: 0,
    awaitingConfirmation: 0,
    confirmed: 0,
    disputed: 0,
    noResponse: 0,
    totalAmountInr: 0,
  });
  const [auditLogs, setAuditLogs] = useState<CashPaymentAuditLogDto[]>([]);
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatingDisputeId, setUpdatingDisputeId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [txRes, logsRes] = await Promise.all([
        listAdminCashPaymentsApi(statusFilter === 'ALL' ? undefined : statusFilter),
        listAdminCashAuditLogsApi(selectedTxId || undefined),
      ]);
      setTransactions(txRes.transactions);
      setSummary(txRes.summary);
      setAuditLogs(logsRes.logs);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load admin cash verification audit data.',
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, selectedTxId]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const handleUpdateDispute = async (disputeId: string, nextStatus: CashDisputeStatus) => {
    setUpdatingDisputeId(disputeId);
    setFeedback(null);
    try {
      await updateAdminCashDisputeApi(
        disputeId,
        nextStatus,
        nextStatus === 'UNDER_INVESTIGATION'
          ? 'Admin initiated dispute investigation with builder and worker.'
          : 'Admin recorded verified resolution after inspecting site & payment evidence.',
      );
      setFeedback({
        type: 'ok',
        text: `Dispute status updated to ${nextStatus}.`,
      });
      await loadAdminData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update dispute status.',
      });
    } finally {
      setUpdatingDisputeId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-red-400">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Admin Cash Verification &amp; Dispute Oversight</span>
          </div>
          <h2 className="font-display text-xl font-bold text-white mt-0.5">
            Cash Payment Audit Portal
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Monitor all two-stage cash wage transactions, Twilio SMS delivery telemetry, worker
            confirmations, open disputes, and immutable audit logs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAdminData()}
          disabled={loading}
          className="px-3.5 py-2 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Audit</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Cash Tx', value: summary.total, tone: 'text-white' },
          { label: 'Awaiting Confirm', value: summary.awaitingConfirmation, tone: 'text-amber-300' },
          { label: 'Confirmed', value: summary.confirmed, tone: 'text-emerald-300' },
          { label: 'Disputed', value: summary.disputed, tone: 'text-rose-300' },
          { label: 'No Response', value: summary.noResponse, tone: 'text-zinc-300' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="p-4 rounded-xl bb-glass-dark border border-white/10 space-y-1"
          >
            <div className="text-[11px] uppercase tracking-wider text-zinc-400">{kpi.label}</div>
            <div className={`font-mono text-2xl font-bold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[#111116] border border-white/10 rounded-xl p-1.5 w-fit">
        {(
          [
            { id: 'ALL', label: 'All Transactions' },
            { id: 'AWAITING_WORKER_CONFIRMATION', label: 'Awaiting Confirmation' },
            { id: 'CONFIRMED', label: 'Confirmed' },
            { id: 'DISPUTED', label: 'Disputed' },
            { id: 'NO_RESPONSE', label: 'No Response' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setStatusFilter(item.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              statusFilter === item.id
                ? 'bg-red-600 text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Transactions Table */}
      <section className="p-6 rounded-2xl bb-glass-dark border border-white/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-white">
            Cash Payment Ledger ({transactions.length})
          </h3>
          {selectedTxId && (
            <button
              type="button"
              onClick={() => setSelectedTxId(null)}
              className="text-xs text-red-400 hover:text-red-300 underline cursor-pointer"
            >
              Show all audit logs
            </button>
          )}
        </div>

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-red-500" />
            <span>Loading admin cash verification records...</span>
          </div>
        ) : transactions.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            No cash transactions match the selected filter.
          </p>
        ) : (
          <div className="space-y-3">
            {transactions.map((tx) => (
              <div
                key={tx.id}
                className={`p-4 rounded-xl border transition-colors space-y-3 ${
                  selectedTxId === tx.id
                    ? 'bg-white/[0.06] border-red-500/50'
                    : 'bg-[#0B0B0F] border-white/[0.08]'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-white">
                        {tx.transactionReference}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${statusPillClass(tx.status)}`}
                      >
                        {tx.status}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400">
                        ₹{tx.amountInr.toLocaleString('en-IN')} · {tx.paymentMethod}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-300">
                      Builder: <strong>{tx.builderName}</strong> → Worker:{' '}
                      <strong>{tx.workerName}</strong> ({tx.maskedWorkerPhone}) · Site:{' '}
                      <strong>{tx.siteName}</strong>
                    </div>
                    <div className="text-[11px] text-zinc-500 flex flex-wrap gap-x-4 gap-y-1">
                      <span>Initiated: {formatDateTime(tx.initiatedAt)}</span>
                      <span>Deadline: {formatDateTime(tx.responseDeadlineAt)}</span>
                      {tx.workerConfirmedAt && (
                        <span>Worker Responded: {formatDateTime(tx.workerConfirmedAt)}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedTxId(selectedTxId === tx.id ? null : tx.id)}
                      className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      <span>{selectedTxId === tx.id ? 'Viewing Logs' : 'Inspect Audit'}</span>
                    </button>
                  </div>
                </div>

                {/* Twilio SMS Notification Status */}
                {tx.notification && (
                  <div className="p-3 rounded-lg bg-white/[0.03] border border-white/[0.06] text-[11px] text-zinc-300 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="inline-flex items-center gap-1 font-semibold text-white">
                      <MessageSquare className="w-3.5 h-3.5 text-red-400" />
                      Twilio SMS: {tx.notification.deliveryStatus}
                    </span>
                    <span>Scheduled: {formatDateTime(tx.notification.scheduledAt)}</span>
                    {tx.notification.sentAt && (
                      <span>Sent: {formatDateTime(tx.notification.sentAt)}</span>
                    )}
                    {tx.notification.twilioMessageSid && (
                      <span className="font-mono text-emerald-300">
                        SID: {tx.notification.twilioMessageSid}
                      </span>
                    )}
                    <span>
                      Retries: {tx.notification.retryCount}/{tx.notification.maxRetries}
                    </span>
                    {tx.notification.lastError && (
                      <span className="text-rose-300">Error: {tx.notification.lastError}</span>
                    )}
                  </div>
                )}

                {/* Dispute Investigation Controls */}
                {tx.disputeId && (
                  <div className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-rose-200">
                        Dispute Status:{' '}
                        <span className="font-mono">{tx.disputeStatus || 'OPEN'}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        {tx.disputeStatus === 'OPEN' && (
                          <button
                            type="button"
                            disabled={updatingDisputeId === tx.disputeId}
                            onClick={() =>
                              void handleUpdateDispute(tx.disputeId!, 'UNDER_INVESTIGATION')
                            }
                            className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Start Investigation
                          </button>
                        )}
                        {tx.disputeStatus !== 'RESOLVED' && (
                          <button
                            type="button"
                            disabled={updatingDisputeId === tx.disputeId}
                            onClick={() => void handleUpdateDispute(tx.disputeId!, 'RESOLVED')}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Mark Resolved
                          </button>
                        )}
                      </div>
                    </div>
                    {tx.disputeReason && (
                      <p className="text-rose-100">Worker Statement: {tx.disputeReason}</p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Immutable Audit Trail */}
      <section className="p-6 rounded-2xl bb-glass-dark border border-white/10 space-y-4">
        <h3 className="font-display text-base font-bold text-white">
          Immutable Cash Verification Audit Trail ({auditLogs.length})
        </h3>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-zinc-500">No audit events recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="p-3 rounded-lg bg-[#0B0B0F] border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-red-400">{log.eventType}</span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      actor: {log.actorRole} ({log.actorUid.slice(0, 14)})
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-zinc-400 break-all">
                    {JSON.stringify(log.details)}
                  </p>
                </div>
                <span className="font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                  {formatDateTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
