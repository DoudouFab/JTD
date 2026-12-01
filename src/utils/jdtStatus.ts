import type { Chantier, ChantierJdtStatus, Journal, StandbyPeriod } from '../types';
import { getBelgianWalloonHoliday } from './belgianHolidays';
import { fmtDateFR, fmtDateJJMM, fmtDateJJMMAA, todayISO } from './dates';

export interface ChantierJdtSummary {
  effectiveStatus: ChantierJdtStatus;
  hasOpenJdt: boolean;
  journalCount: number;
  completedCount: number;
  inProgressCount: number;
  missingWorkdaysCount: number;
  remainingToValidateCount: number;
  todayJournal: Journal | null;
  todayCompleted: boolean;
  latestJournal: Journal | null;
}

export function addDaysISO(iso: string, deltaDays: number): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function isWeekendISO(iso: string): boolean {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return false;
  const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
  return day === 0 || day === 6;
}

export function getStandbyOrJcPeriodKindOnDate(
  iso: string,
  periods?: StandbyPeriod[]
): 'standby' | 'jc' | null {
  if (!iso || !periods?.length) return null;
  for (const p of periods) {
    if (!p.startDate || !p.endDate) continue;
    if (iso >= p.startDate && iso <= p.endDate) {
      return p.kind === 'jc' ? 'jc' : 'standby';
    }
  }
  return null;
}

export function isDateInStandbyPeriods(
  iso: string,
  periods?: StandbyPeriod[]
): boolean {
  return getStandbyOrJcPeriodKindOnDate(iso, periods) !== null;
}

export function formatStandbyLine(
  startDate: string,
  endDate: string,
  note?: string
): string {
  const base = `Chantier staté du ${fmtDateFR(startDate)} au ${fmtDateFR(endDate)}`;
  const cleanNote = (note || '').trim();
  return cleanNote ? `${base} (${cleanNote})` : base;
}

export function formatJcLine(
  startDate: string,
  endDate: string,
  note?: string
): string {
  const sameDay = !endDate || startDate === endDate;
  const base = sameDay
    ? `Congé Entreprise (C) le ${fmtDateFR(startDate)}`
    : `Congé Entreprise (C) du ${fmtDateFR(startDate)} au ${fmtDateFR(endDate)}`;
  const cleanNote = (note || '').trim();
  return cleanNote ? `${base} (${cleanNote})` : base;
}

export function formatPeriodRecapLine(
  startDate: string,
  endDate: string,
  kind: 'standby' | 'jc' = 'standby',
  note?: string
): string {
  return kind === 'jc'
    ? formatJcLine(startDate, endDate, note)
    : formatStandbyLine(startDate, endDate, note);
}

export function detectJournalPeriodKind(
  j: Journal
): 'standby' | 'jc' | 'jf' | null {
  if (
    j.specialType === 'standby' ||
    j.specialType === 'jc' ||
    j.specialType === 'jf'
  ) {
    return j.specialType;
  }
  const firstLine = (j.travaux?.[0] || '').trim();
  if (/^Chantier staté du /i.test(firstLine)) return 'standby';
  if (/^Congé Entreprise \((?:C|JC)\)/i.test(firstLine)) return 'jc';
  if (/^Jour f[ée]ri[ée]/i.test(firstLine)) return 'jf';
  return null;
}

export function isJournalFilled(
  j: Journal,
  chantierEntrepriseNom = ''
): boolean {
  const hasLines = (arr?: string[]) =>
    Boolean(arr?.some((line) => line && line.trim().length > 0));
  if (
    hasLines(j.travaux) ||
    hasLines(j.materiel) ||
    hasLines(j.materiaux) ||
    hasLines(j.essais) ||
    hasLines(j.evenements) ||
    hasLines(j.decisions) ||
    hasLines(j.visites) ||
    hasLines(j.etatAtmo)
  ) {
    return true;
  }
  if (
    j.tempMatin?.trim() ||
    j.tempApresMidi?.trim() ||
    j.sigEntrepreneur?.trim()
  ) {
    return true;
  }
  const ouvriers = j.ouvriers || [];
  if (ouvriers.length > 1) return true;
  const entrepriseLower = chantierEntrepriseNom.trim().toLowerCase();
  return ouvriers.some((o) => {
    const metier = (o.metier || '').trim();
    const firme = (o.firme || '').trim();
    const nbre = Number(o.nbre) || 0;
    if (metier.length > 0 || nbre > 1) return true;
    if (firme && firme.toLowerCase() !== entrepriseLower) return true;
    return false;
  });
}

