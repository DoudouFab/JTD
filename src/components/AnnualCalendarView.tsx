import { useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Flag,
  LayoutGrid,
  ZoomIn,
} from 'lucide-react';
import type { Chantier, Journal } from '../types';
import { getBelgianWalloonHoliday } from '../utils/belgianHolidays';
import { fmtDateFR, todayISO } from '../utils/dates';
import {
  detectJournalPeriodKind,
  getEffectiveChantierStartDate,
  getStandbyOrJcPeriodKindOnDate,
  isJournalFilled,
} from '../utils/jdtStatus';

interface AnnualCalendarViewProps {
  chantier: Chantier;
  journals: Journal[];
  canAuthor: boolean;
  isOwner: boolean;
  onOpenJournal: (journalId: string) => void;
  onCreateJournalForDate?: (iso: string, isWeekend: boolean) => void;
  onUpdateDateDebut?: (dateDebut: string) => Promise<void>;
  onNotify?: (msg: string, tone?: 'default' | 'success' | 'error') => void;
}

const MONTH_NAMES = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
];

const WEEKDAY_HEADERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

function toIsoDate(year: number, monthIdx: number, day: number): string {
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function AnnualCalendarView({
  chantier,
  journals,
  canAuthor,
  isOwner,
  onOpenJournal,
  onCreateJournalForDate,
  onUpdateDateDebut,
  onNotify,
}: AnnualCalendarViewProps) {
  const today = todayISO();
  const currentYearNum = Number(today.slice(0, 4)) || new Date().getFullYear();
  const currentMonthIdx = Math.max(
    0,
    Math.min(11, (Number(today.slice(5, 7)) || 1) - 1)
  );

  const startAnchor = useMemo(
    () => getEffectiveChantierStartDate(chantier, journals),
    [chantier, journals]
  );

  const defaultYear = useMemo(() => {
    const todayYr = Number(today.slice(0, 4));
    if (startAnchor && journals.length === 0) {
      const sy = Number(startAnchor.slice(0, 4));
      if (!Number.isNaN(sy)) return sy;
    }
    return todayYr || currentYearNum;
  }, [currentYearNum, journals.length, startAnchor, today]);

  const [selectedYear, setSelectedYear] = useState<number>(defaultYear);
  const [viewMode, setViewMode] = useState<'year' | 'month'>('year');
  const [focusedMonth, setFocusedMonth] = useState<number>(currentMonthIdx);
  const [savingStartDate, setSavingStartDate] = useState(false);

  useEffect(() => {
    setSelectedYear(defaultYear);
  }, [chantier.id, defaultYear]);

  const availableYears = useMemo(() => {
    const yrs = new Set<number>([currentYearNum, selectedYear]);
    if (startAnchor) {
      const sy = Number(startAnchor.slice(0, 4));
      if (!Number.isNaN(sy)) yrs.add(sy);
    }
    journals.forEach((j) => {
      const y = Number((j.date || '').slice(0, 4));
      if (!Number.isNaN(y) && y > 2000) yrs.add(y);
    });
    return Array.from(yrs).sort((a, b) => a - b);
  }, [currentYearNum, journals, selectedYear, startAnchor]);

  // Index journals by exact date AND by covered period range (standby/jc)
  const { exactByDate, periodByDate } = useMemo(() => {
    const exact = new Map<string, Journal>();
    const period = new Map<string, Journal>();
    const sortedAsc = [...journals].sort(
      (a, b) =>
        (a.date || '').localeCompare(b.date || '') ||
        (a.journalNum || 0) - (b.journalNum || 0)
    );

    for (const j of sortedAsc) {
      if (j.date) {
        const existing = exact.get(j.date);
        // Prefer normal active/completed daily page over an older draft if duplicate exists
        if (!existing || j.status === 'completed' || j.journalNum >= existing.journalNum) {
          exact.set(j.date, j);
        }
      }
      if (j.periodStart && j.periodEnd && j.periodEnd >= j.periodStart) {
        const start = new Date(`${j.periodStart}T12:00:00Z`);
        const end = new Date(`${j.periodEnd}T12:00:00Z`);
        let guard = 0;
        for (
          let cur = new Date(start);
          cur <= end && guard < 400;
          cur.setUTCDate(cur.getUTCDate() + 1)
        ) {
          guard += 1;
          const iso = cur.toISOString().slice(0, 10);
          if (!period.has(iso)) {
            period.set(iso, j);
          }
        }
      }
    }
    return { exactByDate: exact, periodByDate: period };
  }, [journals]);

  const monthIndices =
    viewMode === 'month'
      ? [focusedMonth]
      : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

  const handleCellClick = (
    iso: string,
    journalForDay: Journal | null,
    isWeekend: boolean
  ) => {
    if (journalForDay) {
      onOpenJournal(journalForDay.id);
      return;
    }
    if (canAuthor && chantier.jdtStatus !== 'archived' && onCreateJournalForDate) {
      onCreateJournalForDate(iso, isWeekend);
      return;
    }
    onNotify?.(
      `Aucune page rédigée pour le ${fmtDateFR(iso)}.`,
      'default'
    );
  };

  return (
    <div className="space-y-4">
      {/* Calendar Header & Ordre de commencer */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Ordre de commencer */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0a5b9c]/10 text-[#0a5b9c] flex items-center justify-center shrink-0">
                <Flag className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Ordre de commencer (démarrage du chantier)
                </div>
                <div className="text-sm font-extrabold text-slate-900 tabular-nums">
                  {chantier.dateDebut
                    ? fmtDateFR(chantier.dateDebut)
                    : startAnchor
                      ? `${fmtDateFR(startAnchor)} (1er JDT)`
                      : 'Non défini'}
                </div>
              </div>
            </div>

            {isOwner && onUpdateDateDebut && chantier.jdtStatus !== 'archived' && (
              <div className="flex items-center gap-2 pl-0 sm:pl-2">
                <input
                  type="date"
                  aria-label="Date ordre de commencer"
                  value={chantier.dateDebut || ''}
                  disabled={savingStartDate}
                  onChange={async (e) => {
                    const nextVal = e.target.value;
                    setSavingStartDate(true);
                    try {
                      await onUpdateDateDebut(nextVal);
                    } finally {
                      setSavingStartDate(false);
                    }
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-white text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:border-[#0a5b9c]"
                />
              </div>
            )}
          </div>

          {/* Year Selector & View Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setSelectedYear((y) => y - 1)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-white cursor-pointer"
                title="Année précédente"
                aria-label="Année précédente"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                aria-label="Année affichée"
                className="px-2.5 bg-transparent text-sm font-extrabold text-slate-900 tabular-nums focus:outline-none cursor-pointer"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSelectedYear((y) => y + 1)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-white cursor-pointer"
                title="Année suivante"
                aria-label="Année suivante"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setViewMode('year')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'year'
                    ? 'bg-white text-[#0a5b9c] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Année (12 mois)
              </button>
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'month'
                    ? 'bg-white text-[#0a5b9c] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ZoomIn className="w-3.5 h-3.5" />
                Zoom mois
              </button>
            </div>
          </div>
        </div>

        {/* Focused Month Selector (shown in Zoom mois mode for mobile/desktop) */}
        {viewMode === 'month' && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {MONTH_NAMES.map((name, idx) => (
              <button
                key={name}
                type="button"
                onClick={() => setFocusedMonth(idx)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                  focusedMonth === idx
                    ? 'bg-[#0a5b9c] text-white border-[#0a5b9c]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        {/* Color & Hatch Legend */}
        <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 text-[11px] text-slate-700">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-red-500 shrink-0" />
            <span>Passé non rempli</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-orange-500 shrink-0" />
            <span>Passé rempli (en cours)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-yellow-400 ring-1 ring-amber-500/60 shrink-0" />
            <span>Aujourd&apos;hui en cours</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-emerald-600 shrink-0" />
            <span>Terminé (prêt / fait)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded border border-emerald-300 bg-emerald-100 shrink-0" />
            <span>Signé rédacteur</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded border border-emerald-500 bg-emerald-300 shrink-0" />
            <span>Signé 2 côtés</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded border border-amber-300 bg-amber-50 hatch-standby shrink-0" />
            <span>Staté (hachuré)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded border border-sky-300 bg-sky-50 hatch-jc shrink-0" />
            <span>Congé C (hachuré)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded border border-purple-300 bg-purple-50 hatch-jf shrink-0" />
            <span>Jour férié wallon (JF)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded border border-slate-200 bg-slate-100 shrink-0" />
            <span>Sam / Dim (clic manuel)</span>
          </div>
        </div>
      </div>

      {/* Calendar Grid */}
      <div
        className={
          viewMode === 'month'
            ? 'max-w-xl mx-auto'
            : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4'
        }
      >
        {monthIndices.map((mIdx) => {
          const daysInMonth = new Date(
            Date.UTC(selectedYear, mIdx + 1, 0)
          ).getUTCDate();
          // Monday = 0 ... Sunday = 6
          const firstDow =
            (new Date(Date.UTC(selectedYear, mIdx, 1)).getUTCDay() + 6) % 7;

          const cells: Array<{ day: number | null; colIdx: number }> = [];
          for (let i = 0; i < firstDow; i += 1) {
            cells.push({ day: null, colIdx: i });
          }
          for (let d = 1; d <= daysInMonth; d += 1) {
            cells.push({ day: d, colIdx: (firstDow + d - 1) % 7 });
          }
          while (cells.length % 7 !== 0) {
            cells.push({ day: null, colIdx: cells.length % 7 });
          }

          return (
            <section
              key={`${selectedYear}-${mIdx}`}
              className="rounded-2xl border border-slate-200 bg-white p-3.5"
            >
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-sm font-extrabold text-slate-900">
                  {MONTH_NAMES[mIdx]} {selectedYear}
                </h3>
                {viewMode === 'year' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFocusedMonth(mIdx);
                      setViewMode('month');
                    }}
                    className="text-[11px] font-semibold text-[#0a5b9c] hover:underline cursor-pointer flex items-center gap-1"
                  >
                    <CalendarIcon className="w-3 h-3" />
                    Zoom
                  </button>
                )}
              </div>

              <div className="grid grid-cols-7 gap-1 mb-1">
                {WEEKDAY_HEADERS.map((lbl, idx) => (
                  <div
                    key={idx}
                    className={`text-center text-[10px] font-bold uppercase py-1 ${
                      idx >= 5 ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {lbl}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {cells.map((cell, idx) => {
                  if (!cell.day) {
                    return <div key={`empty-${idx}`} className="min-h-[40px]" />;
                  }

                  const iso = toIsoDate(selectedYear, mIdx, cell.day);
                  const isWeekend = cell.colIdx >= 5;
                  const exactJournal = exactByDate.get(iso) || null;
                  const coveredJournal = periodByDate.get(iso) || null;
                  const journalForDay = exactJournal || coveredJournal;

                  const holiday = getBelgianWalloonHoliday(iso);
                  const journalKind = journalForDay
                    ? detectJournalPeriodKind(journalForDay)
                    : null;
                  const standbyPeriodKind = getStandbyOrJcPeriodKindOnDate(
                    iso,
                    chantier.standbyPeriods
                  );
                  const specialKind =
                    journalKind ||
                    standbyPeriodKind ||
                    (holiday && !isWeekend ? 'jf' : null);

                  const isOrdreCommencer =
                    Boolean(chantier.dateDebut) && chantier.dateDebut === iso;
                  const isToday = iso === today;
                  const isPast = iso < today;
                  const isBeforeStart =
                    Boolean(startAnchor) && iso < startAnchor;

                  // Signature background behind status dot
                  const signedCtrl = Boolean(journalForDay?.signatureControleur);
                  const signedReader = Boolean(journalForDay?.signatureLecteur);
                  const signedBoth = signedCtrl && signedReader;
                  const signedAuthorSide = signedCtrl || signedReader;

                  let bgClass = isWeekend
                    ? 'bg-slate-100/90 text-slate-500 border-slate-200/80'
                    : 'bg-white text-slate-900 border-slate-200';

                  if (signedBoth) {
                    bgClass =
                      'bg-emerald-300/85 text-emerald-950 border-emerald-500';
                  } else if (signedAuthorSide) {
                    bgClass =
                      'bg-emerald-100/90 text-emerald-950 border-emerald-300';
                  } else if (specialKind === 'standby') {
                    bgClass =
                      'bg-amber-50/70 text-amber-950 border-amber-300';
                  } else if (specialKind === 'jc') {
                    bgClass = 'bg-sky-50/70 text-sky-950 border-sky-300';
                  } else if (specialKind === 'jf') {
                    bgClass =
                      'bg-purple-50/70 text-purple-950 border-purple-300';
                  }

                  let hatchClass = '';
                  if (specialKind === 'standby') hatchClass = 'hatch-standby';
                  else if (specialKind === 'jc') hatchClass = 'hatch-jc';
                  else if (specialKind === 'jf') hatchClass = 'hatch-jf';

                  // Status dot calculation
                  let dotColor:
                    | 'red'
                    | 'orange'
                    | 'yellow'
                    | 'green'
                    | null = null;
                  let dotTitle = '';

                  if (journalForDay) {
                    if (journalForDay.status === 'completed') {
                      dotColor = 'green';
                      dotTitle = signedBoth
                        ? 'Terminé · Signé des 2 côtés'
                        : signedCtrl
                          ? 'Terminé · Signé rédacteur (attente lecteur)'
                          : 'Terminé · Prêt à signer';
                    } else if (isToday) {
                      dotColor = 'yellow';
                      dotTitle = "Aujourd'hui · En cours de traitement";
                    } else if (isPast) {
                      if (
                        isJournalFilled(journalForDay, chantier.entrepriseNom)
                      ) {
                        dotColor = 'orange';
                        dotTitle = 'Jour passé · Rempli (à terminer)';
                      } else {
                        dotColor = 'red';
                        dotTitle = 'Jour passé · Page non encore remplie';
                      }
                    } else {
                      dotColor = 'yellow';
                      dotTitle = 'Page préparée en cours';
                    }
                  } else if (
                    !isWeekend &&
                    !specialKind &&
                    !isBeforeStart &&
                    startAnchor &&
                    iso <= today &&
                    chantier.jdtStatus === 'active'
                  ) {
                    if (isToday) {
                      dotColor = 'yellow';
                      dotTitle = "Aujourd'hui · À créer / traiter";
                    } else if (isPast) {
                      dotColor = 'red';
                      dotTitle = 'Jour passé · À remplir';
                    }
                  }

                  const dotStyle =
                    dotColor === 'red'
                      ? 'bg-red-500'
                      : dotColor === 'orange'
                        ? 'bg-orange-500'
                        : dotColor === 'yellow'
                          ? 'bg-yellow-400 ring-1 ring-amber-600/60'
                          : dotColor === 'green'
                            ? 'bg-emerald-600'
                            : '';

                  const tooltipParts = [fmtDateFR(iso)];
                  if (isOrdreCommencer) tooltipParts.push('Ordre de commencer');
                  if (holiday) tooltipParts.push(`JF : ${holiday.name}`);
                  if (specialKind === 'standby') tooltipParts.push('Staté');
                  if (specialKind === 'jc') tooltipParts.push('Congé (C)');
                  if (journalForDay) {
                    tooltipParts.push(`JDT N° ${journalForDay.journalNum}`);
                  }
                  if (dotTitle) tooltipParts.push(dotTitle);
                  if (!journalForDay && canAuthor && chantier.jdtStatus !== 'archived') {
                    tooltipParts.push(
                      isWeekend
                        ? 'Cliquer pour créer manuellement ce jour de week-end'
                        : 'Cliquer pour ouvrir / créer ce jour'
                    );
                  }

                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() =>
                        handleCellClick(iso, journalForDay, isWeekend)
                      }
                      title={tooltipParts.join(' · ')}
                      className={`relative rounded-lg border flex flex-col items-center justify-between transition-all cursor-pointer select-none ${
                        viewMode === 'month'
                          ? 'min-h-[54px] py-1.5 px-1'
                          : 'min-h-[42px] py-1 px-0.5'
                      } ${bgClass} ${hatchClass} ${
                        isOrdreCommencer
                          ? 'ring-2 ring-[#0a5b9c] ring-offset-1'
                          : isToday
                            ? 'ring-2 ring-yellow-400'
                            : ''
                      } hover:brightness-95 active:scale-[0.97]`}
                    >
                      <span
                        className={`tabular-nums leading-none ${
                          viewMode === 'month' ? 'text-xs' : 'text-[11px]'
                        } ${
                          isOrdreCommencer || isToday
                            ? 'font-black'
                            : 'font-semibold'
                        }`}
                      >
                        {cell.day}
                      </span>

                      {/* Center / Bottom status indicator */}
                      <div className="flex items-center justify-center gap-0.5 min-h-[10px]">
                        {dotColor ? (
                          <span
                            className={`rounded-full shrink-0 ${
                              viewMode === 'month' ? 'w-2.5 h-2.5' : 'w-2 h-2'
                            } ${dotStyle}`}
                          />
                        ) : specialKind === 'jf' ? (
                          <span className="text-[8px] font-black text-purple-800 leading-none">
                            JF
                          </span>
                        ) : specialKind === 'jc' ? (
                          <span className="text-[8px] font-black text-sky-800 leading-none">
                            C
                          </span>
                        ) : specialKind === 'standby' ? (
                          <span className="text-[8px] font-black text-amber-800 leading-none">
                            S
                          </span>
                        ) : null}
                      </div>

                      {isOrdreCommencer && (
                        <span
                          className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#0a5b9c] border border-white"
                          title="Ordre de commencer"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
