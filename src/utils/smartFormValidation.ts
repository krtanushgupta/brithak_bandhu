import type { AgnesState } from '../components/agnes/types';

export type FieldValidationSeverity = 'idle' | 'hint' | 'valid' | 'warning' | 'error';

export interface SmartValidationResult {
  valid: boolean;
  severity: FieldValidationSeverity;
  message: string;
  agnesState: AgnesState;
}

const IDLE_RESULT: SmartValidationResult = {
  valid: false,
  severity: 'idle',
  message: '',
  agnesState: 'idle',
};

export function validateIndianPhoneE164(raw: string): SmartValidationResult {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '+91') {
    return {
      valid: false,
      severity: 'hint',
      message: 'Use international E.164 format such as +919876543210.',
      agnesState: 'listening',
    };
  }
  const compact = trimmed.replace(/[\s\-()]/g, '');
  if (!compact.startsWith('+')) {
    return {
      valid: false,
      severity: 'warning',
      message: 'Prefix your country code (e.g., +91 for India) so SMS OTP routes cleanly.',
      agnesState: 'warning',
    };
  }
  if (!/^\+\d+$/.test(compact)) {
    return {
      valid: false,
      severity: 'error',
      message: 'Mobile number must contain country code + digits only (no letters or symbols).',
      agnesState: 'error',
    };
  }
  if (compact.startsWith('+91') && compact.length !== 13) {
    return {
      valid: false,
      severity: 'warning',
      message: `Indian numbers need 10 digits after +91 (${Math.max(0, compact.length - 3)}/10 entered).`,
      agnesState: 'warning',
    };
  }
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) {
    return {
      valid: false,
      severity: 'error',
      message: 'Mobile number must contain country code + 8 to 15 digits.',
      agnesState: 'error',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: 'Valid E.164 mobile format — ready for 6-digit SMS OTP.',
    agnesState: 'success',
  };
}

export function validateDailyWageInr(raw: string | number): SmartValidationResult {
  const text = String(raw ?? '').trim();
  if (!text) return IDLE_RESULT;
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0) {
    return {
      valid: false,
      severity: 'error',
      message: 'Enter a valid numeric daily wage in INR (₹100 – ₹50,000).',
      agnesState: 'error',
    };
  }
  if (num < 100 || num > 50000) {
    return {
      valid: false,
      severity: 'error',
      message: 'Daily wage must be between ₹100 and ₹50,000 per shift.',
      agnesState: 'error',
    };
  }
  if (num < 500) {
    return {
      valid: true,
      severity: 'warning',
      message:
        'Below typical ₹500/day metro construction wage floor — verify fairness before locking.',
      agnesState: 'warning',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: `₹${Math.round(num).toLocaleString('en-IN')}/day wage benchmark ready for shift locking.`,
    agnesState: 'success',
  };
}

export function validateMaskedLast4(raw: string): SmartValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return IDLE_RESULT;
  if (trimmed.length > 4) {
    return {
      valid: false,
      severity: 'error',
      message: 'Never enter a full ID or 12-digit Aadhaar — enter ONLY the final 4 digits.',
      agnesState: 'error',
    };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      valid: false,
      severity: 'error',
      message: 'Digits only (0–9).',
      agnesState: 'error',
    };
  }
  if (trimmed.length < 4) {
    return {
      valid: false,
      severity: 'hint',
      message: `Enter ${4 - trimmed.length} more digit${4 - trimmed.length === 1 ? '' : 's'} (last 4 only).`,
      agnesState: 'listening',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: 'Masked 4-digit suffix valid — full document number is never stored.',
    agnesState: 'success',
  };
}

export function validateSiteCode(raw: string): SmartValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return IDLE_RESULT;
  if (trimmed.length < 2 || trimmed.length > 40) {
    return {
      valid: false,
      severity: 'error',
      message: 'Site code must be 2–40 characters (e.g., CR-HTB-26).',
      agnesState: 'error',
    };
  }
  if (!/^[A-Za-z0-9\-_]+$/.test(trimmed)) {
    return {
      valid: false,
      severity: 'warning',
      message: 'Use letters, numbers, and hyphens only (no spaces) for clean audit references.',
      agnesState: 'warning',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: `Site code ${trimmed.toUpperCase()} ready for ledger indexing.`,
    agnesState: 'success',
  };
}