export function formatJournalDateTabLabel(j: Journal): string {
  const kind = detectJournalPeriodKind(j);
  const start = j.periodStart || j.date;
  const end = j.periodEnd || j.date;
  if (kind === 'standby') {
    if (start && end && start !== end) {
      return `Staté ${fmtDateJJMM(start)}→${fmtDateJJMMAA(end)}`;
    }
    return `Staté ${fmtDateJJMMAA(start)}`;
  }
  if (kind === 'jc') {
    if (start && end && start !== end) {
      return `C ${fmtDateJJMM(start)}→${fmtDateJJMMAA(end)}`;
    }
    return `C ${fmtDateJJMMAA(start)}`;
  }
  if (kind === 'jf') {
    return `JF ${fmtDateJJMMAA(j.date)}`;
  }
  return fmtDateJJMMAA(j.date);
}

export function getEffectiveChantierStartDate(
  chantier: Chantier,
  journals: Journal[]
): string {
  const explicit = (chantier.dateDebut || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  const dates = journals
    .map((j) => (j.date || '').trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return dates[0] || '';
}

export function computeChantierJdtSummary(
  chantier: Chantier,
  journals: Journal[],
  today = todayISO()
): ChantierJdtSummary {
  const effectiveStatus: ChantierJdtStatus =
    chantier.jdtStatus === 'archived'
      ? 'archived'
      : chantier.jdtStatus === 'standby'
        ? 'standby'
        : 'active';

  const sortedAsc = [...journals].sort(
    (a, b) =>
      (a.date || '').localeCompare(b.date || '') ||
      (a.journalNum || 0) - (b.journalNum || 0)
  );
  const latestJournal =
    sortedAsc.length > 0 ? sortedAsc[sortedAsc.length - 1] : null;

  const todayMatches = sortedAsc.filter((j) => j.date === today);
  const todayJournal =
    todayMatches.length > 0 ? todayMatches[todayMatches.length - 1] : null;
  const todayCompleted = Boolean(
    todayMatches.length > 0 &&
      todayMatches.every((j) => j.status === 'completed')
  );

  const completedCount = sortedAsc.filter(
    (j) => j.status === 'completed'
  ).length;
  const inProgressCount = sortedAsc.length - completedCount;

  let missingWorkdaysCount = 0;
  const startAnchor = getEffectiveChantierStartDate(chantier, sortedAsc);
  if (effectiveStatus === 'active' && startAnchor && startAnchor <= today) {
    const existingDates = new Set(sortedAsc.map((j) => j.date).filter(Boolean));
    let cursor = startAnchor;
    let safety = 0;
    while (cursor <= today && safety < 366) {
      safety += 1;
      if (
        !isWeekendISO(cursor) &&
        !existingDates.has(cursor) &&
        !isDateInStandbyPeriods(cursor, chantier.standbyPeriods) &&
        !getBelgianWalloonHoliday(cursor)
      ) {
        missingWorkdaysCount += 1;
      }
      cursor = addDaysISO(cursor, 1);
    }
  }

  const hasOpenJdt =
    sortedAsc.length > 0 ||
    effectiveStatus === 'standby' ||
    Boolean((chantier.dateDebut || '').trim() && chantier.dateDebut! <= today);

  const remainingToValidateCount =
    effectiveStatus === 'active' && hasOpenJdt
      ? inProgressCount + missingWorkdaysCount
      : 0;

  return {
    effectiveStatus,
    hasOpenJdt,
    journalCount: sortedAsc.length,
    completedCount,
    inProgressCount,
    missingWorkdaysCount,
    remainingToValidateCount,
    todayJournal,
    todayCompleted,
    latestJournal,
  };
}
