import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  KeyRound,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildFreepostUrl,
  type FreepostAccount,
  type FreepostCredentialCheck,
  getPlatformFreeToolLink,
  type PlatformId,
  type PublishDraft,
  type PublishResult,
  type ValidationProblem,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";

export interface FreepostDrawerProps {
  open: boolean;
  onClose: () => void;
  draft: PublishDraft | null;
  sourceContext: "article_signup" | "card_signup";
}

type DrawerPhase = "not_configured" | "auth_error" | "ready" | "saved";

export function FreepostDrawer({ open, onClose, draft, sourceContext }: FreepostDrawerProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const publishersQuery = useQuery({
    queryKey: ["publishers"],
    queryFn: api.listPublishers,
    enabled: open,
  });

  const freepostStatus = useMemo(
    () => publishersQuery.data?.publishers.find((p) => p.id === "freepost"),
    [publishersQuery.data],
  );

  const [phase, setPhase] = useState<DrawerPhase>("not_configured");
  const [candidateKey, setCandidateKey] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);

  const [credCheck, setCredCheck] = useState<FreepostCredentialCheck | null>(null);
  const [dismissOverprivileged, setDismissOverprivileged] = useState(false);
  const [accounts, setAccounts] = useState<FreepostAccount[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [redditCommunity, setRedditCommunity] = useState("");

  const [validationState, setValidationState] = useState<{
    checked: boolean;
    valid: boolean;
    problems: ValidationProblem[];
  } | null>(null);

  const [publishResult, setPublishResult] = useState<PublishResult | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [retryCountdown, setRetryCountdown] = useState(0);

  const resolvedBaseUrl = (
    customBaseUrl.trim() ||
    freepostStatus?.baseUrl ||
    "https://freepost.io"
  ).replace(/\/+$/, "");

  const requireMediaScope = (draft?.assets.length ?? 0) > 0;

  // Countdown timer for HTTP 429 rate-limit feedback
  useEffect(() => {
    if (retryCountdown <= 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setRetryCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [retryCountdown]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const loadAccountsMutation = useMutation({
    mutationFn: () => api.getPublisherAccounts("freepost"),
    onSuccess: (res) => {
      const sorted = [...res.accounts].sort((a, b) => {
        const aMatch = draft?.platform && a.platform === draft.platform ? 0 : 1;
        const bMatch = draft?.platform && b.platform === draft.platform ? 0 : 1;
        return aMatch - bMatch;
      });
      setAccounts(sorted);
      setSelectedAccountIds((prev) => {
        const validPrev = prev.filter((id) => sorted.some((a) => a.id === id));
        if (validPrev.length > 0) {
          return validPrev;
        }
        const matched = draft?.platform
          ? sorted.find((a) => a.platform === draft.platform)
          : undefined;
        return matched ? [matched.id] : sorted[0] ? [sorted[0].id] : [];
      });
    },
    onError: (err) => {
      setErrorBanner(err instanceof ApiError ? err.message : "Failed to load accounts.");
    },
  });

  const testMutation = useMutation({
    mutationFn: async (opts: { apiKey?: string; baseUrl?: string; persistIfValid: boolean }) => {
      const { check } = await api.testPublisher("freepost", {
        apiKey: opts.apiKey,
        baseUrl: opts.baseUrl,
        requireMediaScope,
      });

      if (
        opts.persistIfValid &&
        check.connected &&
        check.missingScopes.length === 0 &&
        (opts.apiKey || opts.baseUrl)
      ) {
        try {
          await api.updateSettings({
            publishers: {
              freepost: {
                ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
                ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
              },
            },
          });
          void queryClient.invalidateQueries({ queryKey: ["publishers"] });
          void queryClient.invalidateQueries({ queryKey: ["settings"] });
          void queryClient.invalidateQueries({ queryKey: ["health"] });
        } catch {
          // Hosted mode may be read-only; keep working if test succeeded.
        }
      }

      return check;
    },
    onSuccess: (check) => {
      setCredCheck(check);
      setErrorBanner(null);
      setDismissOverprivileged(false);
      if (!check.connected || check.missingScopes.length > 0) {
        setPhase("auth_error");
        return;
      }
      setCandidateKey("");
      setPhase("ready");
      loadAccountsMutation.mutate();
    },
    onError: (err) => {
      const message = err instanceof ApiError ? err.message : "Credential verification failed.";
      setErrorBanner(message);
      setPhase("auth_error");
    },
  });

  // Reset transient state when drawer opens with a draft
  const activeDraftId = draft?.draftId;
  const initialCommunity = draft?.metadata?.targetSettings?.community;
  useEffect(() => {
    if (!open || !activeDraftId) {
      return;
    }
    setValidationState(null);
    setPublishResult(null);
    setErrorBanner(null);
    setRedditCommunity(initialCommunity ? String(initialCommunity) : "");
  }, [open, activeDraftId, initialCommunity]);

  // Trigger initial credential check once per open session when publisher config loads
  const mutateTest = testMutation.mutate;
  const isFreepostConfigured = freepostStatus?.configured ?? false;
  const hasPublishersData = Boolean(publishersQuery.data);
  const lastCheckKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      lastCheckKeyRef.current = null;
      return;
    }
    if (publishersQuery.isLoading || !hasPublishersData) {
      return;
    }
    const sessionKey = `${activeDraftId ?? "none"}:${String(isFreepostConfigured)}`;
    if (lastCheckKeyRef.current === sessionKey) {
      return;
    }
    lastCheckKeyRef.current = sessionKey;

    if (isFreepostConfigured) {
      mutateTest({ persistIfValid: false });
    } else {
      setPhase("not_configured");
      setCredCheck(null);
      setAccounts([]);
    }
  }, [
    open,
    activeDraftId,
    isFreepostConfigured,
    hasPublishersData,
    publishersQuery.isLoading,
    mutateTest,
  ]);

  const selectedAccounts = useMemo(
    () => accounts.filter((acc) => selectedAccountIds.includes(acc.id)),
    [accounts, selectedAccountIds],
  );

  const hasRedditSelected = selectedAccounts.some((acc) => acc.platform === "reddit");
  const hasLinkedinSelected = selectedAccounts.some((acc) => acc.platform === "linkedin");

  const hasSamePlatformMatrix = useMemo(() => {
    const counts = new Map<string, number>();
    for (const acc of selectedAccounts) {
      counts.set(acc.platform, (counts.get(acc.platform) ?? 0) + 1);
    }
    for (const c of counts.values()) {
      if (c >= 2) {
        return true;
      }
    }
    return false;
  }, [selectedAccounts]);

  const buildPayloadDraft = (): PublishDraft | null => {
    if (!draft) {
      return null;
    }
    const existingSettings = draft.metadata?.targetSettings ?? {};
    const targetSettings =
      hasRedditSelected && redditCommunity.trim().length > 0
        ? { ...existingSettings, community: redditCommunity.trim().replace(/^r\//i, "") }
        : existingSettings;

    return {
      ...draft,
      targetAccountIds: selectedAccountIds,
      metadata: {
        ...draft.metadata,
        targetSettings: Object.keys(targetSettings).length > 0 ? targetSettings : undefined,
      },
    };
  };

  const validateMutation = useMutation({
    mutationFn: async () => {
      const payloadDraft = buildPayloadDraft();
      if (!payloadDraft || selectedAccountIds.length === 0) {
        throw new ApiError(400, "NO_ACCOUNT", t("freepost.noAccountSelected"));
      }
      return api.validatePublisher("freepost", {
        draft: payloadDraft,
        accountIds: selectedAccountIds,
      });
    },
    onSuccess: (res) => {
      setErrorBanner(null);
      setValidationState({
        checked: true,
        valid: res.valid,
        problems: res.problems,
      });
    },
    onError: (err) => {
      setErrorBanner(err instanceof ApiError ? err.message : "Validation failed.");
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      const payloadDraft = buildPayloadDraft();
      if (!payloadDraft || selectedAccountIds.length === 0) {
        throw new ApiError(400, "NO_ACCOUNT", t("freepost.noAccountSelected"));
      }
      return api.publishDraft("freepost", {
        draft: payloadDraft,
        accountIds: selectedAccountIds,
        dryRun: false,
      });
    },
    onSuccess: (result) => {
      setErrorBanner(null);

      if (result.errorCode === "RATE_LIMITED" && result.retryAfterSeconds) {
        setRetryCountdown(result.retryAfterSeconds);
        setErrorBanner(
          result.errorMessage ?? t("freepost.rateLimitWait", { seconds: result.retryAfterSeconds }),
        );
        return;
      }

      if (result.errorCode === "UNAUTHORIZED" || result.errorCode === "FORBIDDEN_SCOPE") {
        setCredCheck({
          connected: false,
          plan: null,
          scopes: null,
          missingScopes: result.missingScopes ?? [],
          overprivilegedScopes: [],
          postsLeftToday: null,
          accountsCount: 0,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
        });
        setPhase("auth_error");
        return;
      }

      if (!result.ok && result.problems && result.problems.length > 0) {
        setValidationState({
          checked: true,
          valid: false,
          problems: result.problems,
        });
        setErrorBanner(result.errorMessage ?? "Validation failed.");
        return;
      }

      if (!result.ok && (!result.accountResults || result.accountResults.length === 0)) {
        setErrorBanner(result.errorMessage ?? "Failed to save draft to Freepost.");
        return;
      }

      setPublishResult(result);
      setPhase("saved");
    },
    onError: (err) => {
      setErrorBanner(err instanceof ApiError ? err.message : "Failed to save drafts.");
    },
  });

  if (!open || !draft) {
    return null;
  }

  const signupUrl = buildFreepostUrl("/sign-up", {
    source: "open_geo_studio_app",
    medium: "export_drawer",
    content: sourceContext,
    locale,
    baseUrl: resolvedBaseUrl,
  });

  const apiKeysUrl = buildFreepostUrl("/settings/api-keys", {
    source: "open_geo_studio_app",
    medium: "export_drawer",
    content: "reconnect_api_key",
    locale,
    baseUrl: resolvedBaseUrl,
  });

  const similarityTool = getPlatformFreeToolLink(
    (draft.platform as PlatformId | undefined) ?? "xiaohongshu",
    {
      locale,
      context: "similarity",
      baseUrl: resolvedBaseUrl,
    },
  );

  const toggleAccount = (accountId: string) => {
    setValidationState(null);
    setSelectedAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId],
    );
  };

  const handleTestSubmittedKey = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = candidateKey.trim();
    const trimmedUrl = customBaseUrl.trim();
    testMutation.mutate({
      apiKey: trimmedKey.length > 0 ? trimmedKey : undefined,
      baseUrl: trimmedUrl.length > 0 ? trimmedUrl : undefined,
      persistIfValid: true,
    });
  };

  const reviewPostsUrl = `${resolvedBaseUrl}/posts`;

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label={t("common.close")}
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-[1px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="freepost-drawer-title"
        className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="freepost-drawer-title"
              className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-white"
            >
              <Send className="h-4 w-4 text-primary-600 dark:text-primary-400" />
              {t("freepost.drawerTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t("freepost.drawerSubtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Compact Draft Summary */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/75 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>{t("freepost.draftPreviewLabel")}</span>
              <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                {draft.contentFormat}
              </span>
            </div>
            {draft.title && (
              <div className="mt-1 truncate text-sm font-semibold text-slate-900 dark:text-white">
                {draft.title}
              </div>
            )}
            <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
              {draft.content}
            </p>
            {draft.assets.length > 0 && (
              <div className="mt-2 inline-flex items-center rounded-md bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                {t("freepost.draftHasAssets", { count: draft.assets.length })}
              </div>
            )}
          </div>

          {errorBanner && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorBanner}</span>
            </div>
          )}

          {/* Loading initial status */}
          {(publishersQuery.isLoading ||
            (testMutation.isPending && phase !== "not_configured" && phase !== "auth_error")) && (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-primary-600" />
              {t("freepost.testing")}
            </div>
          )}

          {/* STATE 1: Not Configured */}
          {!publishersQuery.isLoading && phase === "not_configured" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t("freepost.notConfiguredTitle")}
                </h3>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {t("freepost.notConfiguredDesc")}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  {t("freepost.recommendedScopesLabel")}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
                  <span className="rounded-md bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                    accounts:read
                  </span>
                  <span className="rounded-md bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                    media:write
                  </span>
                  <span className="rounded-md bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                    posts:write
                  </span>
                </div>
              </div>

              <a
                href={signupUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50/70 px-4 py-2.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100/80 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300 dark:hover:bg-primary-500/25"
              >
                {t("freepost.getFreeKeyBtn")}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>

              <form onSubmit={handleTestSubmittedKey} className="space-y-3">
                <div>
                  <label
                    htmlFor="freepost-drawer-key"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("freepost.apiKeyLabel")}
                  </label>
                  <input
                    id="freepost-drawer-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    value={candidateKey}
                    onChange={(e) => setCandidateKey(e.target.value)}
                    placeholder={t("freepost.apiKeyPlaceholder")}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:font-sans focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedUrl((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    {showAdvancedUrl ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    {t("freepost.advancedBaseUrl")}
                  </button>
                  {showAdvancedUrl && (
                    <input
                      type="url"
                      value={customBaseUrl}
                      onChange={(e) => setCustomBaseUrl(e.target.value)}
                      placeholder="https://freepost.io"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={testMutation.isPending || candidateKey.trim().length === 0}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
                >
                  {testMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  {testMutation.isPending ? t("freepost.testing") : t("freepost.testAndLoadBtn")}
                </button>
              </form>
            </div>
          )}

          {/* STATE 2: Auth / Scope Error */}
          {phase === "auth_error" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-4 dark:border-rose-500/30 dark:bg-rose-500/10">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div className="space-y-2 text-xs text-rose-900 dark:text-rose-200">
                    <div className="font-semibold">{t("freepost.authErrorTitle")}</div>
                    {credCheck && credCheck.missingScopes.length > 0 ? (
                      <div>
                        <p>{t("freepost.authErrorMissingScopes")}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono">
                          {credCheck.missingScopes.map((scope) => (
                            <span
                              key={scope}
                              className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200"
                            >
                              {scope}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p>{credCheck?.errorMessage || t("freepost.authErrorInvalidKey")}</p>
                    )}

                    <a
                      href={apiKeysUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-rose-700 underline underline-offset-2 hover:text-rose-800 dark:text-rose-300"
                    >
                      {t("freepost.openApiKeysBtn")}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

              <form onSubmit={handleTestSubmittedKey} className="space-y-3">
                <div>
                  <label
                    htmlFor="freepost-drawer-rekey"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("freepost.apiKeyLabel")}
                  </label>
                  <input
                    id="freepost-drawer-rekey"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={candidateKey}
                    onChange={(e) => setCandidateKey(e.target.value)}
                    placeholder={t("freepost.apiKeyPlaceholder")}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:font-sans focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={testMutation.isPending}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
                >
                  {testMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {t("freepost.testAndLoadBtn")}
                </button>
              </form>
            </div>
          )}

          {/* STATE 3 (banner) + STATE 4: Ready */}
          {phase === "ready" && (
            <div className="space-y-4">
              {/* STATE 3: Calm Dismissible Overprivileged Scope Notice */}
              {credCheck && credCheck.overprivilegedScopes.length > 0 && !dismissOverprivileged && (
                <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                  <div className="flex-1 space-y-1">
                    <div className="font-semibold">{t("freepost.overprivilegedTitle")}</div>
                    <p className="leading-relaxed">
                      {t("freepost.overprivilegedDesc", {
                        scopes: credCheck.overprivilegedScopes.join(", "),
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDismissOverprivileged(true)}
                    aria-label={t("common.close")}
                    className="rounded p-0.5 text-sky-600 hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-500/20"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Connection status header */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-2.5 text-xs dark:border-emerald-500/25 dark:bg-emerald-500/10">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t("freepost.connectedBadge")}
                  </span>
                  {credCheck?.plan && (
                    <span className="rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {t("freepost.planLabel")}: {credCheck.plan}
                    </span>
                  )}
                  {credCheck?.postsLeftToday !== null &&
                    credCheck?.postsLeftToday !== undefined && (
                      <span className="text-[11px] text-emerald-800 dark:text-emerald-300">
                        {t("freepost.postsLeftLabel")}: {credCheck.postsLeftToday}
                      </span>
                    )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => loadAccountsMutation.mutate()}
                    disabled={loadAccountsMutation.isPending}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    <RefreshCw
                      className={cn("h-3 w-3", loadAccountsMutation.isPending && "animate-spin")}
                    />
                    {t("common.refresh")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhase("not_configured")}
                    className="text-[11px] font-medium text-primary-600 hover:underline dark:text-primary-400"
                  >
                    {t("freepost.switchKeyBtn")}
                  </button>
                </div>
              </div>

              {/* Accounts checklist */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {t("freepost.selectAccountsTitle")}
                  </h3>
                  {hasSamePlatformMatrix && (
                    <a
                      href={similarityTool.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary-600 hover:underline dark:text-primary-400"
                    >
                      {locale === "zh" ? similarityTool.labelZh : similarityTool.labelEn}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {loadAccountsMutation.isPending ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t("common.loading")}
                  </div>
                ) : accounts.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    {t("freepost.noAccountsFound")}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {accounts.map((acc) => {
                      const checked = selectedAccountIds.includes(acc.id);
                      const isMatch = draft.platform && acc.platform === draft.platform;
                      return (
                        <label
                          key={acc.id}
                          className={cn(
                            "flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition-colors",
                            checked
                              ? "border-primary-500 bg-primary-50/50 dark:border-primary-500/70 dark:bg-primary-500/10"
                              : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700",
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAccount(acc.id)}
                              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                  {acc.platform}
                                </span>
                                <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                  {acc.name || acc.handle || acc.id}
                                </span>
                                {isMatch && (
                                  <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                    {t("freepost.matchingPlatformHint")}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span>{acc.status}</span>
                                {acc.postsLeftToday !== null &&
                                  acc.postsLeftToday !== undefined && (
                                    <span>
                                      ·{" "}
                                      {t("freepost.postsLeftShort", { count: acc.postsLeftToday })}
                                    </span>
                                  )}
                              </div>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Reddit subreddit input when Reddit is checked */}
              {hasRedditSelected && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="freepost-reddit-community"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("freepost.redditSubredditLabel")}
                  </label>
                  <input
                    id="freepost-reddit-community"
                    type="text"
                    value={redditCommunity}
                    onChange={(e) => setRedditCommunity(e.target.value)}
                    placeholder={t("freepost.redditSubredditPlaceholder")}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

              {/* LinkedIn text-only notice */}
              {hasLinkedinSelected && draft.assets.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t("freepost.linkedinTextOnlyNotice")}</span>
                </div>
              )}

              {/* Validation result panel */}
              {validationState?.checked && (
                <div
                  className={cn(
                    "rounded-xl border p-3.5 text-xs",
                    validationState.valid
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                      : "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200",
                  )}
                >
                  {validationState.valid ? (
                    <div className="flex items-center gap-2 font-medium">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      {t("freepost.validatePassed")}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="font-semibold">{t("freepost.validateIssuesTitle")}</div>
                      <ul className="space-y-1">
                        {validationState.problems.map((p) => (
                          <li
                            key={`${p.code}:${p.field}:${p.message}`}
                            className="flex items-start gap-1.5"
                          >
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-rose-700 dark:bg-rose-500/20 dark:text-rose-200">
                              {p.field}
                            </span>
                            <span>{p.message}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* STATE 5: Saved */}
          {phase === "saved" && publishResult && (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                      {t("freepost.savedTitle")}
                    </h3>
                    <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
                      {t("freepost.savedSubtitle")}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {publishResult.accountResults && publishResult.accountResults.length > 0 ? (
                  publishResult.accountResults.map((res) => (
                    <div
                      key={res.accountId}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {res.ok ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                          ) : (
                            <AlertCircle className="h-4 w-4 text-rose-500" />
                          )}
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {res.platform ?? res.accountId}
                          </span>
                          {res.replayed && (
                            <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                              {t("freepost.replayedBadge")}
                            </span>
                          )}
                        </div>
                        {res.externalId && (
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {t("freepost.draftIdLabel")}: {res.externalId}
                          </span>
                        )}
                      </div>
                      {res.errorMessage && (
                        <p className="mt-1.5 text-rose-600 dark:text-rose-400">
                          {res.errorMessage}
                        </p>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {t("freepost.draftIdLabel")}: {publishResult.externalId ?? "saved"}
                      </span>
                      {publishResult.replayed && (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                          {t("freepost.replayedBadge")}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <a
                href={publishResult.externalUrl || reviewPostsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700"
              >
                {t("freepost.reviewInFreepostBtn")}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>

              <button
                type="button"
                onClick={() => setPhase("ready")}
                className="w-full rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {t("freepost.pushAnotherBtn")}
              </button>
            </div>
          )}
        </div>

        {/* Footer actions for Ready State */}
        {phase === "ready" && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
            <button
              type="button"
              disabled={selectedAccountIds.length === 0 || validateMutation.isPending}
              onClick={() => validateMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {validateMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {validateMutation.isPending ? t("freepost.validating") : t("freepost.validateBtn")}
            </button>

            <button
              type="button"
              disabled={
                selectedAccountIds.length === 0 || publishMutation.isPending || retryCountdown > 0
              }
              onClick={() => publishMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
            >
              {publishMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {retryCountdown > 0
                ? t("freepost.rateLimitWait", { seconds: retryCountdown })
                : publishMutation.isPending
                  ? t("freepost.savingDrafts")
                  : t("freepost.saveDraftsBtn", { count: selectedAccountIds.length })}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
