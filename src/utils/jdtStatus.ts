import type { Chantier, ChantierJdtStatus, Journal, StandbyPeriod } from '../types';
import { getBelgianWalloonHoliday } from './belgianHolidays';
import { fmtDateFR, fmtDateJJMM, fmtDateJJMMAA, todayISO } from './dates';
import { uid } from './storage';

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

export function formatDelaisDayLine(
  type: 'ferie' | 'conge' | 'intemperie',
  holidayName?: string
): string {
  if (type === 'conge') return 'Congé Entreprise (C)';
  if (type === 'intemperie') return 'Intempérie';
  return holidayName ? `Jour férié (${holidayName})` : 'Jour férié';
}

export function isSpecialDayMarkerLine(line: string): boolean {
  const t = (line || '').trim();
  if (!t) return false;
  return (
    /^Chantier stat[ée]\b/i.test(t) ||
    /^Cong[ée] Entreprise\b/i.test(t) ||
    /^Cong[ée]\s*\(C\)/i.test(t) ||
    /^Cong[ée]$/i.test(t) ||
    /^Jour f[ée]ri[ée]\b/i.test(t) ||
    /^Intemp[ée]rie\b/i.test(t) ||
    /^Pas d['’]activit[ée]$/i.test(t)
  );
}

function getLineSpecialCategory(
  line: string
): 'standby' | 'jc' | 'jf' | 'intemperie' | null {
  const t = (line || '').trim();
  if (/^Chantier stat[ée]\b/i.test(t)) return 'standby';
  if (/^Cong[ée](?:\s+Entreprise|\s*\(C\)|$)/i.test(t)) return 'jc';
  if (/^Jour f[ée]ri[ée]\b/i.test(t)) return 'jf';
  if (/^Intemp[ée]rie\b/i.test(t)) return 'intemperie';
  return null;
}

export function prependActivityLineNonDestructive(
  existingTravaux: string[] | undefined,
  typeLine: string
): { travaux: string[]; changed: boolean } {
  const clean = (existingTravaux || []).map((l) => l.trim()).filter(Boolean);
  if (!clean.length) {
    return { travaux: [typeLine], changed: true };
  }
  const firstCat = getLineSpecialCategory(clean[0]);
  const targetCat = getLineSpecialCategory(typeLine);
  if (
    clean[0].toLowerCase() === typeLine.toLowerCase() ||
    (firstCat && targetCat && firstCat === targetCat)
  ) {
    return { travaux: clean, changed: false };
  }
  // Never erase existing activities: prepend typeLine at line 0 and shift existing lines downward
  return { travaux: [typeLine, ...clean], changed: true };
}

export function stripSpecialDayLinesFromTravaux(
  travaux: string[] | undefined
): string[] {
  return (travaux || [])
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !isSpecialDayMarkerLine(l));
}

export function splitOrRemoveStandbyPeriodsForDate(
  periods: StandbyPeriod[] | undefined,
  iso: string
): StandbyPeriod[] {
  if (!periods?.length || !iso) return periods || [];
  const next: StandbyPeriod[] = [];
  for (const p of periods) {
    if (!p.startDate || !p.endDate || iso < p.startDate || iso > p.endDate) {
      next.push(p);
      continue;
    }
    if (p.startDate === iso && p.endDate === iso) {
      continue;
    }
    if (p.startDate === iso) {
      next.push({ ...p, startDate: addDaysISO(iso, 1) });
    } else if (p.endDate === iso) {
      next.push({ ...p, endDate: addDaysISO(iso, -1) });
    } else {
      next.push({ ...p, endDate: addDaysISO(iso, -1) });
      next.push({ ...p, id: uid(), startDate: addDaysISO(iso, 1) });
    }
  }
  return next;
}

export function detectJournalPeriodKind(
  j: Journal
): 'standby' | 'jc' | 'jf' | 'intemperie' | null {
  if (
    j.specialType === 'standby' ||
    j.specialType === 'jc' ||
    j.specialType === 'jf' ||
    j.specialType === 'intemperie'
  ) {
    return j.specialType;
  }
  const firstLine = (j.travaux?.[0] || '').trim();
  if (/^Chantier stat[ée]\b/i.test(firstLine)) return 'standby';
  if (/^Cong[ée](?:\s+Entreprise|\s*\(C\)|$)/i.test(firstLine)) return 'jc';
  if (/^Jour f[ée]ri[ée]\b/i.test(firstLine)) return 'jf';
  if (/^Intemp[ée]rie\b/i.test(firstLine)) return 'intemperie';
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
  if (kind === 'intemperie') {
    return `Intemp. ${fmtDateJJMMAA(j.date)}`;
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

  const explicitClosedAt = (chantier.closedAt || '').trim();
  const hasClosedAt = /^\d{4}-\d{2}-\d{2}$/.test(explicitClosedAt);
  const upperBound =
    hasClosedAt && explicitClosedAt < today ? explicitClosedAt : today;

  let missingWorkdaysCount = 0;
  const startAnchor = getEffectiveChantierStartDate(chantier, sortedAsc);
  if (effectiveStatus === 'active' && startAnchor && startAnchor <= upperBound) {
    const existingDates = new Set(sortedAsc.map((j) => j.date).filter(Boolean));
    let cursor = startAnchor;
    let safety = 0;
    while (cursor <= upperBound && safety < 366) {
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
    Boolean((chantier.dateDebut || '').trim() && chantier.dateDebut! <= upperBound);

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
