import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Calendar,
  CalendarClock,
  CalendarOff,
  CheckCircle2,
  Clock,
  Copy,
  FileDown,
  FolderArchive,
  HelpCircle,
  ListChecks,
  Lock,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import type { Chantier, ChantierShare, Journal } from '../types';
import { AnnualCalendarView } from './AnnualCalendarView';
import {
  dayNameFR,
  fmtDateFR,
  getChantierDisplayTitle,
  weekKey,
  weekRangeLabel,
} from '../utils/dates';
import {
  detectJournalPeriodKind,
  formatJournalDateTabLabel,
  formatPeriodRecapLine,
} from '../utils/jdtStatus';
import {
  formatSignatureMethodLabel,
  type VerifiedSigningSession,
} from '../utils/signatureCrypto';

interface ChantierDetailViewProps {
  chantier: Chantier;
  allChantiers: Chantier[];
  journals: Journal[];
  shareInfo: ChantierShare | null;
  currentUserId: string;
  currentUserEmail?: string;
  signingSession: VerifiedSigningSession | null;
  onResetSigningSession: () => void;
  onSelectChantier: (id: string) => void;
  onBack: () => void;
  onEditChantier: () => void;
  onOpenShareAccess: () => void;
  onShareHtml: () => void;
  onNewJournal: () => void;
  onOpenJournal: (journalId: string) => void;
  onDuplicateJournal: (journal: Journal) => void;
  onDeleteJournal: (journal: Journal) => void;
  onPutStandby?: () => void;
  onOpenResumeModal?: () => void;
  onOpenJcModal?: () => void;
  onArchiveChantier?: () => void;
  onReopenChantier?: () => void;
  onSignJournals: (
    journalsToSign: Journal[],
    role: 'controleur' | 'lecteur',
    targetLabel: string
  ) => void;
  onPrintWeek: (weekJournals: Journal[]) => void;
  onExportWeekPdf: (weekJournals: Journal[]) => void;
  onUpdateDateDebut?: (dateDebut: string) => Promise<void>;
  onUpdateClosedAt?: (closedAt: string) => Promise<void>;
  onCreateJournalForDate?: (iso: string, isWeekend: boolean) => void;
  onOpenTutorial?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'success' | 'error') => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

