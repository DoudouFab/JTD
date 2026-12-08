import { useEffect, useRef, useState } from 'react';
import {
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  Trash2,
  X,
  Check,
  AlertCircle,
  Lock,
  Mail,
  Send,
  Copy,
  Plus,
  KeyRound,
  RefreshCw,
  UserCheck,
  Link2,
  EyeOff,
} from 'lucide-react';
import { STANDARD_TRAVAUX_PRESETS, type Chantier } from '../types';
import { copyMaskedLinkHtml } from '../utils/clipboardHtml';
import {
  clampEmailList,
  generateDossierPinCode,
  normalizeDossierPinCode,
} from '../utils/firestoreService';
import {
  isProjectControlerJson,
  parseProjectControlerData,
  parseProjectControlerJsonFile,
  type ProjectControlerDelaisSync,
  type ProjectControlerImportResult,
} from '../utils/projectControlerImport';
import {
  DEFAULT_DAY_FOLDER_KEY,
  DEFAULT_WEEK_FOLDER_KEY,
  deleteDirHandle,
  getDirHandle,
  isFsAccessSupported,
  pickAndStoreFolder,
  uid,
} from '../utils/storage';
import { parseChantierXlsx } from '../utils/xlsxImport';

interface ChantierModalProps {
  open: boolean;
  editingChantier: Chantier | null;
  prefillChantier?: Partial<Chantier> | null;
  prefillDelaisSync?: ProjectControlerDelaisSync | null;
  saveError?: string | null;
  onClearSaveError?: () => void;
  defaultPrepose?: string;
  defaultHoraireDebut?: string;
  defaultHoraireFin?: string;
  onClose: () => void;
  onSave: (
    chantier: Chantier,
    options?: { keepOpen?: boolean; delaisSync?: ProjectControlerDelaisSync }
  ) => Promise<boolean | void> | void;
  onNotify: (msg: string, tone?: 'default' | 'success' | 'error') => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ChantierModal({
  open,
  editingChantier,
  prefillChantier = null,
  prefillDelaisSync = null,
  saveError = null,
  onClearSaveError,
  defaultPrepose = '',
  defaultHoraireDebut = '07:30',
  defaultHoraireFin = '16:30',
  onClose,
  onSave,
  onNotify,
}: ChantierModalProps) {
  const [draftId, setDraftId] = useState<string>('');
  const [pseudo, setPseudo] = useState('');
  const [numero, setNumero] = useState('');
  const [projet, setProjet] = useState('');
  const [entrepriseNom, setEntrepriseNom] = useState('');
  const [entrepriseAdresse, setEntrepriseAdresse] = useState('');
  const [references, setReferences] = useState('');
  const [adresseChantier, setAdresseChantier] = useState('');
  const [horaireDebut, setHoraireDebut] = useState('07:30');
  const [horaireFin, setHoraireFin] = useState('16:30');
  const [dateDebut, setDateDebut] = useState('');
  const [closedAt, setClosedAt] = useState('');
  const [pendingDelaisSync, setPendingDelaisSync] =
    useState<ProjectControlerDelaisSync | null>(null);
  const [preposeSurveillance, setPreposeSurveillance] = useState('');
  const [postes, setPostes] = useState<string[]>([]);
  const [readerEmails, setReaderEmails] = useState<string[]>([]);
  const [delegateEmails, setDelegateEmails] = useState<string[]>([]);
  const [delegateName, setDelegateName] = useState('');
  const [readerAccessCode, setReaderAccessCode] = useState<string>('');
  const [maskUrlInEmail, setMaskUrlInEmail] = useState(true);
  const [savingBusy, setSavingBusy] = useState(false);

  const [dayFolderName, setDayFolderName] = useState<string | null>(null);
  const [weekFolderName, setWeekFolderName] = useState<string | null>(null);
  const [defaultDayFolderName, setDefaultDayFolderName] = useState<string | null>(
    null
  );
  const [defaultWeekFolderName, setDefaultWeekFolderName] = useState<
    string | null
  >(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const xlsxInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const fsSupported = isFsAccessSupported();

  useEffect(() => {
    if (!open) return;

    const source = editingChantier || prefillChantier;
    const id = editingChantier ? editingChantier.id : uid();
    setDraftId(id);
    setPseudo(source?.pseudo || '');
    setNumero(source?.numero || '');
    setProjet(source?.projet || '');
    setEntrepriseNom(source?.entrepriseNom || '');
    setEntrepriseAdresse(source?.entrepriseAdresse || '');
    setReferences(source?.references || '');
    setAdresseChantier(source?.adresseChantier || '');
    setHoraireDebut(source?.horaireDebut || defaultHoraireDebut);
    setHoraireFin(source?.horaireFin || defaultHoraireFin);
    setDateDebut(source?.dateDebut || '');
    setClosedAt(source?.closedAt || '');
    setPendingDelaisSync(prefillDelaisSync || null);
    setPreposeSurveillance(
      editingChantier
        ? editingChantier.preposeSurveillance
        : prefillChantier?.preposeSurveillance || defaultPrepose
    );
    setPostes(
      source?.postes?.length
        ? Array.from(
            new Set([
              ...STANDARD_TRAVAUX_PRESETS,
              ...source.postes.filter((p) => p?.trim()),
            ])
          )
        : [...STANDARD_TRAVAUX_PRESETS]
    );
    const initialEmails = editingChantier?.readerEmails?.length
      ? editingChantier.readerEmails.slice(0, 3)
      : [];
    const initialDelegateEmails = editingChantier?.delegateEmails?.length
      ? editingChantier.delegateEmails.slice(0, 3)
      : [];
    setReaderEmails(initialEmails);
    setDelegateEmails(initialDelegateEmails);
    setDelegateName(editingChantier?.delegateName || '');
    setReaderAccessCode(
      normalizeDossierPinCode(editingChantier?.readerAccessCode) ||
        (initialEmails.length > 0 || initialDelegateEmails.length > 0
          ? generateDossierPinCode()
          : '')
    );
    setSavingBusy(false);
    setErrorMsg(null);

    if (fsSupported) {
      getDirHandle(`dayFolder_${id}`).then((h) =>
        setDayFolderName(h ? h.name : null)
      );
      getDirHandle(`weekFolder_${id}`).then((h) =>
        setWeekFolderName(h ? h.name : null)
      );
      getDirHandle(DEFAULT_DAY_FOLDER_KEY).then((h) =>
        setDefaultDayFolderName(h ? h.name : null)
      );
      getDirHandle(DEFAULT_WEEK_FOLDER_KEY).then((h) =>
        setDefaultWeekFolderName(h ? h.name : null)
      );
    } else {
      setDayFolderName(null);
      setWeekFolderName(null);
      setDefaultDayFolderName(null);
      setDefaultWeekFolderName(null);
    }
  }, [
    open,
    editingChantier,
    prefillChantier,
    prefillDelaisSync,
    fsSupported,
    defaultPrepose,
    defaultHoraireDebut,
    defaultHoraireFin,
  ]);

  if (!open) return null;

  const applyProjectControlerParsed = (parsed: ProjectControlerImportResult) => {
    if (parsed.pseudo) setPseudo(parsed.pseudo);
    if (parsed.numero) setNumero(parsed.numero);
    if (parsed.projet) setProjet(parsed.projet);
    if (parsed.entrepriseNom) setEntrepriseNom(parsed.entrepriseNom);
    if (parsed.entrepriseAdresse) setEntrepriseAdresse(parsed.entrepriseAdresse);
    if (parsed.references) setReferences(parsed.references);
    if (parsed.adresseChantier) setAdresseChantier(parsed.adresseChantier);
    if (parsed.dateDebut) setDateDebut(parsed.dateDebut);
    if (parsed.preposeSurveillance) {
      setPreposeSurveillance(parsed.preposeSurveillance);
    }
    if (parsed.postes.length) {
      setPostes(
        Array.from(new Set([...STANDARD_TRAVAUX_PRESETS, ...parsed.postes]))
      );
    } else if (!postes.length) {
      setPostes([...STANDARD_TRAVAUX_PRESETS]);
    }
    setPendingDelaisSync(parsed.delaisSync);
    setErrorMsg(null);
    onClearSaveError?.();
    const avenantDetail =
      parsed.avenantsCount > 0 ? ` (dont ${parsed.avenantsCount} avenant(s))` : '';
    const vals = Object.values(parsed.delaisSync.joursMarques);
    const congeCount = vals.filter((v) => v === 'conge').length;
    const intempCount = vals.filter((v) => v === 'intemperie').length;
    const ferieCount = vals.filter((v) => v === 'ferie').length;
    const arretCount = parsed.delaisSync.arrets.length;
    const delaisParts = [
      arretCount > 0 ? `${arretCount} staté(s)` : '',
      congeCount > 0 ? `${congeCount} congé(s)` : '',
      intempCount > 0 ? `${intempCount} intempérie(s)` : '',
      ferieCount > 0 ? `${ferieCount} férié(s)` : '',
    ].filter(Boolean);
    const delaisDetail =
      delaisParts.length > 0 ? ` · Délais : ${delaisParts.join(', ')}` : '';
    onNotify(
      `Project-Controler importé : ${parsed.filledCount} info(s) · ${parsed.postes.length} poste(s)${avenantDetail}${delaisDetail}.`,
      parsed.filledCount > 0 || parsed.postes.length > 0 ? 'success' : 'default'
    );
  };

  const handleProjectControlerJsonChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const parsed = await parseProjectControlerJsonFile(file);
      applyProjectControlerParsed(parsed);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erreur de lecture du fichier JSON Project-Controler.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    }
  };

