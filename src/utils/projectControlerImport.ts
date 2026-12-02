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
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
  const s = cleanSingleLine(val);
  if (!s) return '';
  if (ISO_DATE_RE.test(s)) return s;
  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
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
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[T\s].*)?$/.exec(s);
  if (dmy) {
    return toValidIso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }
  return '';
}

function classifyDelaisToken(
  valCandidate: unknown
): DelaisMarkedDayType | 'state' | null {
  const tok = normalizeToken(valCandidate);
  if (!tok) return null;
  if (
    tok === 'state' ||
    tok === 'stat' ||
    tok === 's' ||
    tok === 'cs' ||
    tok === 'arret' ||
    tok === 'standby' ||
    tok === 'suspendu' ||
    tok === 'suspension' ||
    tok.includes('state') ||
    tok.includes('arret') ||
    tok.includes('suspend')
  ) {
    return 'state';
  }
  if (
    tok === 'intemperie' ||
    tok === 'i' ||
    tok === 'ci' ||
    tok.includes('intemper') ||
    tok.includes('meteo') ||
    tok.includes('pluie') ||
    tok.includes('gel')
  ) {
    return 'intemperie';
  }
  if (
    tok === 'conge' ||
    tok === 'jc' ||
    tok === 'c' ||
    tok === 'ce' ||
    tok === 'cp' ||
    tok === 'va' ||
    tok === 'congeentreprise' ||
    tok.includes('conge') ||
    tok.includes('vacance')
  ) {
    return 'conge';
  }
  if (
    tok === 'ferie' ||
    tok === 'jf' ||
    tok === 'f' ||
    tok.includes('ferie')
  ) {
    return 'ferie';
  }
  return null;
}

function parseProjectControlerDelais(
  delais: ProjectControlerSave['delais']
): ProjectControlerDelaisSync {
  const os = extractIsoDate(
    delais?.os ?? delais?.ordreCommencer ?? delais?.dateOs
  );
  const today = todayISO();

  const arrets: ProjectControlerArretPeriod[] = [];
  const rawArretSources = [
    ...(Array.isArray(delais?.arrets) ? delais.arrets : []),
    ...(Array.isArray(delais?.periodesArret) ? delais.periodesArret : []),
    ...(Array.isArray(delais?.arretsChantier) ? delais.arretsChantier : []),
    ...(Array.isArray(delais?.states) ? delais.states : []),
  ];

  for (const rawItem of rawArretSources) {
    if (typeof rawItem === 'string') {
      const parts = rawItem.split(/\s*(?:\||->|→|=>|\.\.)\s*/);
      const startDate = extractIsoDate(parts[0]);
      if (!startDate) continue;
      const endDate = extractIsoDate(parts[1]) || startDate;
      arrets.push({
        startDate,
        endDate: endDate < startDate ? startDate : endDate,
      });
      continue;
    }
    if (!rawItem || typeof rawItem !== 'object') continue;
    const row = rawItem as ProjectControlerArretRow;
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
        row.endDate ??
        row.end ??
        row.to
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
    arrets.push({
      startDate: rawStart,
      endDate,
      ...(rawReprise ? { resumeDate: rawReprise } : {}),
      ...(note ? { note: note.slice(0, 180) } : {}),
    });
  }

  const joursMarques: Record<string, DelaisMarkedDayType> = {};
  const stateDatesSet = new Set<string>();

  const registerMark = (
    dateRaw: unknown,
    typeRaw: unknown,
    defaultKind?: DelaisMarkedDayType | 'state'
  ) => {
    const iso = extractIsoDate(dateRaw);
    if (!iso) return;
    let candidate = typeRaw;
    if (typeRaw && typeof typeRaw === 'object' && !Array.isArray(typeRaw)) {
      const obj = typeRaw as Record<string, unknown>;
      candidate =
        obj.type ??
        obj.statut ??
        obj.status ??
        obj.kind ??
        obj.code ??
        obj.categorie ??
        obj.category ??
        obj.motif ??
        obj.label ??
        obj.libelle;
    }
    const kind =
      candidate === true
        ? defaultKind || null
        : classifyDelaisToken(candidate) || (candidate == null ? defaultKind || null : null);
    if (!kind) return;
    if (kind === 'state') {
      stateDatesSet.add(iso);
    } else {
      joursMarques[iso] = kind;
    }
  };

  const ingestCollection = (
    source: unknown,
    defaultKind?: DelaisMarkedDayType | 'state'
  ) => {
    if (!source) return;
    if (Array.isArray(source)) {
      for (const item of source) {
        if (typeof item === 'string') {
          registerMark(item, defaultKind ?? true, defaultKind);
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const itemDate = obj.date ?? obj.jour ?? obj.day ?? obj.du ?? obj.debut;
          registerMark(itemDate, obj, defaultKind);
        }
      }
      return;
    }
    if (typeof source === 'object') {
      for (const [key, val] of Object.entries(source as Record<string, unknown>)) {
        const valDate =
          val && typeof val === 'object' && !Array.isArray(val)
            ? ((val as Record<string, unknown>).date ??
              (val as Record<string, unknown>).jour ??
              key)
            : key;
        if (val === false || val === null || val === '') continue;
        registerMark(valDate, val, defaultKind);
      }
    }
  };

  ingestCollection(delais?.joursMarques);
  ingestCollection(delais?.conges, 'conge');
  ingestCollection(delais?.congesEntreprise, 'conge');
  ingestCollection(delais?.joursConges, 'conge');
  ingestCollection(delais?.intemperies, 'intemperie');
  ingestCollection(delais?.joursIntemperies, 'intemperie');
  ingestCollection(delais?.feries, 'ferie');
  ingestCollection(delais?.joursFeries, 'ferie');
  ingestCollection(delais?.joursStates, 'state');
  ingestCollection(delais?.datesStates, 'state');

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
  const hasDelais =
    Boolean(obj.delais) &&
    typeof obj.delais === 'object' &&
    !Array.isArray(obj.delais);
  return hasInfos || hasMarche || hasDelais;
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

  const delaisSync = parseProjectControlerDelais(data.delais);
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
  const avenantLines: string[] = [];
  const seen = new Set<string>();

  for (const row of rawAvenants) {
    if (!row || typeof row !== 'object') continue;
    const line = formatAvenantPoste(row);
    if (!line || seen.has(line)) continue;
    seen.add(line);
    avenantLines.push(line);
  }

  const maxMarcheItems = Math.max(0, MAX_POSTES - avenantLines.length);
  const marcheLines: string[] = [];
  for (const row of sourceMarcheRows) {
    if (marcheLines.length >= maxMarcheItems) break;
    if (!row || typeof row !== 'object') continue;
    const line = formatMarchePoste(row);
    if (!line || seen.has(line)) continue;
    seen.add(line);
    marcheLines.push(line);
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