export function ChantierDetailView({
  chantier,
  allChantiers,
  journals,
  shareInfo,
  currentUserId,
  currentUserEmail = '',
  signingSession,
  onResetSigningSession,
  onSelectChantier,
  onBack,
  onEditChantier,
  onOpenShareAccess,
  onShareHtml,
  onNewJournal,
  onOpenJournal,
  onDuplicateJournal,
  onDeleteJournal,
  onPutStandby,
  onOpenResumeModal,
  onOpenJcModal,
  onArchiveChantier,
  onReopenChantier,
  onSignJournals,
  onPrintWeek,
  onExportWeekPdf,
  onUpdateDateDebut,
  onUpdateClosedAt,
  onCreateJournalForDate,
  onOpenTutorial,
  onNotify,
  onRefresh,
  refreshing,
}: ChantierDetailViewProps) {
  const [activeTab, setActiveTab] = useState<'calendar' | 'sign_queue' | 'weeks'>(
    'calendar'
  );
  const [query, setQuery] = useState('');
  const [selectedSignIds, setSelectedSignIds] = useState<Set<string>>(
    () => new Set()
  );
  const normalizedQuery = query.trim().toLowerCase();

  useEffect(() => {
    setActiveTab('calendar');
    setSelectedSignIds(new Set());
  }, [chantier.id]);

  const isOwner = chantier.ownerId === currentUserId;
  const emailLower = currentUserEmail.trim().toLowerCase();
  const isDelegate =
    !isOwner &&
    Boolean(
      emailLower &&
        (chantier.delegateEmails || []).some(
          (em) => em.trim().toLowerCase() === emailLower
        )
    );
  const canAuthor = isOwner || isDelegate;
  const currentRole: 'controleur' | 'lecteur' = canAuthor
    ? 'controleur'
    : 'lecteur';
  const jdtStatus = chantier.jdtStatus || 'active';

  const sorted = useMemo(
    () =>
      [...journals].sort(
        (a, b) =>
          (a.date || '').localeCompare(b.date || '') ||
          a.journalNum - b.journalNum
      ),
    [journals]
  );

  const readyToSignJournals = useMemo(
    () =>
      sorted.filter((j) => {
        if (j.status !== 'completed') return false;
        if (currentRole === 'controleur') {
          return !j.signatureControleur;
        }
        return !j.signatureLecteur;
      }),
    [currentRole, sorted]
  );

  const alreadySignedByRole = useMemo(
    () =>
      sorted.filter((j) => {
        if (j.status !== 'completed') return false;
        return currentRole === 'controleur'
          ? Boolean(j.signatureControleur)
          : Boolean(j.signatureLecteur);
      }),
    [currentRole, sorted]
  );

  const selectedSignJournals = useMemo(
    () => readyToSignJournals.filter((j) => selectedSignIds.has(j.id)),
    [readyToSignJournals, selectedSignIds]
  );

  // Full week grouping (never skewed by search filter)
  const allByWeek: Record<string, Journal[]> = {};
  for (const j of sorted) {
    const wk = weekKey(j.date);
    if (!allByWeek[wk]) allByWeek[wk] = [];
    allByWeek[wk].push(j);
  }

  const filtered = sorted.filter((j) => {
    if (!normalizedQuery) return true;
    const hay = [
      String(j.journalNum),
      formatJournalDateTabLabel(j),
      fmtDateFR(j.date),
      dayNameFR(j.date),
      j.preposeSurveillance || '',
      ...(j.travaux || []),
      ...(j.evenements || []),
      ...(j.decisions || []),
      ...(j.ouvriers || []).map((o) => `${o.firme} ${o.metier}`),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(normalizedQuery);
  });

  const byWeek: Record<string, Journal[]> = {};
  for (const j of filtered) {
    const wk = weekKey(j.date);
    if (!byWeek[wk]) byWeek[wk] = [];
    byWeek[wk].push(j);
  }
  const weeks = Object.keys(byWeek).sort().reverse();

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Chantiers</span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-mono font-semibold text-[#0a5b9c] truncate flex items-center gap-1.5">
              <span>{chantier.numero || 'Chantier'}</span>
              {chantier.references ? (
                <span>· Réf. {chantier.references}</span>
              ) : null}
              <span>
                ·{' '}
                {isOwner
                  ? 'Dossier personnel'
                  : isDelegate
                    ? 'Rédacteur remplaçant autorisé'
                    : 'Accès lecture & signature'}
              </span>
            </div>
            {allChantiers.length > 1 ? (
              <select
                value={chantier.id}
                onChange={(e) => onSelectChantier(e.target.value)}
                aria-label="Changer de chantier"
                className="mt-0.5 max-w-full bg-transparent text-lg sm:text-xl font-black text-slate-900 focus:outline-none cursor-pointer truncate pr-2"
              >
                {allChantiers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.numero ? `${c.numero} — ` : ''}
                    {getChantierDisplayTitle(c)}
                  </option>
                ))}
              </select>
            ) : (
              <h1 className="text-lg sm:text-xl font-black text-slate-900 truncate">
                {getChantierDisplayTitle(chantier)}
              </h1>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onRefresh && (
            <button
              type="button"
              disabled={refreshing}
              onClick={onRefresh}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              title="Actualiser les journaux depuis le cloud"
            >
              <RefreshCw
                className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Actualiser</span>
            </button>
          )}
          {isOwner && (
            <>
              <button
                type="button"
                onClick={onEditChantier}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-1.5 cursor-pointer"
                title="Modifier le chantier et gérer les e-mails de partage (0 à 3)"
              >
                <Pencil className="w-4 h-4" />
                Modifier
                {(chantier.readerEmails?.length || 0) > 0
                  ? ` (${chantier.readerEmails!.length})`
                  : ''}
              </button>
              <button
                type="button"
                onClick={onEditChantier}
                className={`min-h-[44px] px-3.5 rounded-xl border font-semibold text-sm flex items-center gap-1.5 cursor-pointer ${
                  (chantier.delegateEmails?.length || 0) > 0
                    ? 'border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                }`}
                title="Transférer l'autorisation de rédaction de ce chantier par e-mail"
              >
                <UserCheck className="w-4 h-4 text-indigo-600" />
                <span className="hidden sm:inline">Transférer rédaction</span>
                {(chantier.delegateEmails?.length || 0) > 0
                  ? ` (${chantier.delegateEmails!.length})`
                  : ''}
              </button>
              <button
                type="button"
                onClick={onOpenShareAccess}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#0a5b9c]/35 bg-[#0a5b9c]/[0.06] hover:bg-[#0a5b9c]/10 text-[#0a5b9c] font-semibold text-sm flex items-center gap-1.5 cursor-pointer"
                title="Accorder un accès temporaire par code sur ce dossier"
              >
                <Clock className="w-4 h-4" />
                Code
                {(chantier.readerIds?.length || 0) > 0
                  ? ` (${chantier.readerIds!.length})`
                  : ''}
              </button>
              <button
                type="button"
                onClick={onShareHtml}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-1.5 cursor-pointer"
                title="Générer une fiche HTML en consultation seule"
              >
                <Share2 className="w-4 h-4" />
                HTML
              </button>
            </>
          )}
          {canAuthor && jdtStatus !== 'archived' && (
            <button
              type="button"
              onClick={onNewJournal}
              className="min-h-[44px] px-4 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white font-semibold text-sm flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Nouveau journal
            </button>
          )}
        </div>
      </div>

      {/* JDT Lifecycle Banner & Controls */}
      {isOwner && jdtStatus === 'standby' && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <PauseCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-extrabold text-amber-950">
                Chantier staté (stand-by)
                {chantier.standbySince
                  ? ` depuis le ${fmtDateFR(chantier.standbySince)}`
                  : ''}
              </div>
              <p className="text-xs text-amber-800 mt-0.5">
                Le suivi quotidien est en pause. Utilisez « Reprendre » pour
                encoder la ou les dates de statage ou annuler la mise en stand-by.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenResumeModal && (
              <button
                type="button"
                onClick={onOpenResumeModal}
                className="min-h-[40px] px-4 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                Reprendre / Annuler
              </button>
            )}
            {onArchiveChantier && (
              <button
                type="button"
                onClick={onArchiveChantier}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Archive className="w-4 h-4" />
                Clôturer JDT
              </button>
            )}
          </div>
        </div>
      )}

      {isOwner && jdtStatus === 'archived' && (
        <div className="rounded-2xl border border-slate-300 bg-slate-100 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <FolderArchive className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-extrabold text-slate-900">
                JDT clôturé et archivé
                {chantier.closedAt
                  ? ` le ${fmtDateFR(chantier.closedAt)}`
                  : ''}
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Le décompte des jours est arrêté. Ce dossier est classé dans le
                dossier Archives.
              </p>
            </div>
          </div>
          {onReopenChantier && (
            <button
              type="button"
              onClick={onReopenChantier}
              className="min-h-[40px] px-4 rounded-xl border border-[#0a5b9c] bg-white hover:bg-[#0a5b9c] hover:text-white text-[#0a5b9c] text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <ArchiveRestore className="w-4 h-4" />
              Réouvrir le suivi
            </button>
          )}
        </div>
      )}

      {isOwner &&
        jdtStatus === 'active' &&
        (onPutStandby || onOpenResumeModal || onOpenJcModal || onArchiveChantier) && (
          <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-600">
              Suivi du journal de chantier :
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onPutStandby && (
                <button
                  type="button"
                  onClick={onPutStandby}
                  className="min-h-[38px] px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  Chantier staté
                </button>
              )}
              {onOpenJcModal && (
                <button
                  type="button"
                  onClick={onOpenJcModal}
                  className="min-h-[38px] px-3 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <CalendarOff className="w-3.5 h-3.5" />
                  Encoder C (congés)
                </button>
              )}
              {onOpenResumeModal && (
                <button
                  type="button"
                  onClick={onOpenResumeModal}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <CalendarClock className="w-3.5 h-3.5 text-[#0a5b9c]" />
                  Reprendre / Encoder statage
                </button>
              )}
              {onArchiveChantier && (
                <button
                  type="button"
                  onClick={onArchiveChantier}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5 text-slate-500" />
                  Clôturer JDT
                </button>
              )}
            </div>
          </div>
        )}

      {/* Delegate Banner OR Reader Banner */}
      {isDelegate ? (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/90 p-4 flex items-start gap-3">
          <UserCheck className="w-5 h-5 text-indigo-700 shrink-0 mt-0.5" />
          <div className="text-xs text-indigo-950 leading-relaxed">
            <strong>Transfert d&apos;autorisation de rédaction actif</strong>{' '}
            (ce chantier uniquement) : vous pouvez créer de nouvelles pages,
            compléter les pages <strong>En cours</strong> et les signer (via{' '}
            <strong>e-ID</strong>) en votre propre nom — le préposé à la
            surveillance est automatiquement adapté à votre nom pour les jours
            concernés. Les pages déjà validées restent verrouillées et non
            modifiables.
          </div>
        </div>
      ) : !isOwner ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 leading-relaxed">
              <strong>Consultation en lecture seule &amp; signature</strong>{' '}
              (ce dossier uniquement) : vous pouvez consulter à tout moment les
              pages <strong>En cours</strong> et les pages{' '}
              <strong>Terminées</strong>, et signer (via{' '}
              <strong>e-ID</strong>) uniquement les pages marquées{' '}
              <strong>Page terminée</strong>. Une fois signée par un membre, la
              page n&apos;est plus modifiable. Le PDF complet de la semaine est
              téléchargeable une fois signé par les deux parties.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {shareInfo && (
              <div className="text-xs font-semibold text-amber-900 tabular-nums">
                Valable jusqu&apos;au{' '}
                {new Date(shareInfo.expiresAtMs).toLocaleString('fr-BE')}
              </div>
            )}
            {onOpenTutorial && (
              <button
                type="button"
                onClick={onOpenTutorial}
                className="min-h-[38px] px-3 rounded-xl border border-amber-300 bg-white hover:bg-amber-100/70 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <HelpCircle className="w-4 h-4 text-amber-700" />
                Mode d&apos;emploi
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* Active Single-Verification Session Bar */}
      {signingSession && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-emerald-950">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Vérification active (
              <strong>
                {formatSignatureMethodLabel(
                  signingSession.method,
                  signingSession.hardwareVerified
                )}
              </strong>
              ) pour <strong>{signingSession.signerName}</strong> · Réf.{' '}
              <span className="font-mono">{signingSession.verificationId}</span>{' '}
              — vous pouvez signer les pages sans nouvelle vérification.
            </span>
          </div>
          <button
            type="button"
            onClick={onResetSigningSession}
            className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer self-start sm:self-center shrink-0"
          >
            Réinitialiser la vérification
          </button>
        </div>
      )}

      {/* Chantier Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Entrepreneur
            </div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {chantier.entrepriseNom || '—'}
            </div>
            {chantier.entrepriseAdresse && (
              <div className="text-xs text-slate-500 mt-0.5 whitespace-pre-line">
                {chantier.entrepriseAdresse}
              </div>
            )}
          </div>

          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Adresse chantier
            </div>
            <div className="font-medium text-slate-800 mt-0.5 whitespace-pre-line">
              {chantier.adresseChantier || '—'}
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Surveillance INASEP
            </div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {chantier.preposeSurveillance || '—'}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Horaire : {chantier.horaireDebut || '07:30'} –{' '}
              {chantier.horaireFin || '16:30'}
            </div>
            {(chantier.delegateEmails?.length || 0) > 0 && (
              <div className="text-xs text-indigo-700 font-semibold mt-0.5 truncate">
                Remplaçant :{' '}
                {chantier.delegateName || chantier.delegateEmails!.join(', ')}
              </div>
            )}
          </div>

          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Bordereau &amp; journaux
            </div>
            <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
              {journals.length} page{journals.length > 1 ? 's' : ''}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {chantier.postes.length} poste(s) de bordereau chargé(s)
            </div>
          </div>
        </div>

        {(chantier.standbyPeriods?.length || 0) > 0 && (
          <div className="pt-3 border-t border-slate-100">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Statages &amp; congés (C) enregistrés (
              {chantier.standbyPeriods!.length})
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700 tabular-nums">
              {chantier.standbyPeriods!.map((p) => (
                <span key={p.id}>
                  •{' '}
                  {formatPeriodRecapLine(
                    p.startDate,
                    p.endDate,
                    p.kind || 'standby',
                    p.note
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3-Tab Switcher: Annual Calendar (Default) / Ready to Sign Queue / Weeks & PDF */}
      <div className="rounded-2xl border border-slate-200 bg-white p-1.5 grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('calendar')}
          className={`min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
            activeTab === 'calendar'
              ? 'bg-[#0a5b9c] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Calendar className="w-4 h-4 shrink-0" />
          <span className="truncate">Calendrier annuel</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('sign_queue')}
          className={`min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
            activeTab === 'sign_queue'
              ? 'bg-[#0a5b9c] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span className="truncate">Prêts à signer</span>
          {readyToSignJournals.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-md text-[11px] font-black tabular-nums leading-none ${
                activeTab === 'sign_queue'
                  ? 'bg-white text-[#0a5b9c]'
                  : 'bg-amber-100 text-amber-900'
              }`}
            >
              {readyToSignJournals.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('weeks')}
          className={`min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
            activeTab === 'weeks'
              ? 'bg-[#0a5b9c] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <ListChecks className="w-4 h-4 shrink-0" />
          <span className="truncate">Semaines &amp; PDF ({weeks.length})</span>
        </button>
      </div>

      {/* TAB 1: ANNUAL CALENDAR */}
      {activeTab === 'calendar' && (
        <AnnualCalendarView
          chantier={chantier}
          journals={sorted}
          canAuthor={canAuthor}
          isOwner={isOwner}
          onOpenJournal={onOpenJournal}
          onCreateJournalForDate={onCreateJournalForDate}
          onUpdateDateDebut={onUpdateDateDebut}
          onUpdateClosedAt={onUpdateClosedAt}
          onNotify={onNotify}
        />
      )}

      {/* TAB 2: MULTI-SIGNATURE QUEUE (Pages Terminées prêtes à signer) */}
      {activeTab === 'sign_queue' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[#0a5b9c]" />
                  Journées terminées prêtes à signer ({readyToSignJournals.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Consultez librement les fiches ou sélectionnez-en plusieurs
                  pour enchaîner vos signatures en une seule vérification e-ID (
                  {currentRole === 'controleur'
                    ? 'rôle Rédacteur / Contrôleur'
                    : 'rôle Consultation / Entrepreneur'}
                  ).
                </p>
              </div>

              {readyToSignJournals.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedSignIds.size === readyToSignJournals.length) {
                        setSelectedSignIds(new Set());
                      } else {
                        setSelectedSignIds(
                          new Set(readyToSignJournals.map((j) => j.id))
                        );
                      }
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    {selectedSignIds.size === readyToSignJournals.length
                      ? 'Tout désélectionner'
                      : `Tout sélectionner (${readyToSignJournals.length})`}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const targets =
                        selectedSignJournals.length > 0
                          ? selectedSignJournals
                          : readyToSignJournals;
                      onSignJournals(
                        targets,
                        currentRole,
                        `${targets.length} page(s) terminée(s)`
                      );
                    }}
                    className="min-h-[40px] px-4 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {selectedSignJournals.length > 0
                      ? `Signer la sélection (${selectedSignJournals.length} · e-ID)`
                      : `Tout signer (${readyToSignJournals.length} · e-ID)`}
                  </button>
                </div>
              )}
            </div>

            {readyToSignJournals.length === 0 ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 text-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
                <div className="text-sm font-bold text-emerald-950">
                  Aucune page en attente de votre signature
                </div>
                <p className="text-xs text-emerald-800 mt-1">
                  Toutes les journées marquées « Page terminée » ont déjà reçu
                  votre signature.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                {[...readyToSignJournals].reverse().map((j) => {
                  const checked = selectedSignIds.has(j.id);
                  const kind = detectJournalPeriodKind(j);
                  const tabLabel = formatJournalDateTabLabel(j);
                  const cleanTravaux = (j.travaux || [])
                    .map((t) => t.trim())
                    .filter(Boolean);
                  const preview = cleanTravaux[0] || 'Aucun détail saisi';

                  return (
                    <div
                      key={j.id}
                      className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        checked ? 'bg-[#0a5b9c]/[0.04]' : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelectedSignIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(j.id)) next.delete(j.id);
                              else next.add(j.id);
                              return next;
                            });
                          }}
                          aria-label={`Sélectionner ${tabLabel}`}
                          className="w-5 h-5 mt-0.5 rounded border-slate-300 text-[#0a5b9c] focus:ring-[#0a5b9c] cursor-pointer shrink-0"
                        />
                        <div
                          onClick={() => onOpenJournal(j.id)}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-extrabold tabular-nums ${
                                kind === 'jf'
                                  ? 'text-purple-800'
                                  : kind === 'jc'
                                    ? 'text-sky-800'
                                    : kind === 'intemperie'
                                      ? 'text-cyan-800'
                                      : kind === 'standby'
                                        ? 'text-amber-800'
                                        : 'text-[#0a5b9c]'
                              }`}
                            >
                              {tabLabel}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">
                              {dayNameFR(j.date)}
                            </span>
                            <span className="text-xs font-mono text-slate-400">
                              N° {j.journalNum}
                            </span>
                            {j.signatureControleur && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                                Signé rédacteur : {j.signatureControleur.signerName}
                              </span>
                            )}
                            {j.signatureLecteur && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-200 text-emerald-950">
                                Signé lecteur : {j.signatureLecteur.signerName}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 truncate mt-1">
                            {preview}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                        <button
                          type="button"
                          onClick={() => onOpenJournal(j.id)}
                          className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          Consulter
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSignJournals(
                              [j],
                              currentRole,
                              `${tabLabel} (N° ${j.journalNum})`
                            )
                          }
                          className="min-h-[38px] px-3 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Signer
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {alreadySignedByRole.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Déjà signées par votre rôle ({alreadySignedByRole.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[...alreadySignedByRole].reverse().map((j) => {
                  const bothSigned =
                    Boolean(j.signatureControleur) && Boolean(j.signatureLecteur);
                  return (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => onOpenJournal(j.id)}
                      className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold tabular-nums flex items-center gap-1.5 cursor-pointer ${
                        bothSigned
                          ? 'border-emerald-500 bg-emerald-200/80 text-emerald-950'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                      {formatJournalDateTabLabel(j)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: WEEKS & PDF + DATE PILLS */}
      {activeTab === 'weeks' && (
        <>
          {/* Horizontal Date Tabs (JJ/MM/AA or single-page Staté / JC / JF recap) */}
          {sorted.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Pages du dossier par date (JJ/MM/AA)
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {[...sorted].reverse().map((j) => {
                  const kind = detectJournalPeriodKind(j);
                  const isCompleted = j.status === 'completed';
                  const isSignedBoth =
                    Boolean(j.signatureControleur) &&
                    Boolean(j.signatureLecteur);

                  return (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => onOpenJournal(j.id)}
                      title={`Journal N° ${j.journalNum} · ${fmtDateFR(j.date)}`}
                      className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 tabular-nums flex items-center gap-1.5 cursor-pointer transition-colors ${
                        kind === 'jf'
                          ? 'border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-900'
                          : kind === 'jc'
                            ? 'border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900'
                            : kind === 'intemperie'
                              ? 'border-cyan-300 bg-cyan-50 hover:bg-cyan-100 text-cyan-900'
                              : kind === 'standby'
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : isSignedBoth
                                  ? 'border-emerald-400 bg-emerald-200/80 hover:bg-emerald-200 text-emerald-950'
                                  : j.signatureControleur
                                    ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                                    : isCompleted
                                      ? 'border-[#0a5b9c]/35 bg-[#0a5b9c]/[0.06] hover:bg-[#0a5b9c]/10 text-[#0a5b9c]'
                                      : 'border-amber-300 bg-amber-50/70 hover:bg-amber-100 text-amber-900'
                      }`}
                    >
                      <span>{formatJournalDateTabLabel(j)}</span>
                      {isSignedBoth ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      ) : !isCompleted ? (
                        <Clock className="w-3 h-3 text-amber-700 shrink-0" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Filter */}
          {journals.length > 0 && (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filtrer les journaux par date (JJ/MM/AA), travaux, firme, événement…"
                className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
              />
            </div>
          )}

      {/* Weeks List */}
      {journals.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 sm:p-12 text-center">
          <h2 className="text-base font-bold text-slate-900">
            Aucun journal pour ce chantier
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            {canAuthor
              ? 'Créez la première page quotidienne pour démarrer le suivi.'
              : 'Aucun journal n’a encore été enregistré sur ce chantier.'}
          </p>
          {canAuthor && jdtStatus !== 'archived' && (
            <button
              type="button"
              onClick={onNewJournal}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Ouvrir le 1er journal
            </button>
          )}
        </div>
      ) : weeks.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm text-slate-600">
            Aucun journal ne correspond à « {query} ».
          </p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-2 text-sm font-semibold text-[#0a5b9c] hover:underline cursor-pointer"
          >
            Réinitialiser le filtre
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {weeks.map((wk) => {
            const visibleWeekJournals = byWeek[wk];
            const fullWeekJournals = allByWeek[wk] || visibleWeekJournals;

            const completedCount = fullWeekJournals.filter(
              (j) => j.status === 'completed'
            ).length;
            const allCompleted =
              fullWeekJournals.length > 0 &&
              completedCount === fullWeekJournals.length;

            const signedCtrlCount = fullWeekJournals.filter((j) =>
              Boolean(j.signatureControleur)
            ).length;
            const signedReaderCount = fullWeekJournals.filter((j) =>
              Boolean(j.signatureLecteur)
            ).length;

            const allSignedCtrl =
              allCompleted && signedCtrlCount === fullWeekJournals.length;
            const allSignedReader =
              allCompleted && signedReaderCount === fullWeekJournals.length;
            const allFullySigned = allSignedCtrl && allSignedReader;

            const completedUnsignedInWeek = fullWeekJournals.filter((j) => {
              if (j.status !== 'completed') return false;
              if (currentRole === 'controleur') {
                return !j.signatureControleur;
              }
              return !j.signatureLecteur;
            });

            return (
              <section
                key={wk}
                className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
              >
                {/* Week Header */}
                <div className="px-4 py-3.5 sm:px-5 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900">
                        {weekRangeLabel(wk)}
                      </h2>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                          allFullySigned
                            ? 'bg-emerald-100 text-emerald-800'
                            : allCompleted
                              ? 'bg-blue-100 text-[#0a5b9c]'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {allFullySigned
                          ? 'Semaine signée — Prête à classer'
                          : allCompleted
                            ? 'Semaine terminée — Signatures requises'
                            : `Semaine en cours (${completedCount}/${fullWeekJournals.length} terminée(s))`}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums mt-1">
                      {fullWeekJournals.length} page
                      {fullWeekJournals.length > 1 ? 's' : ''}
                      {completedCount > 0
                        ? ` · Contrôleur ${signedCtrlCount}/${fullWeekJournals.length} · Entrepreneur/Lecteur ${signedReaderCount}/${fullWeekJournals.length}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {completedUnsignedInWeek.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onSignJournals(
                            completedUnsignedInWeek,
                            currentRole,
                            weekRangeLabel(wk)
                          )
                        }
                        className="min-h-[40px] px-3.5 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white font-semibold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        {allCompleted
                          ? `Signer la semaine (${completedUnsignedInWeek.length}p · e-ID)`
                          : `Signer terminées (${completedUnsignedInWeek.length}p · e-ID)`}
                      </button>
                    )}

                    {(canAuthor || allFullySigned) && (
                      <button
                        type="button"
                        onClick={() => onPrintWeek(fullWeekJournals)}
                        className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-4 h-4" />
                        Imprimer
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={!allFullySigned}
                      onClick={() => onExportWeekPdf(fullWeekJournals)}
                      title={
                        allFullySigned
                          ? 'Télécharger le PDF authentifié de la semaine'
                          : 'Disponible une fois toutes les pages terminées et signées par le contrôleur et le lecteur'
                      }
                      className={`min-h-[40px] px-3.5 rounded-xl font-semibold text-xs sm:text-sm flex items-center gap-1.5 transition-colors ${
                        allFullySigned
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                          : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <FileDown className="w-4 h-4" />
                      {allFullySigned
                        ? 'Télécharger PDF semaine'
                        : 'PDF verrouillé (signatures)'}
                    </button>
                  </div>
                </div>

                {/* Daily Rows */}
                <div className="divide-y divide-slate-100">
                  {visibleWeekJournals.map((j) => {
                    const totalOuv = (j.ouvriers || []).reduce(
                      (s, o) => s + (Number(o.nbre) || 0),
                      0
                    );
                    const travauxClean = (j.travaux || [])
                      .map((x) => x.trim())
                      .filter(Boolean);
                    const summary =
                      travauxClean[0] ||
                      (j.etatAtmo?.length
                        ? j.etatAtmo.join(', ')
                        : 'Aucun détail saisi');

                    const periodKind = detectJournalPeriodKind(j);
                    const tabLabel = formatJournalDateTabLabel(j);
                    const isPageCompleted = j.status === 'completed';
                    const isSignedCtrl = Boolean(j.signatureControleur);
                    const isSignedReader = Boolean(j.signatureLecteur);
                    const isSignedAny = isSignedCtrl || isSignedReader;
                    const needsMySignature =
                      isPageCompleted &&
                      (currentRole === 'controleur'
                        ? !isSignedCtrl
                        : !isSignedReader);

                    return (
                      <div
                        key={j.id}
                        onClick={() => onOpenJournal(j.id)}
                        className="px-4 py-3 sm:px-5 hover:bg-slate-50/80 transition-colors cursor-pointer flex items-center justify-between gap-3 min-h-[68px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span
                              className={`text-sm font-extrabold tabular-nums ${
                                periodKind === 'jf'
                                  ? 'text-purple-800'
                                  : periodKind === 'jc'
                                    ? 'text-sky-800'
                                    : periodKind === 'intemperie'
                                      ? 'text-cyan-800'
                                      : periodKind === 'standby'
                                        ? 'text-amber-800'
                                        : 'text-[#0a5b9c]'
                              }`}
                            >
                              {tabLabel}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">
                              {dayNameFR(j.date)}
                            </span>
                            <span className="text-xs font-mono text-slate-400 tabular-nums">
                              N° {j.journalNum}
                            </span>
                            {periodKind && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                                1 page récap
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                                isPageCompleted
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {isPageCompleted ? 'Page terminée' : 'En cours'}
                            </span>
                            {isSignedAny && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 inline-flex items-center gap-1">
                                <Lock className="w-3 h-3 text-slate-500" />
                                Verrouillée
                              </span>
                            )}
                            {j.preposeSurveillance &&
                              j.preposeSurveillance !==
                                chantier.preposeSurveillance && (
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200">
                                  Préposé : {j.preposeSurveillance}
                                </span>
                              )}
                            {!periodKind && (
                              <span className="text-xs text-slate-500 inline-flex items-center gap-1 tabular-nums">
                                <Users className="w-3.5 h-3.5 text-slate-400" />
                                {totalOuv} ouvrier{totalOuv > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-slate-600 truncate mt-1">
                            {summary}
                            {travauxClean.length > 1
                              ? ` (+${travauxClean.length - 1} ligne${
                                  travauxClean.length > 2 ? 's' : ''
                                })`
                              : ''}
                          </p>

                          {isPageCompleted && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  isSignedCtrl
                                    ? 'text-emerald-700'
                                    : 'text-slate-400'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Contrôleur :{' '}
                                {isSignedCtrl
                                  ? `${j.signatureControleur!.signerName} (${formatSignatureMethodLabel(j.signatureControleur!.method, j.signatureControleur!.hardwareVerified)})`
                                  : 'Non signé'}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  isSignedReader
                                    ? 'text-emerald-700'
                                    : 'text-slate-400'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Lecteur :{' '}
                                {isSignedReader
                                  ? `${j.signatureLecteur!.signerName} (${formatSignatureMethodLabel(j.signatureLecteur!.method, j.signatureLecteur!.hardwareVerified)})`
                                  : 'Non signé'}
                              </span>
                            </div>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-1.5 shrink-0 -mr-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {needsMySignature && (
                            <button
                              type="button"
                              onClick={() =>
                                onSignJournals(
                                  [j],
                                  currentRole,
                                  `${tabLabel} (N° ${j.journalNum})`
                                )
                              }
                              className="min-h-[38px] px-3 rounded-xl border border-[#0a5b9c] text-[#0a5b9c] hover:bg-[#0a5b9c] hover:text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Signer
                            </button>
                          )}

                          {canAuthor && jdtStatus !== 'archived' && (
                            <button
                              type="button"
                              onClick={() => onDuplicateJournal(j)}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#0a5b9c] hover:bg-slate-100 cursor-pointer"
                              title="Dupliquer vers un nouveau journal"
                              aria-label="Dupliquer le journal"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                          )}

                          {isOwner && !isSignedAny && (
                            <button
                              type="button"
                              onClick={() => onDeleteJournal(j)}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              title="Supprimer le journal"
                              aria-label="Supprimer le journal"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}