export function validateProjectBudgetInr(raw: string | number): SmartValidationResult {
  const text = String(raw ?? '').trim();
  if (!text) return IDLE_RESULT;
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0 || num > 10000000000) {
    return {
      valid: false,
      severity: 'error',
      message: 'Budget must be between ₹0 and ₹1,000 Cr.',
      agnesState: 'error',
    };
  }
  if (num < 100000) {
    return {
      valid: true,
      severity: 'warning',
      message: `Budget ₹${Math.round(num).toLocaleString('en-IN')} is below ₹1 Lakh — confirm this is total site budget.`,
      agnesState: 'warning',
    };
  }
  const readable =
    num >= 10000000
      ? `₹${(num / 10000000).toFixed(2)} Cr`
      : `₹${(num / 100000).toFixed(2)} Lakh`;
  return {
    valid: true,
    severity: 'valid',
    message: `Site budget formatted as ${readable}.`,
    agnesState: 'success',
  };
}

export function validateBoundedText(
  raw: string,
  label: string,
  minLen: number,
  maxLen: number,
): SmartValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return IDLE_RESULT;
  if (trimmed.length < minLen) {
    return {
      valid: false,
      severity: 'warning',
      message: `${label} needs at least ${minLen} characters (${trimmed.length}/${minLen}).`,
      agnesState: 'warning',
    };
  }
  if (trimmed.length > maxLen) {
    return {
      valid: false,
      severity: 'error',
      message: `${label} exceeds ${maxLen} characters (${trimmed.length}/${maxLen}).`,
      agnesState: 'error',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: `${label} looks clear and complete.`,
    agnesState: 'success',
  };
}

export function validateFeedbackSubmission(
  rating: number,
  comment: string,
): SmartValidationResult {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return {
      valid: false,
      severity: 'warning',
      message: 'Select a 1 to 5 star rating before submitting feedback.',
      agnesState: 'warning',
    };
  }
  const commentCheck = validateBoundedText(comment, 'Feedback note', 5, 600);
  if (!commentCheck.valid) {
    return commentCheck.severity === 'idle'
      ? {
          valid: false,
          severity: 'hint',
          message: 'Add a short note (5–600 characters) so site leads know what worked or needs attention.',
          agnesState: 'listening',
        }
      : commentCheck;
  }
  if (rating <= 2) {
    return {
      valid: true,
      severity: 'warning',
      message: 'Low rating detected — Agnes will flag this sentiment for immediate site review.',
      agnesState: 'warning',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: `${rating}-star feedback ready to save to Firestore.`,
    agnesState: 'success',
  };
}

export function validateShiftDateKey(
  dateKey: string,
  shiftType: 'Full Day' | 'Half Day' | 'Overtime',
  todayDateKey?: string,
): SmartValidationResult {
  const trimmed = dateKey.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return {
      valid: false,
      severity: 'error',
      message: 'Shift date must use YYYY-MM-DD format.',
      agnesState: 'error',
    };
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return {
      valid: false,
      severity: 'error',
      message: 'Invalid calendar date for shift record.',
      agnesState: 'error',
    };
  }
  if (todayDateKey && trimmed > todayDateKey) {
    return {
      valid: false,
      severity: 'error',
      message: 'Future shift dates cannot be pre-marked before work occurs.',
      agnesState: 'error',
    };
  }
  if (shiftType === 'Overtime') {
    return {
      valid: true,
      severity: 'warning',
      message: 'Overtime multiplies daily wage by 1.5x — ensure Builder approval is logged.',
      agnesState: 'warning',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: `${shiftType} shift for ${trimmed} is ready for check-in.`,
    agnesState: 'success',
  };
}

export function validateAssignmentConsistency(params: {
  projectId?: string;
  workerId?: string;
  existingAssignments: Array<{ projectId: string; workerId: string; status: string }>;
}): SmartValidationResult {
  if (!params.projectId || !params.workerId) {
    return {
      valid: false,
      severity: 'hint',
      message: 'Select both an active site and a worker to create a verified assignment.',
      agnesState: 'listening',
    };
  }
  const duplicate = params.existingAssignments.find(
    (a) =>
      a.projectId === params.projectId &&
      a.workerId === params.workerId &&
      a.status !== 'Completed',
  );
  if (duplicate) {
    return {
      valid: false,
      severity: 'warning',
      message:
        'This worker already has an active assignment on this site — avoid duplicate shift rosters.',
      agnesState: 'warning',
    };
  }
  return {
    valid: true,
    severity: 'valid',
    message: 'Site and worker assignment check passed — ready to allocate.',
    agnesState: 'success',
  };
}
