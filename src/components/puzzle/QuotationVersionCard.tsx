import { QuotationBasis } from "@/components/case/QuotationBasis";
import { CaseSourceChangesNotice } from '@/components/case/CaseSourceChangesNotice';
import { readableReservations } from "@/lib/reservationPresentation";
/**
 * Phase 12 + Lot 3A: QuotationVersionCard
 * Displays existing quotation versions with selection, PDF export,
 * and commercial qualification badge (firm / provisional / partial).
 * 
 * CTO Rules:
 * - Read-only display of quotation_versions
 * - Human selects active version via explicit action
 * - PDF export writes to quotation_documents with traceability
 * - PATCH BONUS: Sélection atomique via RPC select_quotation_version
 * 
 * Lot 3A: Badge qualification + fallback historique
 * - Si snapshot.meta.quoteQualification existe → source de vérité
 * - Sinon fallback via raw_lines[].source.type === "TO_CONFIRM"
 */

import { useEffect, useRef, useState } from 'react';
import { SourceText } from '@/components/SourceText';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Check, FileDown, Loader2, Clock, FileText, AlertTriangle, ShieldCheck, ShieldAlert } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { QuotationVersion } from '@/hooks/usePricingResultData';
import { withCustomsEstimateQualification } from '../../../supabase/functions/_shared/customs-basis';

// ── Qualification types & helpers ────────────────────────────────────────────

interface QuoteQualification {
  level: "firm" | "provisional" | "partial";
  reasons: Array<{ code: string; message: string; field?: string }>;
  firmTotalPolicy: "all_included" | "excludes_reserved_items";
}

const REASON_LABELS: Record<string, string> = {
  MISSING_CARGO_VALUE: "Valeur marchandise en attente",
  MISSING_HS_CODE: "Code HS à confirmer",
  PAD_CATEGORY_UNRESOLVED: "Catégorie PAD à confirmer",
  PARTNER_COST_PENDING: "Coût partenaire en attente",
  RATE_PENDING_CONFIRMATION: "Certains tarifs restent à confirmer",
};

const RATE_PENDING_REASON = {
  code: "RATE_PENDING_CONFIRMATION",
  message: "Certains tarifs restent à confirmer",
};

function hasToConfirmRawLines(snapshot: any): boolean {
  const rawLines = Array.isArray(snapshot?.raw_lines) ? snapshot.raw_lines : [];
  return rawLines.some((line: any) => {
    const src = line?.source;
    if (typeof src === "string") return src === "TO_CONFIRM";
    if (src && typeof src === "object") return src.type === "TO_CONFIRM";
    return false;
  });
}

function mergeReasonIfMissing(
  reasons: QuoteQualification["reasons"] | undefined,
  reason: QuoteQualification["reasons"][number],
): QuoteQualification["reasons"] {
  const list = Array.isArray(reasons) ? [...reasons] : [];
  if (list.some((r) => r?.code === reason.code)) return list;
  list.push(reason);
  return list;
}

/**
 * Resolve qualification from snapshot with historical fallback + Lot 3D-2 legacy guard.
 * Rule 1: use snapshot.meta.quoteQualification if present and valid.
 * Rule 1b (Lot 3D-2): if level === "firm" but raw_lines contains TO_CONFIRM → upgrade to provisional.
 *                     For partial/provisional, merge RATE_PENDING_CONFIRMATION if TO_CONFIRM present.
 * Rule 2: fallback — scan raw_lines for source.type === "TO_CONFIRM".
 */
