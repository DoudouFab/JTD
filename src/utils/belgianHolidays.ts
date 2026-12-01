export interface BelgianHoliday {
  date: string; // YYYY-MM-DD
  name: string;
}

function computeEasterSundayUTC(year: number): Date {
  // Anonymous Gregorian Easter algorithm (Meeus/Jones/Butcher)
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function formatUtcISO(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function addDaysUTC(base: Date, days: number): string {
  const dt = new Date(base.getTime() + days * 86400000);
  return formatUtcISO(dt);
}

const HOLIDAY_CACHE = new Map<number, Map<string, BelgianHoliday>>();

/**
 * Retourne les jours fériés légaux belges (fédéraux) + fête de la Fédération Wallonie-Bruxelles (27/09).
 */
export function getBelgianWalloonHolidaysForYear(
  year: number
): Map<string, BelgianHoliday> {
  const cached = HOLIDAY_CACHE.get(year);
  if (cached) return cached;

  const map = new Map<string, BelgianHoliday>();
  const easter = computeEasterSundayUTC(year);
  const yStr = String(year).padStart(4, '0');

  const entries: BelgianHoliday[] = [
    { date: `${yStr}-01-01`, name: "Jour de l'an" },
    { date: addDaysUTC(easter, 1), name: 'Lundi de Pâques' },
    { date: `${yStr}-05-01`, name: 'Fête du Travail' },
    { date: addDaysUTC(easter, 39), name: 'Ascension' },
    { date: addDaysUTC(easter, 50), name: 'Lundi de Pentecôte' },
    { date: `${yStr}-07-21`, name: 'Fête nationale belge' },
    { date: `${yStr}-08-15`, name: 'Assomption' },
    {
      date: `${yStr}-09-27`,
      name: 'Fête de la Fédération Wallonie-Bruxelles',
    },
    { date: `${yStr}-11-01`, name: 'Toussaint' },
    { date: `${yStr}-11-11`, name: 'Armistice 1918' },
    { date: `${yStr}-12-25`, name: 'Noël' },
  ];

  for (const item of entries) {
    map.set(item.date, item);
  }
  HOLIDAY_CACHE.set(year, map);
  return map;
}

export function getBelgianWalloonHoliday(iso?: string): BelgianHoliday | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const year = Number(iso.slice(0, 4));
  if (!Number.isFinite(year) || year < 1900 || year > 2199) return null;
  return getBelgianWalloonHolidaysForYear(year).get(iso) || null;
}

export function buildHolidayTravauxLines(holidayName: string): string[] {
  return [`Jour férié (${holidayName})`, "Pas d'activité"];
}
