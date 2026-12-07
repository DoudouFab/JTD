import { todayISO } from './dates';
import { addDaysISO, isWeekendISO } from './jdtStatus';

export interface ProjectControlerInfos {
  intitule?: unknown;
  mo?: unknown;
  auteur?: unknown;
  entrepreneur?: unknown;
  adresseEntrepreneur?: unknown;
  adresseEntreprise?: unknown;
  marche?: unknown;
  lieu?: unknown;
  controleur?: unknown;
  references?: unknown;
}

export interface ProjectControlerPosteRow {
  id?: unknown;
  ref?: unknown;
  code?: unknown;
  desc?: unknown;
  u?: unknown;
  qte?: unknown;
  pu?: unknown;
  type?: unknown;
}

export interface ProjectControlerArretRow {
  du?: unknown;
  au?: unknown;
  debut?: unknown;
  fin?: unknown;
  start?: unknown;
  end?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  dateDebut?: unknown;
  date_debut?: unknown;
  dateFin?: unknown;
  date_fin?: unknown;
  dateArret?: unknown;
  date_arret?: unknown;
  from?: unknown;
  to?: unknown;
  date?: unknown;
  dateReprise?: unknown;
  date_reprise?: unknown;
  reprise?: unknown;
  resumeDate?: unknown;
  motif?: unknown;
  note?: unknown;
  raison?: unknown;
  label?: unknown;
  libelle?: unknown;
}

export interface ProjectControlerSave {
  nomProjet?: unknown;
  infosAdministratives?: ProjectControlerInfos;
  delais?: {
    os?: unknown;
    ordreCommencer?: unknown;
    dateOs?: unknown;
    finCalendrier?: unknown;
    arrets?: unknown;
    periodesArret?: unknown;
    arretsChantier?: unknown;
    states?: unknown;
    joursMarques?: unknown;
    conges?: unknown;
    congesEntreprise?: unknown;
    joursConges?: unknown;
    intemperies?: unknown;
    joursIntemperies?: unknown;
    feries?: unknown;
    joursFeries?: unknown;
    joursStates?: unknown;
    datesStates?: unknown;
  };
  marche3P?: ProjectControlerPosteRow[];
  avenants?: ProjectControlerPosteRow[];
}

export type DelaisMarkedDayType = 'ferie' | 'conge' | 'intemperie';

export interface ProjectControlerArretPeriod {
  startDate: string;
  endDate: string;
  resumeDate?: string;
  note?: string;
}

export interface ProjectControlerDelaisSync {
  os: string;
  arrets: ProjectControlerArretPeriod[];
  joursMarques: Record<string, DelaisMarkedDayType>;
}

export interface ProjectControlerImportResult {
  pseudo: string;
  numero: string;
  projet: string;
  entrepriseNom: string;
  entrepriseAdresse: string;
  references: string;
  adresseChantier: string;
  preposeSurveillance: string;
  dateDebut: string;
  postes: string[];
  delaisSync: ProjectControlerDelaisSync;
  filledCount: number;
  marchePostesCount: number;
  avenantsCount: number;
}

const MAX_POSTES = 1950;
const MAX_POSTE_LEN = 340;
const MAX_POSTES_UTF8_BYTES = 620_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const utf8Encoder =
  typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function utf8ByteLen(text: string): number {
  if (utf8Encoder) return utf8Encoder.encode(text).length;
  return text.length * 2;
}

