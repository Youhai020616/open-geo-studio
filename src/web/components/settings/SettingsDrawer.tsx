import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  buildFreepostUrl,
  type LlmProviderId,
  type MaskedSecret,
  type SettingsUpdateInput,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { getProviderPreset, LLM_PROVIDER_PRESETS } from "../../lib/providers.js";

export interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
}

interface SecretFieldProps {
  id: string;
  label: string;
  secret?: MaskedSecret;
  value: string;
  markedClear: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  onToggleClear: () => void;
}

function SecretInputField({
  id,
  label,
  secret,
  value,
  markedClear,
  disabled,
  onChange,
  onToggleClear,
}: SecretFieldProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  const configured = secret?.configured ?? false;
  const hint = secret?.hint;
  const source = secret?.source;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-slate-700 dark:text-slate-200">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          {configured ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
              {t("settings.secretConfigured")}
              {hint ? ` · ${hint}` : ""}
              {source && source !== "none" ? ` (${source})` : ""}
            </span>
          ) : (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              {t("settings.secretNotConfigured")}
            </span>
          )}
        </div>
      </div>

      {markedClear ? (
        <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>{t("settings.markedForClear")}</span>
          <button
            type="button"
            disabled={disabled}
            onClick={onToggleClear}
            className="inline-flex items-center gap-1 font-semibold hover:underline"
          >
            <RotateCcw className="h-3 w-3" />
            {t("settings.undoClear")}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              id={id}
              type={visible ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={
                configured
                  ? t("settings.secretPlaceholderKeep")
                  : t("settings.secretPlaceholderNew")
              }
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-9 pl-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-primary-500 focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-800/60"
            />
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setVisible((prev) => !prev)}
              className="absolute inset-y-0 right-2 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label={visible ? "Hide key" : "Show key"}
            >
              {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>

          {configured && !disabled && (
            <button
              type="button"
              onClick={onToggleClear}
              title={t("settings.clearSecretBtn")}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("common.clear")}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function SettingsDrawer({ open, onClose }: SettingsDrawerProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: api.getSettings,
    enabled: open,
  });

  const [provider, setProvider] = useState<LlmProviderId>("openai");
  const [model, setModel] = useState("gpt-4.1-mini");
  const [baseURL, setBaseURL] = useState("");
  const [temperature, setTemperature] = useState("0.4");

  // Secret inputs ALWAYS start empty. Empty = undefined (preserve); explicit flag = null (clear).
  const [llmApiKey, setLlmApiKey] = useState("");
  const [clearLlmKey, setClearLlmKey] = useState(false);

  const [freepostApiKey, setFreepostApiKey] = useState("");
  const [clearFreepostKey, setClearFreepostKey] = useState(false);
  const [freepostBaseUrl, setFreepostBaseUrl] = useState("https://freepost.io");

  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [clearWebhookSecret, setClearWebhookSecret] = useState(false);

  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!open || !settingsQuery.data) {
      return;
    }
    const data = settingsQuery.data;
    setProvider(data.llm.provider);
    setModel(data.llm.model);
    setBaseURL(data.llm.baseURL ?? "");
    setTemperature(data.llm.temperature !== null ? String(data.llm.temperature) : "0.4");
    setFreepostBaseUrl(data.publishers.freepost.baseUrl || "https://freepost.io");
    setWebhookUrl(data.publishers.webhook.url ?? "");

    // Reset transient secret inputs every time settings refresh
    setLlmApiKey("");
    setClearLlmKey(false);
    setFreepostApiKey("");
    setClearFreepostKey(false);
    setWebhookSecret("");
    setClearWebhookSecret(false);
  }, [open, settingsQuery.data]);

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

  const saveMutation = useMutation({
    mutationFn: (payload: SettingsUpdateInput) => api.updateSettings(payload),
    onSuccess: () => {
      setSavedNotice(true);
      setLlmApiKey("");
      setClearLlmKey(false);
      setFreepostApiKey("");
      setClearFreepostKey(false);
      setWebhookSecret("");
      setClearWebhookSecret(false);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      void queryClient.invalidateQueries({ queryKey: ["publishers"] });
      window.setTimeout(() => setSavedNotice(false), 3000);
    },
  });

  if (!open) {
    return null;
  }

  const settings = settingsQuery.data;
  const readOnly = settings ? !settings.writable || settings.mode === "hosted" : false;
  const currentPreset = getProviderPreset(provider);

  const handleSelectProvider = (nextId: LlmProviderId) => {
    setProvider(nextId);
    const preset = getProviderPreset(nextId);
    setModel(preset.defaultModel);
    setBaseURL(preset.defaultBaseUrl ?? "");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      return;
    }

    const parsedTemp = Number.parseFloat(temperature);
    const payload: SettingsUpdateInput = {
      llm: {
        provider,
        model: model.trim() || currentPreset.defaultModel,
        baseURL: baseURL.trim().length > 0 ? baseURL.trim() : null,
        temperature:
          !Number.isNaN(parsedTemp) && parsedTemp >= 0 && parsedTemp <= 2 ? parsedTemp : null,
        ...(clearLlmKey
          ? { apiKey: null }
          : llmApiKey.trim().length > 0
            ? { apiKey: llmApiKey.trim() }
            : {}),
      },
      publishers: {
        freepost: {
          baseUrl: freepostBaseUrl.trim().length > 0 ? freepostBaseUrl.trim() : null,
          ...(clearFreepostKey
            ? { apiKey: null }
            : freepostApiKey.trim().length > 0
              ? { apiKey: freepostApiKey.trim() }
              : {}),
        },
        webhook: {
          url: webhookUrl.trim().length > 0 ? webhookUrl.trim() : null,
          ...(clearWebhookSecret
            ? { secret: null }
            : webhookSecret.trim().length > 0
              ? { secret: webhookSecret.trim() }
              : {}),
        },
      },
    };

    saveMutation.mutate(payload);
  };

  const freepostSignupUrl = buildFreepostUrl("/sign-up", {
    source: "open_geo_studio_app",
    medium: "settings_drawer",
    content: "settings_signup",
    locale,
  });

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
        aria-labelledby="settings-drawer-title"
        className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="settings-drawer-title"
              className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-white"
            >
              <KeyRound className="h-4 w-4 text-primary-600 dark:text-primary-400" />
              {t("settings.title")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t("settings.subtitle")}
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

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {settingsQuery.isLoading && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("common.loading")}
              </div>
            )}

            {settingsQuery.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {settingsQuery.error instanceof ApiError
                    ? settingsQuery.error.message
                    : "Failed to load settings."}
                </span>
              </div>
            )}

            {readOnly && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t("settings.hostedReadOnly")}</span>
              </div>
            )}

            {/* Section 1: LLM Provider */}
            <section className="space-y-4">
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                {t("settings.llmSection")}
              </h3>

              <div className="grid grid-cols-2 gap-2">
                {LLM_PROVIDER_PRESETS.map((preset) => {
                  const selected = preset.id === provider;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={readOnly}
                      onClick={() => handleSelectProvider(preset.id)}
                      className={cn(
                        "rounded-xl border px-3 py-2 text-left transition-all",
                        selected
                          ? "border-primary-500 bg-primary-50/70 text-primary-900 dark:border-primary-400 dark:bg-primary-500/15 dark:text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:border-slate-700",
                      )}
                    >
                      <div className="text-xs font-semibold">
                        {locale === "zh" ? preset.labelZh : preset.labelEn}
                      </div>
                      <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {preset.defaultModel}
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                {locale === "zh" ? currentPreset.descriptionZh : currentPreset.descriptionEn}
              </p>

              {currentPreset.quickEndpoints && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t("settings.quickPresetLabel")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {currentPreset.quickEndpoints.map((ep) => (
                      <button
                        key={ep.label}
                        type="button"
                        disabled={readOnly}
                        onClick={() => {
                          setBaseURL(ep.baseURL);
                          setModel(ep.model);
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-primary-400 hover:text-primary-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-primary-500"
                      >
                        {ep.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="settings-llm-model"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("settings.modelLabel")}
                  </label>
                  <input
                    id="settings-llm-model"
                    type="text"
                    disabled={readOnly}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={t("settings.modelPlaceholder")}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-llm-temp"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("settings.temperatureLabel")}
                  </label>
                  <input
                    id="settings-llm-temp"
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    disabled={readOnly}
                    value={temperature}
                    onChange={(e) => setTemperature(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="settings-llm-baseurl"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("settings.baseUrlLabel")}
                </label>
                <input
                  id="settings-llm-baseurl"
                  type="url"
                  disabled={readOnly}
                  value={baseURL}
                  onChange={(e) => setBaseURL(e.target.value)}
                  placeholder={t("settings.baseUrlPlaceholder")}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:font-sans focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {currentPreset.requiresKey ? (
                <SecretInputField
                  id="settings-llm-apikey"
                  label={t("settings.llmApiKeyLabel")}
                  secret={settings?.llm.apiKey}
                  value={llmApiKey}
                  markedClear={clearLlmKey}
                  disabled={readOnly}
                  onChange={setLlmApiKey}
                  onToggleClear={() => setClearLlmKey((prev) => !prev)}
                />
              ) : (
                <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
                  {t("settings.ollamaNoKeyHint")}
                </p>
              )}
            </section>

            {/* Section 2: Freepost */}
            <section className="space-y-3 border-t border-slate-200 pt-5 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                  {t("settings.freepostSection")}
                </h3>
                <a
                  href={freepostSignupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:underline dark:text-primary-400"
                >
                  {t("freepost.getFreeKeyBtn")}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("settings.freepostDesc")}
              </p>

              <SecretInputField
                id="settings-freepost-apikey"
                label={t("settings.freepostApiKeyLabel")}
                secret={settings?.publishers.freepost.apiKey}
                value={freepostApiKey}
                markedClear={clearFreepostKey}
                disabled={readOnly}
                onChange={setFreepostApiKey}
                onToggleClear={() => setClearFreepostKey((prev) => !prev)}
              />

              <div>
                <label
                  htmlFor="settings-freepost-baseurl"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("settings.freepostBaseUrlLabel")}
                </label>
                <input
                  id="settings-freepost-baseurl"
                  type="url"
                  disabled={readOnly}
                  value={freepostBaseUrl}
                  onChange={(e) => setFreepostBaseUrl(e.target.value)}
                  placeholder="https://freepost.io"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </section>

            {/* Section 3: Generic Webhook */}
            <section className="space-y-3 border-t border-slate-200 pt-5 dark:border-slate-800">
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                {t("settings.webhookSection")}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("settings.webhookDesc")}
              </p>

              <div>
                <label
                  htmlFor="settings-webhook-url"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("settings.webhookUrlLabel")}
                </label>
                <input
                  id="settings-webhook-url"
                  type="url"
                  disabled={readOnly}
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.yourdomain.com/opengeo"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <SecretInputField
                id="settings-webhook-secret"
                label={t("settings.webhookSecretLabel")}
                secret={settings?.publishers.webhook.secret}
                value={webhookSecret}
                markedClear={clearWebhookSecret}
                disabled={readOnly}
                onChange={setWebhookSecret}
                onToggleClear={() => setClearWebhookSecret((prev) => !prev)}
              />
            </section>

            {settings && (
              <div className="space-y-1 rounded-xl bg-slate-50 p-3 font-mono text-[11px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                {settings.configPath && (
                  <div className="truncate">
                    {t("settings.configPathLabel")}: {settings.configPath}
                  </div>
                )}
                <div className="truncate">
                  {t("settings.dataDirLabel")}: {settings.dataDir}
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-slate-200 px-6 py-4 dark:border-slate-800">
            {saveMutation.isError && (
              <div className="mb-3 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {saveMutation.error instanceof ApiError
                    ? saveMutation.error.message
                    : "Failed to save settings."}
                </span>
              </div>
            )}

            {savedNotice && (
              <div className="mb-3 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t("settings.saveSuccess")}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {t("common.close")}
              </button>
              <button
                type="submit"
                id="save-settings-btn"
                disabled={readOnly || saveMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
              >
                {saveMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {saveMutation.isPending ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
