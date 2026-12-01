import { useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileDown,
  HelpCircle,
  ShieldCheck,
  X,
} from 'lucide-react';

const TUTORIAL_STORAGE_PREFIX = 'jt_consult_tutorial_seen_v1_';

export function hasSeenConsultTutorial(uid: string): boolean {
  try {
    return localStorage.getItem(`${TUTORIAL_STORAGE_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markConsultTutorialSeen(uid: string): void {
  try {
    localStorage.setItem(`${TUTORIAL_STORAGE_PREFIX}${uid}`, '1');
  } catch {
    // ignore storage failures
  }
}

interface ConsultationTutorialModalProps {
  open: boolean;
  onClose: () => void;
}

const STEPS = [
  {
    icon: Calendar,
    badge: 'Étape 1 sur 4',
    title: 'Lire le calendrier annuel du chantier',
    description:
      "Dès l'ouverture d'un chantier, le calendrier annuel affiche l'ordre de commencer (cadre bleu) et l'avancement de chaque journée.",
    bullets: [
      {
        dot: 'bg-red-500',
        text: 'Point rouge : jour passé non encore rempli par le surveillant.',
      },
      {
        dot: 'bg-orange-500',
        text: 'Point orange : jour passé entamé mais pas encore terminé.',
      },
      {
        dot: 'bg-yellow-400',
        text: "Point jaune : journée d'aujourd'hui en cours de rédaction.",
      },
      {
        dot: 'bg-emerald-600',
        text: 'Point vert : page marquée terminée, prête à être consultée et signée.',
      },
      {
        box: 'bg-emerald-100 border-emerald-300',
        text: 'Fond vert pâle : signé côté rédacteur · Fond vert intense : validé et signé des 2 côtés.',
      },
      {
        box: 'bg-purple-50 border-purple-300',
        text: 'Cases hachurées : chantier staté (ambre), congés C (bleu ciel) ou jours fériés wallons JF (mauve).',
      },
    ],
  },
  {
    icon: CheckCircle2,
    badge: 'Étape 2 sur 4',
    title: 'Consulter le détail d’une journée',
    description:
      'Touchez n’importe quel jour du calendrier (ou de l’onglet Semaines) pour ouvrir la fiche A4 complète : météo, main-d’œuvre, travaux effectués et remarques.',
    bullets: [
      {
        dot: 'bg-[#0a5b9c]',
        text: 'Sur smartphone, utilisez le bouton « Zoom mois » au-dessus du calendrier pour agrandir les cases.',
      },
      {
        dot: 'bg-emerald-600',
        text: 'Vous pouvez consulter à tout moment les pages « En cours » et les pages « Page terminée ».',
      },
    ],
  },
  {
    icon: ShieldCheck,
    badge: 'Étape 3 sur 4',
    title: 'Enchaîner vos signatures dans « Prêts à signer »',
    description:
      'Pour éviter d’ouvrir les pages une par une, l’onglet « Prêts à signer » regroupe automatiquement toutes les journées terminées qui attendent votre signature.',
    bullets: [
      {
        dot: 'bg-[#0a5b9c]',
        text: 'Cochez les journées de votre choix (ou utilisez « Tout sélectionner »).',
      },
      {
        dot: 'bg-emerald-600',
        text: 'Cliquez sur « Signer la sélection (e-ID) » pour valider toute la série en une seule vérification.',
      },
      {
        dot: 'bg-slate-400',
        text: 'Une fois signée, la page est verrouillée contre toute modification ultérieure.',
      },
    ],
  },
  {
    icon: FileDown,
    badge: 'Étape 4 sur 4',
    title: 'Télécharger les PDF hebdomadaires authentifiés',
    description:
      'Dans l’onglet « Semaines & PDF », dès que toutes les pages d’une semaine sont terminées et signées par les deux parties (fond vert intense), le PDF complet de la semaine est débloqué.',
    bullets: [
      {
        dot: 'bg-emerald-600',
        text: 'Vous pouvez rouvrir ce mode d’emploi à tout moment via le bouton « Tutoriel » en haut de l’application.',
      },
    ],
  },
];

export function ConsultationTutorialModal({
  open,
  onClose,
}: ConsultationTutorialModalProps) {
  const [stepIdx, setStepIdx] = useState(0);

  if (!open) return null;

  const step = STEPS[stepIdx] || STEPS[0];
  const Icon = step.icon;
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[92dvh] bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0a5b9c]/10 text-[#0a5b9c] flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#0a5b9c]">
                Guide de consultation · {step.badge}
              </div>
              <h2
                id="tutorial-modal-title"
                className="text-base font-extrabold text-slate-900 truncate"
              >
                Bienvenue sur Mes JDT
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Fermer le tutoriel"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#0a5b9c] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Icon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {step.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                {step.description}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-4 space-y-2.5">
            {step.bullets.map((b, i) => (
              <div key={i} className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed">
                {'dot' in b && b.dot ? (
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1 ${b.dot}`}
                  />
                ) : (
                  <span
                    className={`w-3.5 h-3.5 rounded border shrink-0 mt-0.5 ${'box' in b && b.box ? b.box : 'bg-white border-slate-300'}`}
                  />
                )}
                <span>{b.text}</span>
              </div>
            ))}
          </div>

          {/* Step Dots */}
          <div className="flex items-center justify-center gap-1.5 pt-1">
            {STEPS.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setStepIdx(idx)}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  idx === stepIdx
                    ? 'w-6 bg-[#0a5b9c]'
                    : 'w-2 bg-slate-300 hover:bg-slate-400'
                }`}
                aria-label={`Aller à l'étape ${idx + 1}`}
              />
            ))}
          </div>
        </div>

        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50/60 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isFirst}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-slate-700 flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
            Précédent
          </button>

          {!isLast ? (
            <button
              type="button"
              onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
              className="min-h-[42px] px-4 rounded-xl bg-[#0a5b9c] hover:bg-[#063f6e] text-white text-xs sm:text-sm font-semibold flex items-center gap-1 cursor-pointer"
            >
              Suivant
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setStepIdx(0);
                onClose();
              }}
              className="min-h-[42px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Compris, commencer
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