function cleanSingleLine(val: unknown): string {
  return String(val ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeToken(val: unknown): string {
  return cleanSingleLine(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function clampPoste(text: string): string {
  if (text.length <= MAX_POSTE_LEN) return text;
  return `${text.slice(0, MAX_POSTE_LEN - 1).trimEnd()}…`;
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function derivePseudo(nomProjetRaw: string, marcheRaw: string, lieuRaw: string): string {
  let candidate = cleanSingleLine(nomProjetRaw);
  const marche = cleanSingleLine(marcheRaw);

  if (candidate && marche) {
    const prefixRe = new RegExp(`^${escapeRegExp(marche)}[\\s_\\-–—:/]*`, 'i');
    const stripped = candidate.replace(prefixRe, '').trim();
    if (stripped) {
      candidate = stripped;
    }
  }

  candidate = candidate.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!candidate) {
    candidate = cleanSingleLine(lieuRaw) || cleanSingleLine(nomProjetRaw);
  }
  return candidate.slice(0, 80);
}

function normalizeHierarchicalId(rawId: string): string {
  return rawId
    .replace(/\.__+/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/, '')
    .trim();
}

function cleanPosteDescription(rawDesc: string, cleanedId: string): string {
  let desc = cleanSingleLine(rawDesc);
  if (!desc) return '';

  // Strip redundant leading "_1_" / "_2_" when the hierarchical ID already carries the index
  const leadingToken = /^_(\d+)_\s*(.+)$/.exec(desc);
  if (leadingToken) {
    const num = leadingToken[1];
    if (
      cleanedId === num ||
      cleanedId.endsWith(`.${num}`) ||
      cleanedId.endsWith(` ${num}`)
    ) {
      desc = leadingToken[2].trim();
    }
  }
  return desc;
}

function formatMarchePoste(row: ProjectControlerPosteRow): string | null {
  const rawId = cleanSingleLine(row.id);
  const cleanedId = normalizeHierarchicalId(rawId);
  const code = cleanSingleLine(row.code);
  const desc = cleanPosteDescription(String(row.desc ?? ''), cleanedId);
  if (!desc) return null;

  const idLabel =
    cleanedId && code && !cleanedId.includes(code) && !desc.includes(code)
      ? `${cleanedId} (${code})`
      : cleanedId || code;

  const line = idLabel && idLabel !== desc ? `${idLabel} — ${desc}` : desc;
  return clampPoste(line);
}

function formatAvenantPoste(row: ProjectControlerPosteRow): string | null {
  const cleanedId = normalizeHierarchicalId(cleanSingleLine(row.id));
  const typeTag = cleanSingleLine(row.type);
  const rawDesc = cleanSingleLine(row.desc);
  if (!rawDesc) return null;

  const hasTypePrefix =
    typeTag &&
    (rawDesc.toLowerCase().includes(`[${typeTag.toLowerCase()}]`) ||
      cleanedId.toLowerCase().startsWith(typeTag.toLowerCase()));
  const desc =
    typeTag && !hasTypePrefix ? `[${typeTag}] ${rawDesc}` : rawDesc;

  const line =
    cleanedId && cleanedId !== desc ? `${cleanedId} — ${desc}` : desc;
  return clampPoste(line);
}

function groupConsecutiveStateDates(
  sortedDates: string[]
): ProjectControlerArretPeriod[] {
  if (!sortedDates.length) return [];
  const periods: ProjectControlerArretPeriod[] = [];
  let start = sortedDates[0];
  let end = sortedDates[0];

  for (let i = 1; i < sortedDates.length; i += 1) {
    const nextIso = sortedDates[i];
    // Bridge weekends (e.g. Friday -> Monday) inside a continuous staté streak
    let cursor = addDaysISO(end, 1);
    let canBridge = cursor === nextIso;
    if (!canBridge) {
      let guard = 0;
      while (cursor < nextIso && isWeekendISO(cursor) && guard < 4) {
        guard += 1;
        cursor = addDaysISO(cursor, 1);
      }
      canBridge = cursor === nextIso;
    }

    if (canBridge) {
      end = nextIso;
    } else {
      periods.push({ startDate: start, endDate: end });
      start = nextIso;
      end = nextIso;
    }
  }
  periods.push({ startDate: start, endDate: end });
  return periods;
}

function toValidIso(yearNum: number, monthNum: number, dayNum: number): string {
  if (
    !Number.isInteger(yearNum) ||
    !Number.isInteger(monthNum) ||
    !Number.isInteger(dayNum) ||
    yearNum < 1990 ||
    yearNum > 2100 ||
    monthNum < 1 ||
    monthNum > 12 ||
    dayNum < 1 ||
    dayNum > 31
  ) {
    return '';
  }
  const dt = new Date(Date.UTC(yearNum, monthNum - 1, dayNum));
  if (
    dt.getUTCFullYear() !== yearNum ||
    dt.getUTCMonth() !== monthNum - 1 ||
    dt.getUTCDate() !== dayNum
  ) {
    return '';
  }
  return `${String(yearNum).padStart(4, '0')}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
}

function extractIsoDate(val: unknown): string {
  if (typeof val === 'number' && Number.isFinite(val)) {
    // Support epoch milliseconds (or seconds) within 1990-2100
    const ms = val > 1e11 ? val : val > 6e8 ? val * 1000 : NaN;
    if (Number.isFinite(ms)) {
      const dt = new Date(ms);
      if (!Number.isNaN(dt.getTime())) {
        return toValidIso(
          dt.getUTCFullYear(),
          dt.getUTCMonth() + 1,
          dt.getUTCDate()
        );
      }
    }
    return '';
  }
  const s = cleanSingleLine(val);
  if (!s) return '';
  if (ISO_DATE_RE.test(s)) return s;
  const isoPrefix = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoPrefix) {
    return toValidIso(
      Number(isoPrefix[1]),
      Number(isoPrefix[2]),
      Number(isoPrefix[3])
    );
  }
  const ymdSlash = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(s);
  if (ymdSlash) {
    return toValidIso(
      Number(ymdSlash[1]),
      Number(ymdSlash[2]),
      Number(ymdSlash[3])
    );
  }
  const compactYmd = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (compactYmd) {
    return toValidIso(
      Number(compactYmd[1]),
      Number(compactYmd[2]),
      Number(compactYmd[3])
    );
  }
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[T\s].*)?$/.exec(s);
  if (dmy) {
    return toValidIso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }
  const dmyShort = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})$/.exec(s);
  if (dmyShort) {
    return toValidIso(
      2000 + Number(dmyShort[3]),
      Number(dmyShort[2]),
      Number(dmyShort[1])
    );
  }
  return '';
}

function classifyDelaisToken(
  valCandidate: unknown
): DelaisMarkedDayType | 'state' | null {
  const tok = normalizeToken(valCandidate);
  if (!tok) return null;
  if (
    tok === 'o' ||
    tok === 'ouvrable' ||
    tok === 't' ||
    tok === 'travail' ||
    tok === 'w' ||
    tok === 'work' ||
    tok === 'normal' ||
    tok === 'actif' ||
    tok === 'active' ||
    tok === 'none' ||
    tok === 'aucun' ||
    tok === '-' ||
    tok === '0'
  ) {
    return null;
  }
  if (
    tok === 'intemperie' ||
    tok === 'intemperies' ||
    tok === 'i' ||
    tok === 'ci' ||
    tok === 'ji' ||
    tok === 'j.i' ||
    tok === 'j.i.' ||
    tok === 'int' ||
    tok === 'int.' ||
    tok === 'intemp' ||
    tok === 'intemp.' ||
    tok === 'imp' ||
    tok.includes('impraticable') ||
    tok.includes('intemp') ||
    tok.includes('meteo') ||
    tok.includes('pluie') ||
    tok.includes('gel') ||
    tok.includes('neige') ||
    tok.includes('orage') ||
    tok.includes('inond') ||
    tok === 'vent' ||
    tok.includes('weather')
  ) {
    return 'intemperie';
  }
  if (
    tok === 'ferie' ||
    tok === 'feries' ||
    tok === 'jf' ||
    tok === 'j.f' ||
    tok === 'j.f.' ||
    tok === 'f' ||
    tok === 'fer' ||
    tok === 'fer.' ||
    tok.includes('ferie') ||
    tok.includes('holiday')
  ) {
    return 'ferie';
  }
  if (
    tok === 'conge' ||
    tok === 'conges' ||
    tok === 'jc' ||
    tok === 'j.c' ||
    tok === 'j.c.' ||
    tok === 'c' ||
    tok === 'ce' ||
    tok === 'c.e' ||
    tok === 'c.e.' ||
    tok === 'cp' ||
    tok === 'cb' ||
    tok === 'c.b' ||
    tok === 'c.b.' ||
    tok === 'ca' ||
    tok === 'cc' ||
    tok === 'va' ||
    tok === 'cong' ||
    tok === 'cong.' ||
    tok === 'congeentreprise' ||
    tok.includes('conge') ||
    tok.includes('vacance') ||
    tok.includes('fermeture') ||
    tok.includes('batiment') ||
    tok === 'rtt' ||
    tok === 'repos'
  ) {
    return 'conge';
  }
  if (
    tok === 'state' ||
    tok === 'states' ||
    tok === 'stat' ||
    tok === 'st' ||
    tok === 's' ||
    tok === 'cs' ||
    tok === 'arret' ||
    tok === 'arrets' ||
    tok === 'standby' ||
    tok === 'suspendu' ||
    tok === 'suspension' ||
    tok.includes('state') ||
    tok.includes('arret') ||
    tok.includes('suspend') ||
    tok.includes('standby') ||
    tok.includes('chomage')
  ) {
    return 'state';
  }
  return null;
}

function inferKindFromObjectFlags(
  obj: Record<string, unknown>
): DelaisMarkedDayType | 'state' | null {
  if (obj.intemperie === true || obj.isIntemperie === true) return 'intemperie';
  if (obj.ferie === true || obj.isFerie === true) return 'ferie';
  if (obj.conge === true || obj.isConge === true) return 'conge';
  if (
    obj.state === true ||
    obj.stat === true ||
    obj.arret === true ||
    obj.standby === true ||
    obj.isState === true
  ) {
    return 'state';
  }
  const candidate =
    obj.type ??
    obj.statut ??
    obj.status ??
    obj.kind ??
    obj.code ??
    obj.etat ??
    obj.state ??
    obj.val ??
    obj.value ??
    obj.nature ??
    obj.classe ??
    obj.categorie ??
    obj.category ??
    obj.tag ??
    obj.marque ??
    obj.symbole ??
    obj.motif ??
    obj.raison ??
    obj.label ??
    obj.libelle ??
    obj.titre ??
    obj.nom ??
    obj.description;
  return classifyDelaisToken(candidate);
}

function inferDefaultKindFromKey(
  rawKey: string
): DelaisMarkedDayType | 'state' | undefined {
  const k = normalizeToken(rawKey);
  if (!k) return undefined;
  if (
    k.includes('intemp') ||
    k.includes('meteo') ||
    k.includes('pluie') ||
    k.includes('gel') ||
    k.includes('neige')
  ) {
    return 'intemperie';
  }
  if (k.includes('ferie') || k === 'jf' || k === 'joursf') {
    return 'ferie';
  }
  if (
    k.includes('conge') ||
    k.includes('vacance') ||
    k.includes('batiment') ||
    k === 'jc'
  ) {
    return 'conge';
  }
  if (
    k.includes('state') ||
    k.includes('arret') ||
    k.includes('standby') ||
    k.includes('suspend')
  ) {
    return 'state';
  }
  return undefined;
}

function expandIsoDateRange(startIso: string, endIso: string): string[] {
  if (!ISO_DATE_RE.test(startIso)) return [];
  const resolvedEnd = ISO_DATE_RE.test(endIso) && endIso >= startIso ? endIso : startIso;
  const out: string[] = [];
  let cursor = startIso;
  let guard = 0;
  while (cursor <= resolvedEnd && guard < 730) {
    guard += 1;
    out.push(cursor);
    cursor = addDaysISO(cursor, 1);
  }
  return out;
}

function collectDelaisObjects(data: Record<string, unknown>): Record<string, unknown>[] {
  const candidates: unknown[] = [
    data.delais,
    data.delai,
    data.calendrierDelais,
    data.calendrier,
    data.planning,
    data.suiviDelais,
    data.suivi,
    (data.projet as Record<string, unknown> | undefined)?.delais,
    (data.chantier as Record<string, unknown> | undefined)?.delais,
    (data.data as Record<string, unknown> | undefined)?.delais,
    (data.export as Record<string, unknown> | undefined)?.delais,
    data,
  ];
  const seen = new Set<object>();
  const out: Record<string, unknown>[] = [];
  for (const item of candidates) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item as Record<string, unknown>);
  }
  return out;
}

const KNOWN_DELAIS_SCALAR_KEYS = new Set([
  'os',
  'ordreCommencer',
  'dateOs',
  'dateOrdreCommencer',
  'date_os',
  'ordre_commencer',
  'debutChantier',
  'dateDebut',
  'debut',
  'finCalendrier',
  'finPrevue',
  'dateFinPrevue',
  'delaiContractuel',
  'delaiInitial',
  'delai',
  'unite',
  'mode',
  'nbJours',
  'joursOuvrables',
  'joursCalendrier',
]);

function parseProjectControlerDelais(
  rawData: Record<string, unknown>
): ProjectControlerDelaisSync {
  const sources = collectDelaisObjects(rawData);
  const infos = (
    rawData.infosAdministratives &&
    typeof rawData.infosAdministratives === 'object' &&
    !Array.isArray(rawData.infosAdministratives)
      ? (rawData.infosAdministratives as Record<string, unknown>)
      : {}
  );

  let os = '';
  for (const src of [...sources, infos]) {
    const candidate = extractIsoDate(
      src.os ??
        src.ordreCommencer ??
        src.dateOs ??
        src.dateOrdreCommencer ??
        src.date_os ??
        src.ordre_commencer ??
        src.debutChantier ??
        src.dateDebut ??
        src.debut
    );
    if (candidate) {
      os = candidate;
      break;
    }
  }
  const today = todayISO();

  const arrets: ProjectControlerArretPeriod[] = [];
  const joursMarques: Record<string, DelaisMarkedDayType> = {};
  const stateDatesSet = new Set<string>();

  const registerMark = (
    dateRaw: unknown,
    typeRaw: unknown,
    defaultKind?: DelaisMarkedDayType | 'state'
  ) => {
    const iso = extractIsoDate(dateRaw);
    if (!iso) return;
    let kind: DelaisMarkedDayType | 'state' | null = null;
    if (typeRaw === true || typeRaw === 1) {
      kind = defaultKind || null;
    } else if (typeRaw && typeof typeRaw === 'object' && !Array.isArray(typeRaw)) {
      kind = inferKindFromObjectFlags(typeRaw as Record<string, unknown>);
      if (!kind && defaultKind) {
        const hasExplicitNonEmpty = Object.values(
          typeRaw as Record<string, unknown>
        ).some((v) => typeof v === 'string' && classifyDelaisToken(v) !== null);
        if (!hasExplicitNonEmpty) kind = defaultKind;
      }
    } else {
      kind =
        classifyDelaisToken(typeRaw) ||
        (typeRaw == null || typeRaw === '' ? defaultKind || null : null);
    }
    if (!kind) return;
    if (kind === 'state') {
      stateDatesSet.add(iso);
    } else {
      joursMarques[iso] = kind;
    }
  };

  const registerRangeOrSingle = (
    item: Record<string, unknown>,
    defaultKind?: DelaisMarkedDayType | 'state'
  ) => {
    const rawStart = extractIsoDate(
      item.du ??
        item.debut ??
        item.dateDebut ??
        item.date_debut ??
        item.startDate ??
        item.start ??
        item.from ??
        item.date ??
        item.jour ??
        item.day ??
        item.iso ??
        item.isoDate ??
        item.dt
    );
    if (!rawStart) return;
    const rawEnd = extractIsoDate(
      item.au ??
        item.fin ??
        item.dateFin ??
        item.date_fin ??
        item.endDate ??
        item.end ??
        item.to ??
        item.jusquau ??
        item.jusqu_au ??
        item.toDate ??
        item.end_date
    );
    const kind = inferKindFromObjectFlags(item) || defaultKind || null;
    if (!kind) return;
    const dates = expandIsoDateRange(rawStart, rawEnd || rawStart);
    for (const d of dates) {
      if (kind === 'state') {
        stateDatesSet.add(d);
      } else {
        joursMarques[d] = kind;
      }
    }
  };

  const ingestCollection = (
    source: unknown,
    defaultKind?: DelaisMarkedDayType | 'state',
    datePrefix = ''
  ) => {
    if (!source) return;
    if (Array.isArray(source)) {
      for (const item of source) {
        if (typeof item === 'string') {
          const rangeParts = item.split(/\s*(?:\||->|→|=>|\.\.|\sau\s|\s-\s)\s*/i);
          const sDate = extractIsoDate(
            datePrefix && /^\d{1,2}$/.test(rangeParts[0].trim())
              ? `${datePrefix}-${rangeParts[0].trim().padStart(2, '0')}`
              : rangeParts[0]
          );
          if (sDate) {
            const eDate =
              rangeParts.length > 1 ? extractIsoDate(rangeParts[1]) || sDate : sDate;
            for (const d of expandIsoDateRange(sDate, eDate)) {
              registerMark(d, defaultKind ?? true, defaultKind);
            }
          }
        } else if (typeof item === 'number' && Number.isInteger(item)) {
          if (datePrefix && item >= 1 && item <= 31) {
            const iso = extractIsoDate(
              `${datePrefix}-${String(item).padStart(2, '0')}`
            );
            if (iso) registerMark(iso, defaultKind ?? true, defaultKind);
          }
        } else if (item && typeof item === 'object' && !Array.isArray(item)) {
          const obj = item as Record<string, unknown>;
          const nestedDates = Array.isArray(obj.dates)
            ? obj.dates
            : Array.isArray(obj.jours)
              ? obj.jours
              : null;
          if (nestedDates) {
            const groupKind = inferKindFromObjectFlags(obj) ?? defaultKind;
            ingestCollection(nestedDates, groupKind, datePrefix);
            continue;
          }
          const hasEnd = Boolean(
            obj.au ??
              obj.fin ??
              obj.dateFin ??
              obj.date_fin ??
              obj.endDate ??
              obj.end ??
              obj.to ??
              obj.jusquau ??
              obj.jusqu_au
          );
          if (hasEnd) {
            registerRangeOrSingle(obj, defaultKind);
          } else {
            const itemDate =
              obj.date ??
              obj.jour ??
              obj.day ??
              obj.du ??
              obj.debut ??
              obj.iso ??
              obj.isoDate ??
              obj.dt ??
              obj.d ??
              obj.key;
            const resolvedDate =
              datePrefix &&
              (typeof itemDate === 'number' ||
                (typeof itemDate === 'string' && /^\d{1,2}$/.test(itemDate.trim())))
                ? `${datePrefix}-${String(itemDate).trim().padStart(2, '0')}`
                : itemDate;
            registerMark(resolvedDate, obj, defaultKind);
          }
        }
      }
      return;
    }

    if (typeof source === 'object') {
      for (const [key, val] of Object.entries(source as Record<string, unknown>)) {
        if (val === false || val === null || val === '') continue;

        // Nested year map: { "2026": { "07": { "13": "C" } } }
        if (/^(?:19|20)\d{2}$/.test(key) && val && typeof val === 'object') {
          ingestCollection(val, defaultKind, key);
          continue;
        }
        // Nested year-month map: { "2026-07": { "13": "C" } } or { "2026-07": [13, 14] }
        if (/^(?:19|20)\d{2}[-/]\d{1,2}$/.test(key) && val && typeof val === 'object') {
          const [yr, mo] = key.split(/[-/]/);
          ingestCollection(val, defaultKind, `${yr}-${mo.padStart(2, '0')}`);
          continue;
        }
        // Nested month inside year: { "07": { "13": "C" } } when datePrefix="2026"
        if (
          datePrefix &&
          /^(?:19|20)\d{2}$/.test(datePrefix) &&
          /^\d{1,2}$/.test(key) &&
          Number(key) >= 1 &&
          Number(key) <= 12 &&
          val &&
          typeof val === 'object'
        ) {
          ingestCollection(
            val,
            defaultKind,
            `${datePrefix}-${key.padStart(2, '0')}`
          );
          continue;
        }

        // Day number inside YYYY-MM prefix: { "13": "C" }
        if (
          datePrefix &&
          /^(?:19|20)\d{2}-\d{2}$/.test(datePrefix) &&
          /^\d{1,2}$/.test(key)
        ) {
          const dayNum = Number(key);
          if (dayNum >= 1 && dayNum <= 31) {
            const iso = `${datePrefix}-${String(dayNum).padStart(2, '0')}`;
            registerMark(iso, val, defaultKind);
            continue;
          }
        }

        const keyIso = extractIsoDate(key);
        if (keyIso) {
          registerMark(keyIso, val, defaultKind);
          continue;
        }

        if (val && typeof val === 'object' && !Array.isArray(val)) {
          const obj = val as Record<string, unknown>;
          const valDate = obj.date ?? obj.jour ?? obj.day ?? obj.du ?? obj.debut;
          if (valDate !== undefined) {
            registerRangeOrSingle(obj, defaultKind);
          } else {
            const subKind = inferDefaultKindFromKey(key) ?? defaultKind;
            ingestCollection(val, subKind, datePrefix);
          }
        }
      }
    }
  };

  for (const src of sources) {
    const rawArretSources = [
      ...(Array.isArray(src.arrets) ? src.arrets : []),
      ...(Array.isArray(src.periodesArret) ? src.periodesArret : []),
      ...(Array.isArray(src.arretsChantier) ? src.arretsChantier : []),
      ...(Array.isArray(src.states) ? src.states : []),
      ...(Array.isArray(src.suspensions) ? src.suspensions : []),
      ...(Array.isArray(src.interruptions) ? src.interruptions : []),
    ];

    for (const rawItem of rawArretSources) {
      if (typeof rawItem === 'string') {
        const parts = rawItem.split(/\s*(?:\||->|→|=>|\.\.)\s*/);
        const startDate = extractIsoDate(parts[0]);
        if (!startDate) continue;
        const endDate = extractIsoDate(parts[1]) || startDate;
        const clampedEnd = endDate < startDate ? startDate : endDate;
        if (
          !arrets.some(
            (a) => a.startDate === startDate && a.endDate === clampedEnd
          )
        ) {
          arrets.push({ startDate, endDate: clampedEnd });
        }
        continue;
      }
      if (!rawItem || typeof rawItem !== 'object') continue;
      const row = rawItem as Record<string, unknown>;
      const explicitRowKind = inferKindFromObjectFlags(row);
      if (
        explicitRowKind === 'conge' ||
        explicitRowKind === 'intemperie' ||
        explicitRowKind === 'ferie'
      ) {
        registerRangeOrSingle(row, explicitRowKind);
        continue;
      }

      const rawStart = extractIsoDate(
        row.du ??
          row.debut ??
          row.dateDebut ??
          row.date_debut ??
          row.startDate ??
          row.start ??
          row.dateArret ??
          row.date_arret ??
          row.from ??
          row.date
      );
      if (!rawStart) continue;
      const rawExplicitEnd = extractIsoDate(
        row.au ??
          row.fin ??
          row.dateFin ??
          row.date_fin ??
          row.dateFinArret ??
          row.finArret ??
          row.date_fin_arret ??
          row.endDate ??
          row.end ??
          row.to ??
          row.jusquau ??
          row.jusqu_au ??
          row.toDate ??
          row.end_date
      );
      const rawReprise = extractIsoDate(
        row.dateReprise ?? row.date_reprise ?? row.reprise ?? row.resumeDate
      );

      let resolvedEnd: string;
      if (rawExplicitEnd) {
        resolvedEnd = rawExplicitEnd;
      } else if (rawReprise) {
        resolvedEnd = rawReprise > rawStart ? addDaysISO(rawReprise, -1) : rawStart;
      } else {
        resolvedEnd = rawStart <= today ? today : rawStart;
      }

      const endDate = resolvedEnd < rawStart ? rawStart : resolvedEnd;
      const note = cleanSingleLine(
        row.motif ?? row.raison ?? row.note ?? row.label ?? row.libelle
      );
      if (!arrets.some((a) => a.startDate === rawStart && a.endDate === endDate)) {
        arrets.push({
          startDate: rawStart,
          endDate,
          ...(rawReprise ? { resumeDate: rawReprise } : {}),
          ...(note ? { note: note.slice(0, 180) } : {}),
        });
      }
    }

    ingestCollection(src.joursMarques);
    ingestCollection(src.marques);
    ingestCollection(src.jours);
    ingestCollection(src.calendrier);
    ingestCollection(src.days);
    ingestCollection(src.cases);
    ingestCollection(src.joursSpeciaux);
    ingestCollection(src.joursNonOuvrables);
    ingestCollection(src.events);
    ingestCollection(src.evenements);
    ingestCollection(src.annotations);
    ingestCollection(src.conges, 'conge');
    ingestCollection(src.congesEntreprise, 'conge');
    ingestCollection(src.congesBatiment, 'conge');
    ingestCollection(src.joursConges, 'conge');
    ingestCollection(src.intemperies, 'intemperie');
    ingestCollection(src.joursIntemperies, 'intemperie');
    ingestCollection(src.chomageIntemperies, 'intemperie');
    ingestCollection(src.feries, 'ferie');
    ingestCollection(src.joursFeries, 'ferie');
    ingestCollection(src.joursStates, 'state');
    ingestCollection(src.datesStates, 'state');

    // Also inspect any unanticipated sub-fields inside dedicated delais/calendrier objects (not top-level root)
    if (src !== rawData) {
      for (const [k, v] of Object.entries(src)) {
        if (KNOWN_DELAIS_SCALAR_KEYS.has(k)) continue;
        if (!v || typeof v !== 'object') continue;
        if (
          [
            'arrets',
            'periodesArret',
            'arretsChantier',
            'states',
            'suspensions',
            'interruptions',
            'joursMarques',
            'marques',
            'jours',
            'calendrier',
            'days',
            'cases',
            'joursSpeciaux',
            'joursNonOuvrables',
            'events',
            'evenements',
            'annotations',
            'conges',
            'congesEntreprise',
            'congesBatiment',
            'joursConges',
            'intemperies',
            'joursIntemperies',
            'chomageIntemperies',
            'feries',
            'joursFeries',
            'joursStates',
            'datesStates',
          ].includes(k)
        ) {
          continue;
        }
        ingestCollection(v, inferDefaultKindFromKey(k));
      }
    }
  }

  const stateDates = Array.from(stateDatesSet).sort();
  if (stateDates.length > 0) {
    const grouped = groupConsecutiveStateDates(stateDates);
    for (const p of grouped) {
      const overlaps = arrets.some(
        (a) => a.startDate <= p.endDate && a.endDate >= p.startDate
      );
      if (!overlaps) {
        arrets.push(p);
      }
    }
  }

  arrets.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.endDate.localeCompare(b.endDate)
  );

  return { os, arrets, joursMarques };
}

export function isProjectControlerJson(data: unknown): data is ProjectControlerSave {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  // Never confuse a Mes JDT full DB backup with a Project-Controler export
  if (Array.isArray(obj.chantiers) && Array.isArray(obj.journaux)) return false;

  const hasInfos =
    Boolean(obj.infosAdministratives) &&
    typeof obj.infosAdministratives === 'object' &&
    !Array.isArray(obj.infosAdministratives);
  const hasMarche = Array.isArray(obj.marche3P);
  const hasAvenants = Array.isArray(obj.avenants);
  const hasDelais = Boolean(
    (obj.delais && typeof obj.delais === 'object' && !Array.isArray(obj.delais)) ||
      (obj.delai && typeof obj.delai === 'object' && !Array.isArray(obj.delai)) ||
      (obj.calendrierDelais &&
        typeof obj.calendrierDelais === 'object' &&
        !Array.isArray(obj.calendrierDelais)) ||
      obj.joursMarques ||
      obj.conges ||
      obj.intemperies ||
      obj.feries ||
      obj.arrets
  );
  return hasInfos || hasMarche || hasAvenants || hasDelais;
}

export function parseProjectControlerData(
  data: unknown
): ProjectControlerImportResult {
  if (!isProjectControlerJson(data)) {
    throw new Error(
      'Ce fichier JSON ne correspond pas à une sauvegarde Project-Controler valide.'
    );
  }

  const infos = data.infosAdministratives || {};
  const nomProjet = cleanSingleLine(data.nomProjet);
  const numero = cleanSingleLine(infos.marche);
  const projet = cleanSingleLine(infos.intitule) || nomProjet;
  const adresseChantier = cleanSingleLine(infos.lieu);
  const pseudo = derivePseudo(nomProjet, numero, adresseChantier);
  const entrepriseNom = cleanSingleLine(infos.entrepreneur);
  const entrepriseAdresse =
    cleanSingleLine(infos.adresseEntrepreneur) ||
    cleanSingleLine(infos.adresseEntreprise);
  const preposeSurveillance = cleanSingleLine(infos.controleur);

  const explicitRefs = cleanSingleLine(infos.references);
  const mo = cleanSingleLine(infos.mo);
  const auteur = cleanSingleLine(infos.auteur);
  const references =
    explicitRefs || [mo, auteur].filter(Boolean).join(' · ');

  const delaisSync = parseProjectControlerDelais(
    data as Record<string, unknown>
  );
  const dateDebut = delaisSync.os;

  const rawMarche = Array.isArray(data.marche3P) ? data.marche3P : [];
  const leafRows = rawMarche.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    const hasUnit = cleanSingleLine(row.u).length > 0;
    const hasQty = Number(row.qte) > 0;
    const hasPu = Number(row.pu) > 0;
    return hasUnit || hasQty || hasPu;
  });
  const sourceMarcheRows = leafRows.length > 0 ? leafRows : rawMarche;

  const rawAvenants = Array.isArray(data.avenants) ? data.avenants : [];
  let postesBytes = 0;
  const avenantLines: string[] = [];
  const seen = new Set<string>();

  for (const row of rawAvenants) {
    if (avenantLines.length >= MAX_POSTES) break;
    if (!row || typeof row !== 'object') continue;
    const line = formatAvenantPoste(row);
    if (!line || seen.has(line)) continue;
    const lineBytes = utf8ByteLen(line) + 8;
    if (postesBytes + lineBytes > MAX_POSTES_UTF8_BYTES) break;
    seen.add(line);
    avenantLines.push(line);
    postesBytes += lineBytes;
  }

  const maxMarcheItems = Math.max(0, MAX_POSTES - avenantLines.length);
  const marcheLines: string[] = [];
  for (const row of sourceMarcheRows) {
    if (marcheLines.length >= maxMarcheItems) break;
    if (!row || typeof row !== 'object') continue;
    const line = formatMarchePoste(row);
    if (!line || seen.has(line)) continue;
    const lineBytes = utf8ByteLen(line) + 8;
    if (postesBytes + lineBytes > MAX_POSTES_UTF8_BYTES) break;
    seen.add(line);
    marcheLines.push(line);
    postesBytes += lineBytes;
  }

  const postes = [...marcheLines, ...avenantLines];

  const filledCount = [
    pseudo,
    numero,
    projet,
    entrepriseNom,
    entrepriseAdresse,
    references,
    adresseChantier,
    preposeSurveillance,
    dateDebut,
  ].filter(Boolean).length;

  return {
    pseudo,
    numero,
    projet,
    entrepriseNom,
    entrepriseAdresse,
    references,
    adresseChantier,
    preposeSurveillance,
    dateDebut,
    postes,
    delaisSync,
    filledCount,
    marchePostesCount: marcheLines.length,
    avenantsCount: avenantLines.length,
  };
}

export async function parseProjectControlerJsonFile(
  file: File
): Promise<ProjectControlerImportResult> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Fichier JSON invalide ou illisible.');
  }
  return parseProjectControlerData(parsed);
}
