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
  dateFin?: unknown;
  dateReprise?: unknown;
  reprise?: unknown;
  resumeDate?: unknown;
  motif?: unknown;
  note?: unknown;
  raison?: unknown;
}

export interface ProjectControlerSave {
  nomProjet?: unknown;
  infosAdministratives?: ProjectControlerInfos;
  delais?: {
    os?: unknown;
    finCalendrier?: unknown;
    arrets?: ProjectControlerArretRow[];
    joursMarques?: Record<string, unknown>;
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

function extractIsoDate(val: unknown): string {
  const s = cleanSingleLine(val);
  if (ISO_DATE_RE.test(s)) return s;
  const match = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(s);
  return match ? match[1] : '';
}

function parseProjectControlerDelais(
  delais: ProjectControlerSave['delais']
): ProjectControlerDelaisSync {
  const os = extractIsoDate(delais?.os);
  const today = todayISO();

  const arrets: ProjectControlerArretPeriod[] = [];
  const rawArrets = Array.isArray(delais?.arrets) ? delais.arrets : [];
  for (const row of rawArrets) {
    if (!row || typeof row !== 'object') continue;
    const rawStart = extractIsoDate(
      row.du ?? row.debut ?? row.startDate ?? row.start ?? row.dateDebut
    );
    if (!rawStart) continue;
    const rawExplicitEnd = extractIsoDate(
      row.au ?? row.fin ?? row.endDate ?? row.end ?? row.dateFin
    );
    const rawReprise = extractIsoDate(
      row.dateReprise ?? row.reprise ?? row.resumeDate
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
    const note = cleanSingleLine(row.motif ?? row.raison ?? row.note);
    arrets.push({
      startDate: rawStart,
      endDate,
      ...(rawReprise ? { resumeDate: rawReprise } : {}),
      ...(note ? { note: note.slice(0, 180) } : {}),
    });
  }

  const joursMarques: Record<string, DelaisMarkedDayType> = {};
  const stateDates: string[] = [];
  const rawJours =
    delais?.joursMarques &&
    typeof delais.joursMarques === 'object' &&
    !Array.isArray(delais.joursMarques)
      ? delais.joursMarques
      : {};

  for (const [dateKey, rawVal] of Object.entries(rawJours)) {
    const iso = extractIsoDate(dateKey);
    if (!iso) continue;
    const valCandidate =
      rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)
        ? ((rawVal as Record<string, unknown>).type ??
          (rawVal as Record<string, unknown>).statut ??
          (rawVal as Record<string, unknown>).motif ??
          (rawVal as Record<string, unknown>).label)
        : rawVal;
    const tok = normalizeToken(valCandidate);
    if (!tok) continue;
    if (
      tok === 'state' ||
      tok === 's' ||
      tok === 'cs' ||
      tok === 'arret' ||
      tok === 'standby' ||
      tok === 'suspendu' ||
      tok.includes('state') ||
      tok.includes('arret')
    ) {
      stateDates.push(iso);
    } else if (
      tok === 'intemperie' ||
      tok === 'i' ||
      tok === 'ci' ||
      tok.includes('intemper')
    ) {
      joursMarques[iso] = 'intemperie';
    } else if (
      tok === 'conge' ||
      tok === 'jc' ||
      tok === 'c' ||
      tok === 'ce' ||
      tok.includes('conge')
    ) {
      joursMarques[iso] = 'conge';
    } else if (
      tok === 'ferie' ||
      tok === 'jf' ||
      tok === 'f' ||
      tok.includes('ferie')
    ) {
      joursMarques[iso] = 'ferie';
    }
  }

  if (stateDates.length > 0) {
    stateDates.sort();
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
  return hasInfos || hasMarche;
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