  const handleXlsxChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.name.toLowerCase().endsWith('.json')) {
      try {
        const text = await file.text();
        const raw = JSON.parse(text) as unknown;
        if (!isProjectControlerJson(raw)) {
          throw new Error(
            'Ce fichier JSON ne correspond pas à une sauvegarde Project-Controler valide.'
          );
        }
        applyProjectControlerParsed(parseProjectControlerData(raw));
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Erreur de lecture du fichier JSON Project-Controler.';
        setErrorMsg(msg);
        onNotify(msg, 'error');
      }
      return;
    }

    try {
      const parsed = await parseChantierXlsx(file);
      if (parsed.numero) setNumero(parsed.numero);
      if (parsed.projet) setProjet(parsed.projet);
      if (parsed.entrepriseNom) setEntrepriseNom(parsed.entrepriseNom);
      if (parsed.entrepriseAdresse) setEntrepriseAdresse(parsed.entrepriseAdresse);
      if (parsed.references) setReferences(parsed.references);
      if (parsed.adresseChantier) setAdresseChantier(parsed.adresseChantier);
      if (parsed.preposeSurveillance) {
        setPreposeSurveillance(parsed.preposeSurveillance);
      }
      if (parsed.postes.length) {
        setPostes(
          Array.from(new Set([...STANDARD_TRAVAUX_PRESETS, ...parsed.postes]))
        );
      } else if (!postes.length) {
        setPostes([...STANDARD_TRAVAUX_PRESETS]);
      }
      setErrorMsg(null);
      onNotify(
        parsed.filledCount > 0
          ? `${parsed.filledCount} info(s) chantier reprise(s) · ${parsed.postes.length} poste(s) de bordereau.`
          : `Aucune info chantier détectée · ${parsed.postes.length} poste(s) de bordereau.`,
        parsed.filledCount > 0 ? 'success' : 'default'
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erreur de lecture du fichier .xlsx.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    }
  };

  const handlePickFolder = async (type: 'day' | 'week') => {
    if (!draftId) return;
    try {
      const key = `${type === 'day' ? 'dayFolder_' : 'weekFolder_'}${draftId}`;
      const handle = await pickAndStoreFolder(key);
      if (handle) {
        if (type === 'day') setDayFolderName(handle.name);
        else setWeekFolderName(handle.name);
        onNotify(`Dossier « ${handle.name} » sélectionné.`, 'success');
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        onNotify('Impossible de sélectionner le dossier.', 'error');
      }
    }
  };

  const handleUnlinkFolder = async (type: 'day' | 'week') => {
    if (!draftId) return;
    const key = `${type === 'day' ? 'dayFolder_' : 'weekFolder_'}${draftId}`;
    await deleteDirHandle(key);
    if (type === 'day') setDayFolderName(null);
    else setWeekFolderName(null);
    onNotify('Dossier dissocié.');
  };

  const validateAndBuildChantier = (): Chantier | null => {
    if (!numero.trim() && !projet.trim()) {
      setErrorMsg('Indiquez au moins un numéro de chantier ou un nom de projet.');
      return null;
    }

    if (dateDebut.trim() && closedAt.trim() && closedAt.trim() < dateDebut.trim()) {
      setErrorMsg(
        'La date de clôture du chantier ne peut pas précéder l’ordre de commencer.'
      );
      return null;
    }

    for (const raw of readerEmails) {
      const trimmed = raw.trim().toLowerCase();
      if (trimmed && !EMAIL_RE.test(trimmed)) {
        setErrorMsg(
          `Adresse e-mail de lecteur invalide : « ${raw.trim()} ». Corrigez-la ou supprimez la ligne.`
        );
        return null;
      }
    }

    for (const raw of delegateEmails) {
      const trimmed = raw.trim().toLowerCase();
      if (trimmed && !EMAIL_RE.test(trimmed)) {
        setErrorMsg(
          `Adresse e-mail de rédacteur remplaçant invalide : « ${raw.trim()} ». Corrigez-la ou supprimez la ligne.`
        );
        return null;
      }
    }

    const cleanedEmails = clampEmailList(readerEmails, 3);
    const cleanedDelegateEmails = clampEmailList(delegateEmails, 3);
    const effectivePin =
      normalizeDossierPinCode(readerAccessCode) ||
      (cleanedEmails.length > 0 || cleanedDelegateEmails.length > 0
        ? generateDossierPinCode()
        : '');
    if (effectivePin && effectivePin !== readerAccessCode) {
      setReaderAccessCode(effectivePin);
    }

    setErrorMsg(null);
    return {
      id: draftId,
      ownerId: editingChantier?.ownerId,
      ownerName: editingChantier?.ownerName,
      visibility: 'private',
      readerIds: editingChantier?.readerIds || [],
      readerEmails: cleanedEmails,
      delegateEmails: cleanedDelegateEmails,
      delegateName: delegateName.trim(),
      readerAccessCode: effectivePin,
      pseudo: pseudo.trim(),
      numero: numero.trim(),
      projet: projet.trim(),
      entrepriseNom: entrepriseNom.trim(),
      entrepriseAdresse: entrepriseAdresse.trim(),
      references: references.trim(),
      adresseChantier: adresseChantier.trim(),
      horaireDebut: horaireDebut || '07:30',
      horaireFin: horaireFin || '16:30',
      dateDebut: dateDebut.trim(),
      preposeSurveillance: preposeSurveillance.trim(),
      postes,
      jdtStatus: editingChantier?.jdtStatus || 'active',
      standbySince: editingChantier?.standbySince || '',
      closedAt: closedAt.trim(),
      standbyPeriods: editingChantier?.standbyPeriods || [],
    };
  };

  const buildShareLink = (): string => {
    try {
      const url = new URL(window.location.origin + window.location.pathname);
      url.searchParams.set('chantier', draftId);
      return url.toString();
    } catch {
      return `${window.location.origin}/?chantier=${encodeURIComponent(draftId)}`;
    }
  };

  const buildEmailContent = (pinOverride?: string) => {
    const refText = references.trim() || numero.trim() || draftId;
    const titre =
      [numero.trim(), projet.trim()].filter(Boolean).join(' — ') ||
      'Journal des travaux';
    const shareLink = buildShareLink();
    const effectivePin =
      normalizeDossierPinCode(pinOverride || readerAccessCode) ||
      generateDossierPinCode();
    const subject = `Accès Journal des travaux — ${titre} (Réf. ${refText})`;
    const headerLines = [
      'Bonjour,',
      '',
      `Voici vos accès à la consultation de votre journal des travaux (référence : ${refText}${projet.trim() ? ` — ${projet.trim()}` : ''}) :`,
    ];
    const footerLines = [
      `Code d'accès (6 chiffres) : ${effectivePin}`,
      '',
      'Comment vous connecter :',
      `- Avec cette adresse e-mail via Google OU via l'onglet « E-mail pro » → « 1re connexion » en utilisant ce code à 6 chiffres (${effectivePin}) comme mot de passe de départ.`,
      `- Si un code d'accès au dossier vous est demandé, saisissez le code : ${effectivePin} (accès en lecture seule et signature pour ce dossier uniquement).`,
      '',
      'Merci de bien vouloir consulter régulièrement et approuver les pages rédigées et terminées.',
      '',
      preposeSurveillance.trim()
        ? `Bien à vous,\n${preposeSurveillance.trim()}`
        : 'Bien à vous,',
    ];
    const body = [
      ...headerLines,
      maskUrlInEmail
        ? `Application : Mes JDT — INASEP (Dossier Réf. ${refText}) — [Collez ici le lien cliquable copié ou ouvrez votre application Mes JDT]`
        : `Lien d'accès au dossier : ${shareLink}`,
      ...footerLines,
    ].join('\n');
    const htmlBefore = headerLines.join('\n');
    const htmlAfter = footerLines.join('\n');
    return { subject, body, shareLink, effectivePin, htmlBefore, htmlAfter };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = validateAndBuildChantier();
    if (!payload) return;
    setSavingBusy(true);
    try {
      await onSave(payload, {
        delaisSync: pendingDelaisSync || undefined,
      });
    } finally {
      setSavingBusy(false);
    }
  };

  const handleSaveAndSendMail = async () => {
    const payload = validateAndBuildChantier();
    if (!payload) return;
    const emails = payload.readerEmails || [];
    if (!emails.length) {
      setErrorMsg(
        'Encodez au moins une adresse e-mail ci-dessous pour envoyer les accès.'
      );
      return;
    }

    setSavingBusy(true);
    try {
      const savedOk = await onSave(payload, {
        keepOpen: true,
        delaisSync: pendingDelaisSync || undefined,
      });
      if (savedOk === false) return;

      const { subject, body, shareLink, htmlBefore, htmlAfter } =
        buildEmailContent(payload.readerAccessCode);
      if (maskUrlInEmail) {
        await copyMaskedLinkHtml({
          url: shareLink,
          linkLabel: 'Ouvrir le dossier dans Mes JDT',
          plainTextFallback: `Objet : ${subject}\n\n${htmlBefore}\nOuvrir le dossier dans Mes JDT (${shareLink})\n${htmlAfter}`,
          htmlBefore,
          htmlAfter,
        });
      }
      const mailtoHref = `mailto:${encodeURIComponent(emails.join(','))}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.location.href = mailtoHref;
      onNotify(
        maskUrlInEmail
          ? `Chantier enregistré, e-mail prêt et lien masqué copié pour ${emails.join(', ')}.`
          : `Chantier enregistré et e-mail préparé pour ${emails.join(', ')}.`,
        'success'
      );
    } finally {
      setSavingBusy(false);
    }
  };

  const handleCopyEmailText = async () => {
    const payload = validateAndBuildChantier();
    if (!payload) return;
    const { subject, body, shareLink, htmlBefore, htmlAfter } =
      buildEmailContent(payload.readerAccessCode);
    const ok = maskUrlInEmail
      ? await copyMaskedLinkHtml({
          url: shareLink,
          linkLabel: 'Ouvrir le dossier dans Mes JDT',
          plainTextFallback: `Objet : ${subject}\n\n${body}`,
          htmlBefore: `Objet : ${subject}\n\n${htmlBefore}`,
          htmlAfter,
        })
      : await navigator.clipboard
          .writeText(`Objet : ${subject}\n\n${body}`)
          .then(() => true)
          .catch(() => false);
    if (ok) {
      onNotify(
        maskUrlInEmail
          ? 'Message copié avec lien HTML masqué (collez dans Gmail/Outlook).'
          : 'Message d’accès et lien copiés dans le presse-papiers.',
        'success'
      );
    } else {
      onNotify('Copie automatique impossible sur ce navigateur.', 'error');
    }
  };

  const handleCopyMaskedLinkOnly = async () => {
    const shareLink = buildShareLink();
    const label = `Ouvrir le dossier ${numero.trim() || projet.trim() || 'Mes JDT'}`;
    const ok = await copyMaskedLinkHtml({
      url: shareLink,
      linkLabel: label,
      plainTextFallback: shareLink,
    });
    if (ok) {
      onNotify(
        `Lien masqué « ${label} » copié (collez-le directement dans votre e-mail).`,
        'success'
      );
    } else {
      onNotify('Copie automatique impossible sur ce navigateur.', 'error');
    }
  };

  const buildDelegateEmailContent = (pinOverride?: string) => {
    const refText = references.trim() || numero.trim() || draftId;
    const titre =
      [numero.trim(), projet.trim()].filter(Boolean).join(' — ') ||
      'Journal des travaux';
    const shareLink = buildShareLink();
    const effectivePin =
      normalizeDossierPinCode(pinOverride || readerAccessCode) ||
      generateDossierPinCode();
    const nomRemplacant = delegateName.trim();
    const subject = `Autorisation de rédaction JDT — ${titre} (Réf. ${refText})`;
    const headerLines = [
      nomRemplacant ? `Bonjour ${nomRemplacant},` : 'Bonjour,',
      '',
      `Je vous transfère l'autorisation de suivi et de rédaction du journal des travaux pour ce chantier uniquement (${refText}${projet.trim() ? ` — ${projet.trim()}` : ''}) :`,
    ];
    const footerLines = [
      `Code d'accès (6 chiffres) : ${effectivePin}`,
      '',
      'Portée de votre autorisation :',
      '- Consultation complète de ce chantier uniquement.',
      '- Rédaction de nouvelles pages et complétion des pages « En cours ».',
      '- Les pages déjà validées/terminées restent verrouillées et ne peuvent pas être modifiées.',
      '- Signature e-ID en votre propre nom (votre nom apparaît comme préposé à la surveillance pour vos jours rédigés).',
      '',
      'Comment vous connecter :',
      `- Connectez-vous avec cette adresse e-mail via Google OU via l'onglet « E-mail pro » → « 1re connexion » en utilisant le code à 6 chiffres (${effectivePin}).`,
      `- Si un code de dossier est demandé, saisissez : ${effectivePin}.`,
      '',
      preposeSurveillance.trim()
        ? `Bien à vous,\n${preposeSurveillance.trim()}`
        : 'Bien à vous,',
    ];
    const body = [
      ...headerLines,
      maskUrlInEmail
        ? `Application : Mes JDT — INASEP (Dossier Réf. ${refText}) — [Collez ici le lien cliquable copié ou ouvrez votre application Mes JDT]`
        : `Lien d'accès au chantier : ${shareLink}`,
      ...footerLines,
    ].join('\n');
    const htmlBefore = headerLines.join('\n');
    const htmlAfter = footerLines.join('\n');
    return { subject, body, shareLink, effectivePin, htmlBefore, htmlAfter };
  };

  const handleSaveAndSendDelegateMail = async () => {
    const payload = validateAndBuildChantier();
    if (!payload) return;
    const emails = payload.delegateEmails || [];
    if (!emails.length) {
      setErrorMsg(
        'Encodez au moins une adresse e-mail de rédacteur remplaçant.'
      );
      return;
    }

    setSavingBusy(true);
    try {
      const savedOk = await onSave(payload, {
        keepOpen: true,
        delaisSync: pendingDelaisSync || undefined,
      });
      if (savedOk === false) return;

      const { subject, body, shareLink, htmlBefore, htmlAfter } =
        buildDelegateEmailContent(payload.readerAccessCode);
      if (maskUrlInEmail) {
        await copyMaskedLinkHtml({
          url: shareLink,
          linkLabel: 'Ouvrir le chantier dans Mes JDT',
          plainTextFallback: `Objet : ${subject}\n\n${htmlBefore}\nOuvrir le chantier dans Mes JDT (${shareLink})\n${htmlAfter}`,
          htmlBefore,
          htmlAfter,
        });
      }
      const mailtoHref = `mailto:${encodeURIComponent(emails.join(','))}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.location.href = mailtoHref;
      onNotify(
        maskUrlInEmail
          ? `Autorisation enregistrée, e-mail prêt et lien masqué copié pour ${emails.join(', ')}.`
          : `Autorisation enregistrée et e-mail préparé pour ${emails.join(', ')}.`,
        'success'
      );
    } finally {
      setSavingBusy(false);
    }
  };

  const handleCopyDelegateEmailText = async () => {
    const payload = validateAndBuildChantier();
    if (!payload) return;
    const { subject, body, shareLink, htmlBefore, htmlAfter } =
      buildDelegateEmailContent(payload.readerAccessCode);
    const ok = maskUrlInEmail
      ? await copyMaskedLinkHtml({
          url: shareLink,
          linkLabel: 'Ouvrir le chantier dans Mes JDT',
          plainTextFallback: `Objet : ${subject}\n\n${body}`,
          htmlBefore: `Objet : ${subject}\n\n${htmlBefore}`,
          htmlAfter,
        })
      : await navigator.clipboard
          .writeText(`Objet : ${subject}\n\n${body}`)
          .then(() => true)
          .catch(() => false);
    if (ok) {
      onNotify(
        maskUrlInEmail
          ? 'Message de transfert copié avec lien HTML masqué.'
          : 'Message de transfert et lien copiés dans le presse-papiers.',
        'success'
      );
    } else {
      onNotify('Copie automatique impossible sur ce navigateur.', 'error');
    }
  };

  const validEmailsCount = clampEmailList(readerEmails, 3).length;
  const validDelegateEmailsCount = clampEmailList(delegateEmails, 3).length;
  const displayedPin = normalizeDossierPinCode(readerAccessCode);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0 bg-white">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {editingChantier ? 'Modifier le chantier' : 'Nouveau chantier'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Renseignez les coordonnées ou importez un fichier Project-Controler (.json) ou Excel 3P (.xlsx).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-5">
          {/* Excel 3P / Project-Controler JSON Import Banner */}
          <div className="rounded-xl border border-dashed border-[#0a5b9c]/40 bg-[#0a5b9c]/[0.03] p-4 flex flex-col gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0a5b9c]/10 text-[#0a5b9c] flex items-center justify-center shrink-0">
                <FileJson className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">
                  Importer depuis Project-Controler (.json) ou Excel 3P (.xlsx)
                </div>
                <div className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  Récupère automatiquement le N° de marché, le projet, le pseudo,
                  l&apos;entreprise, le lieu, le surveillant et tous les postes du
                  bordereau (y compris avenants PC).
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:pl-[52px]">
              <input
                ref={jsonInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={handleProjectControlerJsonChange}
              />
              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="min-h-[42px] px-3.5 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileJson className="w-4 h-4" />
                JSON Project-Controler
              </button>

              <input
                ref={xlsxInputRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={handleXlsxChange}
              />
              <button
                type="button"
                onClick={() => xlsxInputRef.current?.click()}
                className="min-h-[42px] px-3.5 rounded-xl border border-[#0a5b9c]/40 bg-white hover:bg-[#0a5b9c]/5 text-[#0a5b9c] text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Excel 3P (.xlsx)
              </button>
            </div>
          </div>

          {postes.length > 0 && (
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
              <span className="font-medium flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  <strong className="tabular-nums">{postes.length}</strong> ligne(s)
                  pré-encodées (mentions standard + postes du bordereau) prêtes pour la Section B
                </span>
              </span>
              <button
                type="button"
                onClick={() => setPostes([...STANDARD_TRAVAUX_PRESETS])}
                className="text-emerald-800 hover:text-red-700 font-semibold underline cursor-pointer ml-3 shrink-0"
              >
                Réinitialiser postes
              </button>
            </div>
          )}

          {pendingDelaisSync &&
            (pendingDelaisSync.arrets.length > 0 ||
            Object.keys(pendingDelaisSync.joursMarques).length > 0 ? (
              <div className="px-3.5 py-2.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <FileJson className="w-4 h-4 text-[#0a5b9c] shrink-0" />
                  <span>
                    Feuille de délais Project-Controler prête à synchroniser à
                    l&apos;enregistrement
                  </span>
                </div>
                <div className="text-sky-900 leading-relaxed">
                  {(() => {
                    const vals = Object.values(pendingDelaisSync.joursMarques);
                    const cCount = vals.filter((v) => v === 'conge').length;
                    const iCount = vals.filter((v) => v === 'intemperie').length;
                    const fCount = vals.filter((v) => v === 'ferie').length;
                    const sCount = pendingDelaisSync.arrets.length;
                    return [
                      sCount > 0 ? `${sCount} période(s) statée(s)` : '',
                      cCount > 0 ? `${cCount} congé(s)` : '',
                      iCount > 0 ? `${iCount} intempérie(s)` : '',
                      fCount > 0 ? `${fCount} férié(s)` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  })()}{' '}
                  (ajoute en 1re ligne d&apos;activité sans jamais écraser un
                  JDT existant).
                </div>
              </div>
            ) : (
              <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Fichier Project-Controler analysé : aucun congé, intempérie,
                jour férié ou arrêt trouvé dans ce JSON.
              </div>
            ))}

          {(errorMsg || saveError) && (
            <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 break-words">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg || saveError}</span>
            </div>
          )}

          {/* Strict Private Isolation Notice */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#0a5b9c] shrink-0 mt-0.5" />
            <div className="text-xs text-slate-600 leading-relaxed">
              <strong className="text-slate-900">Chantier personnel (privé)</strong> :
              vous seul pouvez rédiger ces journaux. Pour accorder un{' '}
              <strong>accès automatique en lecture seule &amp; signature</strong>{' '}
              à l&apos;entrepreneur ou au maître d&apos;ouvrage sur{' '}
              <strong>ce dossier uniquement</strong>, encodez 0 à 3 adresses
              e-mail ci-dessous.
            </div>
          </div>

          {/* Basic Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                N° de chantier
              </label>
              <input
                type="text"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                placeholder="ex. 2026-042"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Références
              </label>
              <input
                type="text"
                value={references}
                onChange={(e) => setReferences(e.target.value)}
                placeholder="ex. 25279-11-3"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
              Nom du projet
            </label>
            <input
              type="text"
              lang="fr"
              spellCheck={true}
              value={projet}
              onChange={(e) => setProjet(e.target.value)}
              placeholder="ex. Égouttage Rue de la Station"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
              Pseudo du chantier (optionnel — titre onglet &amp; carte)
            </label>
            <input
              type="text"
              lang="fr"
              maxLength={80}
              value={pseudo}
              onChange={(e) => setPseudo(e.target.value)}
              placeholder="ex. Rue Station (raccourci visuel pour cliquer vite)"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Utilisé uniquement comme titre sur les cartes et onglets de l&apos;application (n&apos;apparaît jamais sur les fiches A4 ni dans les PDF).
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Entreprise adjudicataire
              </label>
              <input
                type="text"
                lang="fr"
                spellCheck={true}
                value={entrepriseNom}
                onChange={(e) => setEntrepriseNom(e.target.value)}
                placeholder="Nom de la firme"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Préposé à la surveillance
              </label>
              <input
                type="text"
                value={preposeSurveillance}
                onChange={(e) => setPreposeSurveillance(e.target.value)}
                placeholder="Nom du surveillant INASEP"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Adresse de l&apos;entreprise
              </label>
              <textarea
                rows={2}
                lang="fr"
                spellCheck={true}
                value={entrepriseAdresse}
                onChange={(e) => setEntrepriseAdresse(e.target.value)}
                placeholder="Rue, CP, Localité"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15 resize-y"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Adresse du chantier
              </label>
              <textarea
                rows={2}
                lang="fr"
                spellCheck={true}
                value={adresseChantier}
                onChange={(e) => setAdresseChantier(e.target.value)}
                placeholder="Rue, Commune"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15 resize-y"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Ordre de commencer (début)
              </label>
              <input
                type="date"
                value={dateDebut}
                max={closedAt || undefined}
                onChange={(e) => setDateDebut(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 tabular-nums focus:outline-none focus:border-[#0a5b9c]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Date de clôture (fin chantier)
              </label>
              <input
                type="date"
                value={closedAt}
                min={dateDebut || undefined}
                onChange={(e) => setClosedAt(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 tabular-nums focus:outline-none focus:border-[#0a5b9c]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Horaire début
              </label>
              <input
                type="time"
                value={horaireDebut}
                onChange={(e) => setHoraireDebut(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 tabular-nums focus:outline-none focus:border-[#0a5b9c]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Horaire fin
              </label>
              <input
                type="time"
                value={horaireFin}
                onChange={(e) => setHoraireFin(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 tabular-nums focus:outline-none focus:border-[#0a5b9c]"
              />
            </div>
          </div>

          {/* OneDrive Folders */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Dossiers OneDrive / PC (export PDF automatique)
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {fsSupported
                  ? 'Sélectionnez les sous-dossiers OneDrive synchronisés sur cet appareil pour y déposer directement les PDF.'
                  : 'Sur ce navigateur (ex. Safari iOS), les PDF seront téléchargés automatiquement dans Fichiers / Téléchargements.'}
              </p>
            </div>

            {fsSupported && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-white border border-slate-200 p-3">
                  <div className="text-xs font-semibold text-slate-500">
                    Dossier PDF Journées
                  </div>
                  <div className="text-sm font-semibold text-slate-900 truncate mt-0.5 mb-2.5">
                    {dayFolderName
                      ? dayFolderName
                      : defaultDayFolderName
                        ? `Défaut du compte : ${defaultDayFolderName}`
                        : 'Non lié (téléchargement)'}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handlePickFolder('day')}
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Choisir
                    </button>
                    {dayFolderName && (
                      <button
                        type="button"
                        onClick={() => handleUnlinkFolder('day')}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 cursor-pointer"
                        title="Dissocier"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-white border border-slate-200 p-3">
                  <div className="text-xs font-semibold text-slate-500">
                    Dossier PDF Semaines
                  </div>
                  <div className="text-sm font-semibold text-slate-900 truncate mt-0.5 mb-2.5">
                    {weekFolderName
                      ? weekFolderName
                      : defaultWeekFolderName
                        ? `Défaut du compte : ${defaultWeekFolderName}`
                        : 'Non lié (téléchargement)'}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handlePickFolder('week')}
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Choisir
                    </button>
                    {weekFolderName && (
                      <button
                        type="button"
                        onClick={() => handleUnlinkFolder('week')}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 cursor-pointer"
                        title="Dissocier"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Single-dossier Email Reader & Signer Sharing (0 to 3 emails) */}
          <div className="rounded-xl border border-[#0a5b9c]/25 bg-[#0a5b9c]/[0.03] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#0a5b9c]/10 text-[#0a5b9c] flex items-center justify-center shrink-0 mt-0.5">
                  <Mail className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    Partage lecture seule &amp; signature (0 à 3 e-mails)
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Une fois encodées et enregistrées, ces adresses accèdent
                    automatiquement à <strong>ce chantier uniquement</strong>{' '}
                    (consultation à tout moment des pages En cours &amp;
                    Terminées, signature e-ID des pages terminées).
                  </p>
                </div>
              </div>
              {readerEmails.length < 3 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!normalizeDossierPinCode(readerAccessCode)) {
                      setReaderAccessCode(generateDossierPinCode());
                    }
                    setReaderEmails((prev) => [...prev, '']);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-[#0a5b9c]/40 bg-white hover:bg-[#0a5b9c]/5 text-[#0a5b9c] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-center"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ajouter ({readerEmails.length}/3)
                </button>
              )}
            </div>

            {readerEmails.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-500">
                Aucune adresse e-mail encodée (0/3). Cliquez sur{' '}
                <strong>« Ajouter »</strong> pour inviter l&apos;entrepreneur ou
                un destinataire à consulter et signer ce dossier.
              </div>
            ) : (
              <div className="space-y-2">
                {readerEmails.map((em, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="email"
                      value={em}
                      onChange={(e) => {
                        const val = e.target.value;
                        setReaderEmails((prev) =>
                          prev.map((item, i) => (i === idx ? val : item))
                        );
                      }}
                      placeholder={`Destinataire ${idx + 1} (ex. conducteur@entreprise.be)`}
                      className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0a5b9c] focus:ring-2 focus:ring-[#0a5b9c]/15"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setReaderEmails((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 hover:text-red-600 hover:border-red-200 cursor-pointer shrink-0"
                      title="Retirer cette adresse"
                      aria-label="Retirer cette adresse"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {(readerEmails.length > 0 || displayedPin) && (
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-slate-700">
                  <KeyRound className="w-4 h-4 text-[#0a5b9c] shrink-0" />
                  <span>Code d&apos;accès du dossier (6 chiffres) :</span>
                  <span className="font-mono text-sm font-extrabold tracking-widest text-[#0a5b9c] bg-[#0a5b9c]/[0.06] px-2.5 py-1 rounded-lg border border-[#0a5b9c]/20">
                    {displayedPin || '—'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReaderAccessCode(generateDossierPinCode())}
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Nouveau code
                </button>
              </div>
            )}

            {(readerEmails.length > 0 || delegateEmails.length > 0) && (
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={maskUrlInEmail}
                    onChange={(e) => setMaskUrlInEmail(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#0a5b9c] focus:ring-[#0a5b9c]"
                  />
                  <EyeOff className="w-3.5 h-3.5 text-[#0a5b9c] shrink-0" />
                  <span>
                    Masquer l&apos;adresse brute dans l&apos;e-mail (copier lien HTML cliquable)
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => void handleCopyMaskedLinkOnly()}
                  className="min-h-[32px] px-2.5 rounded-lg border border-[#0a5b9c]/30 bg-[#0a5b9c]/[0.05] hover:bg-[#0a5b9c]/10 text-[#0a5b9c] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Copier lien masqué seul
                </button>
              </div>
            )}

            {validEmailsCount > 0 && (
              <div className="pt-1 space-y-2.5">
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-[11px] text-slate-600 leading-relaxed whitespace-pre-line">
                  <div className="font-bold text-slate-800 mb-1">
                    Aperçu du message d&apos;invitation :
                  </div>
                  {buildEmailContent().body}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingBusy}
                    onClick={() => void handleSaveAndSendMail()}
                    className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-4 h-4" />
                    {savingBusy
                      ? 'Enregistrement…'
                      : `Enregistrer et envoyer par e-mail (${validEmailsCount})`}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyEmailText()}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {maskUrlInEmail
                      ? 'Copier message (lien masqué)'
                      : 'Copier message & lien'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Transfert d'autorisation de rédaction (remplaçant) */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/45 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-600/10 text-indigo-700 flex items-center justify-center shrink-0 mt-0.5">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    Transfert d&apos;autorisation de rédaction (remplaçant)
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Autorise un remplaçant à suivre et rédiger de nouveaux jours
                    sur <strong>ce chantier uniquement</strong>, à signer en son
                    nom et à remplacer le nom du préposé sur ses jours rédigés.
                    Les JDT déjà validés restent verrouillés.
                  </p>
                </div>
              </div>
              {delegateEmails.length < 3 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!normalizeDossierPinCode(readerAccessCode)) {
                      setReaderAccessCode(generateDossierPinCode());
                    }
                    setDelegateEmails((prev) => [...prev, '']);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-center"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ajouter ({delegateEmails.length}/3)
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom du responsable / préposé remplaçant (pré-rempli sur ses jours)
              </label>
              <input
                type="text"
                value={delegateName}
                onChange={(e) => setDelegateName(e.target.value)}
                placeholder="ex. J. Dupont (affiché comme préposé à la surveillance)"
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {delegateEmails.length === 0 ? (
              <div className="rounded-xl border border-dashed border-indigo-200 bg-white px-3.5 py-2.5 text-xs text-slate-500">
                Aucun rédacteur remplaçant configuré. Cliquez sur{' '}
                <strong>« Ajouter »</strong> pour transférer l&apos;autorisation
                de rédaction par e-mail.
              </div>
            ) : (
              <div className="space-y-2">
                {delegateEmails.map((em, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="email"
                      value={em}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDelegateEmails((prev) =>
                          prev.map((item, i) => (i === idx ? val : item))
                        );
                      }}
                      placeholder={`E-mail du remplaçant ${idx + 1} (ex. collegue@inasep.be)`}
                      className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDelegateEmails((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 hover:text-red-600 hover:border-red-200 cursor-pointer shrink-0"
                      title="Retirer ce remplaçant"
                      aria-label="Retirer ce remplaçant"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {validDelegateEmailsCount > 0 && (
              <div className="pt-1 space-y-2.5">
                <div className="rounded-xl border border-indigo-200/80 bg-white p-3 text-[11px] text-slate-600 leading-relaxed whitespace-pre-line">
                  <div className="font-bold text-slate-800 mb-1">
                    Aperçu du message de transfert :
                  </div>
                  {buildDelegateEmailContent().body}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingBusy}
                    onClick={() => void handleSaveAndSendDelegateMail()}
                    className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-4 h-4" />
                    {savingBusy
                      ? 'Enregistrement…'
                      : `Enregistrer et envoyer au remplaçant (${validDelegateEmailsCount})`}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyDelegateEmailText()}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {maskUrlInEmail
                      ? 'Copier transfert (lien masqué)'
                      : 'Copier transfert & lien'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={savingBusy}
              className="min-h-[44px] px-5 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white font-semibold text-sm cursor-pointer disabled:opacity-60"
            >
              {savingBusy
                ? 'Enregistrement…'
                : editingChantier
                  ? 'Enregistrer'
                  : 'Créer le chantier'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
