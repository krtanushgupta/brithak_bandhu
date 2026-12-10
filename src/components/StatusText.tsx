import { AlertCircle, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';

interface StatusTextProps {
  status: string;
  className?: string;
  theme?: 'dark' | 'light';
}

export function StatusText({ status, className = '', theme = 'dark' }: StatusTextProps) {
  const normalized = status.toLowerCase();
  const isLight = theme === 'light';

  if (
    normalized === 'verified' ||
    normalized === 'successful' ||
    normalized === 'approved' ||
    normalized === 'resolved' ||
    normalized === 'active' ||
    normalized === 'otp confirmed' ||
    normalized === 'low'
  ) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
          isLight ? 'text-emerald-700' : 'text-emerald-400'
        } ${className}`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }

  if (
    normalized === 'failed' ||
    normalized === 'rejected' ||
    normalized === 'flagged' ||
    normalized === 'critical' ||
    normalized === 'high' ||
    normalized === 'human review required'
  ) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
          isLight ? 'text-rose-700' : 'text-rose-400'
        } ${className}`}
      >
        {normalized === 'failed' || normalized === 'rejected' ? (
          <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{status}</span>
      </span>
    );
  }

  if (
    normalized === 'under review' ||
    normalized === 'processing' ||
    normalized === 'agnes mediating' ||
    normalized === 'medium' ||
    normalized === 'under human review'
  ) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
          isLight ? 'text-amber-700' : 'text-amber-300'
        } ${className}`}
      >
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
        isLight ? 'text-[#52525E]' : 'text-zinc-400'
      } ${className}`}
    >
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}