function resolveQuoteQualification(snapshot: any): QuoteQualification {
  snapshot={...snapshot,meta:{...snapshot?.meta,quoteQualification:withCustomsEstimateQualification(snapshot?.meta?.quoteQualification,snapshot?.customs_basis)}};
  const meta = snapshot?.meta;
  const hasToConfirm = hasToConfirmRawLines(snapshot);

  if (
    meta?.quoteQualification &&
    typeof meta.quoteQualification.level === "string" &&
    ["firm", "provisional", "partial"].includes(meta.quoteQualification.level)
  ) {
    const incoming = meta.quoteQualification as QuoteQualification;

    // Lot 3D-2 garde : firm + TO_CONFIRM → upgrade provisional
    if (incoming.level === "firm" && hasToConfirm) {
      return {
        level: "provisional",
        reasons: mergeReasonIfMissing(incoming.reasons, RATE_PENDING_REASON),
        firmTotalPolicy: "excludes_reserved_items",
      };
    }

    if (incoming.level === "provisional") {
      return {
        level: "provisional",
        reasons: hasToConfirm
          ? mergeReasonIfMissing(incoming.reasons, RATE_PENDING_REASON)
          : (Array.isArray(incoming.reasons) ? incoming.reasons : []),
        firmTotalPolicy: hasToConfirm
          ? "excludes_reserved_items"
          : (incoming.firmTotalPolicy === "excludes_reserved_items"
              ? "excludes_reserved_items"
              : "all_included"),
      };
    }

    if (incoming.level === "partial") {
      return {
        level: "partial",
        reasons: hasToConfirm
          ? mergeReasonIfMissing(incoming.reasons, RATE_PENDING_REASON)
          : (Array.isArray(incoming.reasons) ? incoming.reasons : []),
        firmTotalPolicy: incoming.firmTotalPolicy === "excludes_reserved_items"
          ? "excludes_reserved_items"
          : "all_included",
      };
    }

    return incoming;
  }

  // Rule 2: meta absent/invalide → fallback raw_lines
  if (hasToConfirm) {
    return {
      level: "provisional",
      reasons: [RATE_PENDING_REASON],
      firmTotalPolicy: "excludes_reserved_items",
    };
  }

  return { level: "firm", reasons: [], firmTotalPolicy: "all_included" };
}

// ── Component ────────────────────────────────────────────────────────────────

interface QuotationVersionCardProps {
  caseId: string;
  isLocked?: boolean;
  refreshToken?: number;
  onReviewBasis?: () => void;
}

type VersionWithDocuments = QuotationVersion & {
  quotation_documents?: Array<{ id: string; document_type: string }>;
};

export function QuotationVersionCard(props: QuotationVersionCardProps) {
  // Isolate in-flight mutations and transient PDF state when changing dossiers.
  return <QuotationVersionCardInner key={props.caseId} {...props} />;
}

