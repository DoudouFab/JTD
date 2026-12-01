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

export interface ProjectControlerSave {
  nomProjet?: unknown;
  infosAdministratives?: ProjectControlerInfos;
  delais?: {
    os?: unknown;
  };
  marche3P?: ProjectControlerPosteRow[];
  avenants?: ProjectControlerPosteRow[];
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
  filledCount: number;
  marchePostesCount: number;
  avenantsCount: number;
}

const MAX_POSTES = 1950;
const MAX_POSTE_LEN = 340;

function cleanSingleLine(val: unknown): string {
  return String(val ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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
  const rawOs = cleanSingleLine(data.delais?.os);
  const dateDebut = /^\d{4}-\d{2}-\d{2}$/.test(rawOs) ? rawOs : '';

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
