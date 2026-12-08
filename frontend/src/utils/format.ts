import { formatIndianCurrency, formatIndianNumber, parseIndianNumber } from './indianCurrency';

export { formatIndianCurrency, formatIndianNumber, parseIndianNumber };

export const formatCurrency = (amount: number | string | null | undefined, showDecimals = false): string => {
  return formatIndianCurrency(amount, { showDecimals });
};

export const formatDate = (dateString: string | Date): string => {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return String(dateString);
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(date);
};

export const formatDateTime = (dateString?: string | Date): string => {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return String(dateString);
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
};

/** Converts ISO YYYY-MM-DD (or Date) to DD-MM-YYYY display/typing string. */
export const formatIsoToDmy = (val?: string | Date | null): string => {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return `${String(val.getDate()).padStart(2, '0')}-${String(val.getMonth() + 1).padStart(2, '0')}-${val.getFullYear()}`;
  }
  const s = String(val).trim();
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) return `${dmy[1]}-${dmy[2]}-${dmy[3]}`;
  return s;
};

/** Parses DD-MM-YYYY, DD/MM/YYYY, or YYYY-MM-DD into canonical ISO YYYY-MM-DD (returns '' if invalid/incomplete). */
export const parseDmyToIso = (val?: string | null): string => {
  if (!val) return '';
  const s = String(val).trim();
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const mon = parseInt(dmy[2], 10);
    const yr = parseInt(dmy[3], 10);
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31 && yr >= 1900) {
      return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    }
    return '';
  }
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  return '';
};