function QuotationVersionCardInner({ caseId, isLocked = false, refreshToken, onReviewBasis }: QuotationVersionCardProps) {
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [generatedPdfIds, setGeneratedPdfIds] = useState<Record<string, boolean>>({});
  const pdfBusy = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const queryClient = useQueryClient();
  // This card must observe errors from the very read it displays, not a separate
  // confirmation query. Keep the existing historical scenario exclusion unchanged.
  const { data: versions = [], isError: versionsError, refetch: refetchVersions } = useQuery({
    queryKey: ['quotation-versions', caseId, refreshToken],
    queryFn: async (): Promise<VersionWithDocuments[]> => {
      const { data, error } = await supabase.from('quotation_versions')
        .select('id, version_number, status, is_selected, snapshot, created_at, created_by, pricing_run_id, quotation_documents(id, document_type)')
        .eq('case_id', caseId).order('version_number', { ascending: false });
      if (error) throw error;
      return (data ?? []).filter((version) => {
        const snapshot = version.snapshot;
        if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return true;
        const meta = snapshot.meta;
        return !(meta && typeof meta === 'object' && !Array.isArray(meta) && meta.source_kind === 'scenario');
      });
    },
  });

  // Selection is a mutation (mutationKey scoped to caseId) so SendQuotationPanel
  // can observe the in-flight window via useIsMutating and stay in sync without a reload.
  const selectVersionMutation = useMutation({
    mutationKey: ['select-quotation-version', caseId],
    mutationFn: async (versionId: string) => {
      let rpcFailed = false;
      try {
        const { error } = await supabase.rpc('select_quotation_version', {
          p_version_id: versionId,
          p_case_id: caseId,
        });
        rpcFailed = !!error;
      } catch {
        rpcFailed = true;
      }

      // The RPC's error field alone doesn't prove nothing happened: a network
      // failure can surface after the write already committed server-side.
      // Always resync the real server-selected data before this mutation
      // settles — never assume the previous version is still selected just
      // because the RPC call itself errored.
      // Invalidate inactive queries too: a remounted panel must not reuse an old
      // selection. Settle every view before releasing the mutation's action lock.
      // A first load without cached data can otherwise finish with the old selection.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['send-quotation-data', caseId], exact: true }),
        queryClient.cancelQueries({ queryKey: ['cockpit-state', caseId], exact: true }),
      ]);
      const reads = await Promise.allSettled([
        queryClient.invalidateQueries(
          { queryKey: ['send-quotation-data', caseId], exact: true, refetchType:'all' },
          { throwOnError: true },
        ),
        queryClient.invalidateQueries(
          { queryKey: ['quotation-versions', caseId] },
          { throwOnError: true },
        ),
        queryClient.invalidateQueries(
          { queryKey: ['cockpit-state', caseId], exact: true, refetchType:'all' },
          { throwOnError: true },
        ),
      ]);
      if (reads.some((read) => read.status === 'rejected')) {
        throw new Error('REFRESH_FAILED');
      }
      if (rpcFailed) {
        throw new Error('RPC_ERROR_RESYNCED');
      }
    },
    onSuccess: () => {
      toast.success('Version sélectionnée');
    },
    onError: (err) => {
      console.error('Select version error:', err);
      const message = err instanceof Error ? err.message : undefined;
      if (message === 'REFRESH_FAILED') {
        toast.error('Erreur lors de la sélection', {
          description: 'La sélection a peut-être été enregistrée mais l\'actualisation a échoué. Réessayez.',
        });
      } else if (message === 'RPC_ERROR_RESYNCED') {
        toast.error('Erreur lors de la sélection', {
          description: 'La confirmation a échoué ; l\'affichage a été resynchronisé avec l\'état réel du serveur.',
        });
      } else {
        toast.error('Erreur lors de la sélection');
      }
    },
  });

  if (versionsError) return (
    <Card><CardContent className="pt-4 space-y-2">
      <p role="alert">Impossible d'actualiser les versions du devis.</p>
      <Button variant="outline" onClick={() => void refetchVersions()}>Réessayer les versions</Button>
    </CardContent></Card>
  );
  if (versions.length === 0) return null;

  const handleSelectVersion = (versionId: string) => {
    // Guard against concurrent selections (double-click, or clicking another version
    // while one is still in flight): only one selection may be in flight at a time.
    if (isLocked || queryClient.isMutating({ mutationKey: ['select-quotation-version', caseId], exact: true }) > 0) return;
    selectVersionMutation.mutate(versionId);
  };

  const handleExportPdf = async (version: QuotationVersion) => {
    if (pdfBusy.current) return;
    pdfBusy.current = true;
    setExportingId(version.id);
    try {
      const { data: response, error } = await supabase.functions.invoke('export-quotation-version-pdf', {
        body: { version_id: version.id }
      });
      if (error) throw error;
      if (!active.current) return;

      // Contrat runtime Phase 14-15 : { ok, data, correlation_id }
      // Compat ancien format : { success, url }
      const payload = response?.ok === true ? response.data : response;
      const url = payload?.url;

      if (url) {
        setGeneratedPdfIds(prev => ({ ...prev, [version.id]: true }));
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['send-quotation-data', caseId], exact: true }),
          queryClient.invalidateQueries({ queryKey: ['cockpit-state', caseId], exact: true }),
        ]);
        if (!active.current) return;
        toast.success(`PDF v${version.version_number} généré`, {
          description: 'Le PDF est disponible. Utilisez « Télécharger le PDF » pour l’enregistrer.',
        });
      } else {
        const message =
          response?.error?.message ||
          response?.error ||
          payload?.error?.message ||
          payload?.error ||
          'Échec de génération';
        throw new Error(typeof message === 'string' ? message : 'Échec de génération');
      }
    } catch (err) {
      if (!active.current) return;
      toast.error('Erreur génération PDF', {
        description: err instanceof Error ? err.message : 'Erreur inconnue',
      });
    } finally {
      pdfBusy.current = false;
      setExportingId(null);
    }
  };

  const handleDownloadPdf = async (version: QuotationVersion) => {
    if (pdfBusy.current) return;
    pdfBusy.current = true;
    setDownloadingId(version.id);
    try {
      const { data: response, error } = await supabase.functions.invoke('export-quotation-version-pdf', {
        body: { version_id: version.id, download_existing: true },
      });
      if (error) throw error;
      if (!active.current) return;
      const payload = response?.ok === true ? response.data : null;
      // Fail closed during a staggered deployment or malformed response.
      if (payload?.delivery !== 'attachment' || payload?.idempotent !== true || typeof payload?.url !== 'string') {
        throw new Error('PDF_DOWNLOAD_UNAVAILABLE');
      }
      const url = new URL(payload.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('PDF_DOWNLOAD_UNAVAILABLE');
      const link = document.createElement('a');
      link.href = url.href;
      link.download = `devis-v${version.version_number}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast.success(`Téléchargement du PDF v${version.version_number} demandé`);
    } catch {
      if (active.current) toast.error('Téléchargement indisponible', {
        description: 'Le PDF existant n’a pas pu être téléchargé. Réessayez après actualisation du dossier.',
      });
    } finally {
      pdfBusy.current = false;
      setDownloadingId(null);
    }
  };

  const formatAmount = (amount: number | null | undefined) => {
    if (amount === null || amount === undefined) return '—';
    return new Intl.NumberFormat('fr-FR').format(amount);
  };

  const getStatusBadge = (status: string, isSelected: boolean) => {
    if (isSelected) {
      return (
        <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300">
          <Check className="h-3 w-3 mr-1" />
          Sélectionnée
        </Badge>
      );
    }
    switch (status) {
      case 'draft':
        return <Badge variant="secondary">Brouillon</Badge>;
      case 'approved':
        return <Badge className="bg-blue-100 text-blue-700">Approuvée</Badge>;
      case 'superseded':
        return <Badge variant="outline" className="text-muted-foreground">Remplacée</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getQualificationBadge = (qualification: QuoteQualification) => {
    switch (qualification.level) {
      case 'firm':
        return (
          <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800">
            <ShieldCheck className="h-3 w-3 mr-1" />
            Ferme
          </Badge>
        );
      case 'provisional':
        return (
          <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800">
            <ShieldAlert className="h-3 w-3 mr-1" />
            Provisoire
          </Badge>
        );
      case 'partial':
        return (
          <Badge variant="outline" className="bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600">
            <AlertTriangle className="h-3 w-3 mr-1" />
            Partiel
          </Badge>
        );
    }
  };

  return (
    <Card className="border-slate-200 dark:border-slate-800">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-muted-foreground" />
          <CardTitle className="text-lg">Versions du devis</CardTitle>
        </div>
        <CardDescription>
          {versions.length} version{versions.length > 1 ? 's' : ''} créée{versions.length > 1 ? 's' : ''}
        </CardDescription>
      </CardHeader>

      <CardContent>
        <div>
          <div className="space-y-3">
            {versions.map((version, index) => {
              const snapshot = version.snapshot as { totals?: Record<string, unknown>; lines?: unknown[]; meta?: Record<string, unknown>; inputs?: unknown; lots?: unknown; operator_basis?: unknown } | null;
              const totalHt = snapshot?.totals?.total_ht == null ? NaN : Number(snapshot.totals.total_ht);
              const currency = String(snapshot?.totals?.currency || 'XOF');
              const linesCount = snapshot?.lines?.length || 0;
              const hasPdf = generatedPdfIds[version.id] || version.quotation_documents?.some(doc => doc.document_type === 'pdf');
              const qualification = resolveQuoteQualification(snapshot);
              const previousVersion = versions[index + 1];
              const previousSnapshot = previousVersion?.snapshot as { totals?: Record<string, unknown> } | null;
              const previousTotalValue = previousSnapshot?.totals?.total_payable
                ?? previousSnapshot?.totals?.total_ttc
                ?? previousSnapshot?.totals?.total_ht;
              const displayedTotalValue = snapshot?.totals?.total_payable ?? snapshot?.totals?.total_ttc ?? totalHt;
              const displayedTotal = Number(displayedTotalValue);
              const previousTotal = Number(previousTotalValue);
              const sameAsPrevious = previousVersion && Number.isFinite(displayedTotal) && displayedTotal === previousTotal;

              return (
                <div 
                  key={version.id}
                  className={`p-4 rounded-lg border transition-colors ${
                    version.is_selected 
                      ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-700 dark:bg-emerald-950/20' 
                      : 'border-border bg-muted/30 hover:bg-muted/50'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="font-semibold">Version v{version.version_number}</span>
                        {getStatusBadge(version.status, version.is_selected)}
                        {getQualificationBadge(qualification)}
                      </div>
                      
                      <div className="flex items-center gap-4 text-sm text-muted-foreground flex-wrap">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {format(new Date(version.created_at), "d MMM yyyy HH:mm", { locale: fr })}
                        </span>
                        <span>{linesCount} lignes</span>
                        {snapshot?.meta?.pricing_run_number !== undefined && snapshot?.meta?.pricing_run_number !== null && (
                          <Badge variant="outline" className="text-xs font-normal">
                             Source : calcul n° {String(snapshot.meta.pricing_run_number)}
                          </Badge>
                        )}
                      </div>

                      <QuotationBasis context={`Version v${version.version_number}${version.is_selected ? " sélectionnée" : ""}`} inputs={snapshot?.inputs} operatorBasis={snapshot?.operator_basis} lots={snapshot?.lots} onReview={onReviewBasis} collapsed={!version.is_selected} />
                      <CaseSourceChangesNotice caseId={caseId} runId={version.pricing_run_id} refreshToken={refreshToken} />
                      {Number.isFinite(displayedTotal) && (
                        <p className="mt-2 text-lg font-bold">
                          {formatAmount(displayedTotal)} {currency}
                        </p>
                      )}
                      {sameAsPrevious && <p className="text-xs text-muted-foreground">même montant que v{previousVersion.version_number}</p>}
                      {snapshot?.totals?.commercial_amounts === true && snapshot?.totals?.total_payable === null && <p className="mt-2 font-medium">Total à payer : à confirmer</p>}

                      {qualification.reasons.length > 0 && (() => {
                        const reasons = readableReservations(qualification.reasons.map(reason => REASON_LABELS[reason.code] || reason.message || reason.code));
                        return (
                          <details className="mt-2 text-xs">
                            <summary className="cursor-pointer text-amber-700 dark:text-amber-300">Voir les réserves ({reasons.length})</summary>
                            <ul className="mt-2 space-y-1 text-muted-foreground">
                              {reasons.map(reason => (
                                <li key={reason.key} className="ml-4 list-disc"><SourceText text={reason.text} className="text-xs" /></li>
                              ))}
                            </ul>
                          </details>
                        );
                      })()}
                    </div>

                    <div className="flex flex-col gap-2">
                      {!version.is_selected && version.status !== 'superseded' && !isLocked && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleSelectVersion(version.id)}
                          disabled={selectVersionMutation.isPending}
                          className="gap-1"
                        >
                          {selectVersionMutation.isPending && selectVersionMutation.variables === version.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Check className="h-3 w-3" />
                          )}
                          Sélectionner
                        </Button>
                      )}

                      {hasPdf ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDownloadPdf(version)}
                          disabled={!!exportingId || !!downloadingId}
                          aria-busy={downloadingId === version.id}
                          className="gap-1 text-emerald-600 border-emerald-300 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-700"
                        >
                          {downloadingId === version.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileDown className="h-3 w-3" />}
                          {downloadingId === version.id ? 'Téléchargement…' : 'Télécharger le PDF'}
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleExportPdf(version)}
                          disabled={!!exportingId || !!downloadingId}
                          className="gap-1"
                        >
                          {exportingId === version.id ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Export...
                            </>
                          ) : (
                            <>
                              <FileDown className="h-3 w-3" />
                              Générer le PDF
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
