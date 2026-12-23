import fs from "node:fs/promises";
import { createRequire } from "node:module";
import type { BrandDna } from "../../../shared/index.js";
import { VisualCardInputSchema } from "../../../shared/index.js";
import { BUNDLED_LATIN_FONT_FAMILY, CJK_FONT_FAMILY, hasCjk, loadFontsForText } from "./fonts.js";
import {
  type ImageProvider,
  type ImageRendererOptions,
  type ImageRenderResult,
  VISUAL_CARD_DIMENSIONS,
  type VisualCardInput,
  type VisualCardRatio,
} from "./interface.js";

interface SatoriVNode {
  type: string;
  props: Record<string, unknown>;
}

type SatoriChild = SatoriVNode | string | number | null | undefined | false;

function el(
  type: string,
  style: Record<string, string | number>,
  ...children: SatoriChild[]
): SatoriVNode {
  const flatChildren = children.filter(
    (child): child is SatoriVNode | string | number =>
      child !== null && child !== undefined && child !== false,
  );
  return {
    type,
    props: {
      style,
      children: flatChildren.length === 1 ? flatChildren[0] : flatChildren,
    },
  };
}

interface CardPalette {
  background: string;
  surface: string;
  surfaceBorder: string;
  primary: string;
  accent: string;
  accentText: string;
  text: string;
  mutedText: string;
  glow: string;
}

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizeHex(color: string | undefined, fallback: string): string {
  if (!color) {
    return fallback;
  }
  const trimmed = color.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    return fallback;
  }
  if (trimmed.length === 4) {
    const r = trimmed[1] ?? "0";
    const g = trimmed[2] ?? "0";
    const b = trimmed[3] ?? "0";
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex, "#0f172a").slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function contrastInk(bgHex: string): string {
  return relativeLuminance(bgHex) > 0.42 ? "#0f172a" : "#ffffff";
}

function resolveCardPalette(input: VisualCardInput): CardPalette {
  const dnaColors = input.brandDna?.colors;
  const primary = normalizeHex(dnaColors?.primary, "#0f172a");
  const accent = normalizeHex(input.accentColor ?? dnaColors?.accent, "#2563eb");

  if (input.theme === "dark") {
    const background = normalizeHex(input.backgroundColor, "#0b1120");
    const text = normalizeHex(input.textColor, "#f8fafc");
    return {
      background,
      surface: "#111c33",
      surfaceBorder: rgba("#94a3b8", 0.22),
      primary,
      accent,
      accentText: contrastInk(accent),
      text,
      mutedText: "#cbd5e1",
      glow: rgba(accent, 0.24),
    };
  }

  if (input.theme === "light") {
    const background = normalizeHex(input.backgroundColor, "#f8fafc");
    const text = normalizeHex(input.textColor, "#0f172a");
    return {
      background,
      surface: "#ffffff",
      surfaceBorder: rgba("#0f172a", 0.1),
      primary,
      accent,
      accentText: contrastInk(accent),
      text,
      mutedText: "#475569",
      glow: rgba(accent, 0.14),
    };
  }

  // "brand" theme uses Brand DNA background/primary/text with safe contrast guards.
  const background = normalizeHex(
    input.backgroundColor ??
      (input.templateId === "social-quote" ? primary : dnaColors?.background),
    input.templateId === "social-quote" ? "#0f172a" : "#ffffff",
  );
  const isDarkBg = relativeLuminance(background) < 0.35;
  const fallbackText = isDarkBg ? "#f8fafc" : "#0f172a";
  const requestedText = normalizeHex(input.textColor ?? dnaColors?.text, fallbackText);
  const textIsDark = relativeLuminance(requestedText) < 0.35;
  const text = textIsDark === isDarkBg ? fallbackText : requestedText;

  return {
    background,
    surface: isDarkBg ? rgba("#ffffff", 0.06) : "#ffffff",
    surfaceBorder: isDarkBg ? rgba("#ffffff", 0.18) : rgba(primary, 0.14),
    primary,
    accent,
    accentText: contrastInk(accent),
    text,
    mutedText: isDarkBg ? rgba("#e2e8f0", 0.84) : "#475569",
    glow: rgba(accent, isDarkBg ? 0.28 : 0.16),
  };
}

function estimateVisualLength(text: string): number {
  let score = 0;
  for (const ch of text) {
    score += hasCjk(ch) ? 1.8 : 1;
  }
  return score;
}

function computeHeadlineSize(headline: string, ratio: VisualCardRatio, template: string): number {
  const len = estimateVisualLength(headline);
  if (ratio === "16:9") {
    const base = template === "social-quote" ? 50 : 58;
    if (len > 70) return Math.round(base * 0.68);
    if (len > 48) return Math.round(base * 0.8);
    if (len > 30) return Math.round(base * 0.9);
    return base;
  }
  if (ratio === "3:4") {
    const base = template === "xhs-cover" ? 78 : 68;
    if (len > 65) return Math.round(base * 0.66);
    if (len > 44) return Math.round(base * 0.78);
    if (len > 26) return Math.round(base * 0.9);
    return base;
  }
  // 1:1
  const base = template === "social-quote" ? 56 : 64;
  if (len > 68) return Math.round(base * 0.68);
  if (len > 46) return Math.round(base * 0.8);
  if (len > 28) return Math.round(base * 0.9);
  return base;
}

function deriveBrandDisplay(
  brandDna: BrandDna | undefined,
  footerText?: string,
): {
  brandName: string;
  monogram: string;
  hostLabel: string;
} {
  const brandName = (footerText?.trim() || brandDna?.name?.trim() || "OpenGEO Studio").slice(0, 64);
  const monogramChar = Array.from(brandName.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, ""))[0] ?? "G";
  let hostLabel = "";
  if (brandDna?.url) {
    try {
      hostLabel = new URL(brandDna.url).hostname.replace(/^www\./, "");
    } catch {
      hostLabel = brandDna.url.slice(0, 36);
    }
  }
  return {
    brandName,
    monogram: monogramChar.toUpperCase(),
    hostLabel,
  };
}

function buildEditorialHeroTree(
  input: VisualCardInput,
  palette: CardPalette,
  fontFamily: string,
  width: number,
  height: number,
): SatoriVNode {
  const isLandscape = input.ratio === "16:9";
  const padX = isLandscape ? 72 : 84;
  const padY = isLandscape ? 56 : 88;
  const headlineSize = computeHeadlineSize(input.headline, input.ratio, "editorial-hero");
  const sublineSize = isLandscape ? 25 : 30;
  const { brandName, monogram, hostLabel } = deriveBrandDisplay(input.brandDna, input.footerText);
  const badgeLabel =
    input.badge?.trim() || (input.language === "zh" ? "GEO 深度指南" : "GEO INSIGHT");
  const eyebrowLabel = input.eyebrow?.trim() || input.brandDna?.tagline?.trim() || "";

  return el(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      width,
      height,
      backgroundColor: palette.background,
      backgroundImage: `radial-gradient(circle at 92% 12%, ${palette.glow} 0%, rgba(0,0,0,0) 52%), linear-gradient(135deg, ${palette.background} 0%, ${palette.background} 100%)`,
      color: palette.text,
      fontFamily,
      paddingTop: padY,
      paddingBottom: padY,
      paddingLeft: padX,
      paddingRight: padX,
      position: "relative",
    },
    // Top structural accent stripe
    el("div", {
      display: "flex",
      position: "absolute",
      top: 0,
      left: 0,
      width,
      height: 10,
      backgroundColor: palette.accent,
    }),
    // Header metadata row
    el(
      "div",
      {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
      },
      el(
        "div",
        {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
        },
        el(
          "div",
          {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: palette.accent,
            color: palette.accentText,
            fontSize: isLandscape ? 18 : 22,
            fontWeight: 700,
            paddingTop: 8,
            paddingBottom: 8,
            paddingLeft: 18,
            paddingRight: 18,
            borderRadius: 999,
            letterSpacing: "0.04em",
          },
          badgeLabel,
        ),
        eyebrowLabel
          ? el(
              "div",
              {
                display: "flex",
                fontSize: isLandscape ? 20 : 24,
                fontWeight: 400,
                color: palette.mutedText,
              },
              eyebrowLabel.slice(0, 56),
            )
          : null,
      ),
      el(
        "div",
        {
          display: "flex",
          alignItems: "center",
          gap: 8,
        },
        el("div", {
          display: "flex",
          width: 10,
          height: 10,
          borderRadius: 999,
          backgroundColor: palette.accent,
        }),
        el("div", {
          display: "flex",
          width: 36,
          height: 10,
          borderRadius: 999,
          backgroundColor: palette.surfaceBorder,
        }),
      ),
    ),
    // Center editorial title + subline
    el(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        gap: isLandscape ? 24 : 34,
        marginTop: isLandscape ? 12 : 24,
        marginBottom: isLandscape ? 12 : 24,
      },
      el(
        "div",
        {
          display: "flex",
          fontSize: headlineSize,
          fontWeight: 700,
          lineHeight: 1.18,
          color: palette.text,
          letterSpacing: hasCjk(input.headline) ? "0.01em" : "-0.02em",
        },
        input.headline,
      ),
      input.subline?.trim()
        ? el(
            "div",
            {
              display: "flex",
              fontSize: sublineSize,
              fontWeight: 400,
              lineHeight: 1.5,
              color: palette.mutedText,
              maxWidth: isLandscape ? 940 : 880,
            },
            input.subline.trim(),
          )
        : null,
    ),
    // Grounded brand footer bar
    el(
      "div",
      {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingTop: isLandscape ? 22 : 30,
        borderTopWidth: 2,
        borderTopStyle: "solid",
        borderTopColor: palette.surfaceBorder,
      },
      el(
        "div",
        {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
        },
        el(
          "div",
          {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: isLandscape ? 46 : 54,
            height: isLandscape ? 46 : 54,
            borderRadius: 12,
            backgroundColor: palette.primary,
            color: contrastInk(palette.primary),
            fontSize: isLandscape ? 24 : 28,
            fontWeight: 700,
          },
          monogram,
        ),
        el(
          "div",
          {
            display: "flex",
            flexDirection: "column",
            gap: 4,
          },
          el(
            "div",
            {
              display: "flex",
              fontSize: isLandscape ? 22 : 26,
              fontWeight: 700,
              color: palette.text,
            },
            brandName,
          ),
          hostLabel
            ? el(
                "div",
                {
                  display: "flex",
                  fontSize: isLandscape ? 16 : 19,
                  fontWeight: 400,
                  color: palette.mutedText,
                },
                hostLabel,
              )
            : null,
        ),
      ),
      el(
        "div",
        {
          display: "flex",
          paddingTop: 8,
          paddingBottom: 8,
          paddingLeft: 18,
          paddingRight: 18,
          borderRadius: 999,
          borderWidth: 1,
          borderStyle: "solid",
          borderColor: palette.surfaceBorder,
          fontSize: isLandscape ? 16 : 20,
          fontWeight: 700,
          color: palette.accent,
        },
        input.ratio,
      ),
    ),
  );
}

function buildXhsCoverTree(
  input: VisualCardInput,
  palette: CardPalette,
  fontFamily: string,
  width: number,
  height: number,
): SatoriVNode {
  const isPortrait = input.ratio === "3:4";
  const isLandscape = input.ratio === "16:9";
  const outerPadX = isLandscape ? 52 : 64;
  const outerPadY = isPortrait ? 96 : isLandscape ? 44 : 64;
  const innerPadX = isLandscape ? 48 : 56;
  const innerPadY = isLandscape ? 38 : 64;
  const headlineSize = computeHeadlineSize(input.headline, input.ratio, "xhs-cover");
  const { brandName, monogram } = deriveBrandDisplay(input.brandDna, input.footerText);
  const badgeLabel = input.badge?.trim() || (input.language === "zh" ? "实测干货" : "FIELD GUIDE");
  const eyebrowLabel =
    input.eyebrow?.trim() || (input.language === "zh" ? "收藏备用" : "SAVE FOR LATER");

  return el(
    "div",
    {
      display: "flex",
      width,
      height,
      backgroundColor: palette.primary,
      backgroundImage: `linear-gradient(155deg, ${palette.primary} 0%, ${palette.accent} 100%)`,
      paddingTop: outerPadY,
      paddingBottom: outerPadY,
      paddingLeft: outerPadX,
      paddingRight: outerPadX,
      fontFamily,
    },
    // Safe-zone inner poster card
    el(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        backgroundColor: palette.background,
        color: palette.text,
        borderRadius: 36,
        paddingTop: innerPadY,
        paddingBottom: innerPadY,
        paddingLeft: innerPadX,
        paddingRight: innerPadX,
        borderWidth: 3,
        borderStyle: "solid",
        borderColor: palette.surfaceBorder,
        boxShadow: "0 16px 0 rgba(15, 23, 42, 0.16)",
      },
      // Top badge ribbon
      el(
        "div",
        {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          width: "100%",
        },
        el(
          "div",
          {
            display: "flex",
            backgroundColor: palette.accent,
            color: palette.accentText,
            fontSize: isLandscape ? 20 : 26,
            fontWeight: 700,
            paddingTop: 10,
            paddingBottom: 10,
            paddingLeft: 24,
            paddingRight: 24,
            borderRadius: 14,
          },
          badgeLabel,
        ),
        el(
          "div",
          {
            display: "flex",
            fontSize: isLandscape ? 18 : 24,
            fontWeight: 700,
            color: palette.accent,
            letterSpacing: "0.06em",
          },
          eyebrowLabel,
        ),
      ),
      // Hero headline + accent highlight bar + takeaway box
      el(
        "div",
        {
          display: "flex",
          flexDirection: "column",
          gap: isLandscape ? 20 : 36,
        },
        el(
          "div",
          {
            display: "flex",
            flexDirection: "column",
            gap: 18,
          },
          el(
            "div",
            {
              display: "flex",
              fontSize: headlineSize,
              fontWeight: 700,
              lineHeight: 1.2,
              color: palette.text,
            },
            input.headline,
          ),
          el("div", {
            display: "flex",
            width: isLandscape ? 120 : 160,
            height: 10,
            borderRadius: 999,
            backgroundColor: palette.accent,
          }),
        ),
        input.subline?.trim()
          ? el(
              "div",
              {
                display: "flex",
                flexDirection: "row",
                alignItems: "stretch",
                gap: 20,
                backgroundColor: rgba(palette.accent, 0.08),
                borderRadius: 20,
                paddingTop: isLandscape ? 18 : 28,
                paddingBottom: isLandscape ? 18 : 28,
                paddingLeft: 24,
                paddingRight: 24,
              },
              el("div", {
                display: "flex",
                width: 8,
                borderRadius: 999,
                backgroundColor: palette.accent,
              }),
              el(
                "div",
                {
                  display: "flex",
                  fontSize: isLandscape ? 22 : 30,
                  fontWeight: 400,
                  lineHeight: 1.48,
                  color: palette.mutedText,
                  flex: 1,
                },
                input.subline.trim(),
              ),
            )
          : null,
      ),
      // Footer brand strip
      el(
        "div",
        {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingTop: isLandscape ? 16 : 26,
          borderTopWidth: 2,
          borderTopStyle: "solid",
          borderTopColor: palette.surfaceBorder,
        },
        el(
          "div",
          {
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: 16,
          },
          el(
            "div",
            {
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: isLandscape ? 42 : 52,
              height: isLandscape ? 42 : 52,
              borderRadius: 999,
              backgroundColor: palette.accent,
              color: palette.accentText,
              fontSize: isLandscape ? 22 : 26,
              fontWeight: 700,
            },
            monogram,
          ),
          el(
            "div",
            {
              display: "flex",
              fontSize: isLandscape ? 22 : 28,
              fontWeight: 700,
              color: palette.text,
            },
            brandName,
          ),
        ),
        el(
          "div",
          {
            display: "flex",
            fontSize: isLandscape ? 18 : 22,
            fontWeight: 700,
            color: palette.mutedText,
          },
          input.language === "zh" ? "点击查看完整内容 →" : "READ MORE →",
        ),
      ),
    ),
  );
}

function buildSocialQuoteTree(
  input: VisualCardInput,
  palette: CardPalette,
  fontFamily: string,
  width: number,
  height: number,
): SatoriVNode {
  const isLandscape = input.ratio === "16:9";
  const padX = isLandscape ? 72 : 80;
  const padY = isLandscape ? 54 : 84;
  const headlineSize = computeHeadlineSize(input.headline, input.ratio, "social-quote");
  const { brandName, monogram, hostLabel } = deriveBrandDisplay(input.brandDna, input.footerText);
  const badgeLabel = input.badge?.trim() || (input.language === "zh" ? "核心观点" : "KEY TAKEAWAY");

  return el(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      width,
      height,
      backgroundColor: palette.background,
      backgroundImage: `radial-gradient(circle at 15% 15%, ${palette.glow} 0%, rgba(0,0,0,0) 55%), radial-gradient(circle at 88% 85%, ${palette.glow} 0%, rgba(0,0,0,0) 50%)`,
      color: palette.text,
      fontFamily,
      paddingTop: padY,
      paddingBottom: padY,
      paddingLeft: padX,
      paddingRight: padX,
    },
    // Top eyebrow & pill
    el(
      "div",
      {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
      },
      el(
        "div",
        {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
        el("div", {
          display: "flex",
          width: 14,
          height: 14,
          borderRadius: 999,
          backgroundColor: palette.accent,
        }),
        el(
          "div",
          {
            display: "flex",
            fontSize: isLandscape ? 19 : 24,
            fontWeight: 700,
            color: palette.accent,
            letterSpacing: "0.08em",
          },
          badgeLabel,
        ),
      ),
      input.eyebrow?.trim()
        ? el(
            "div",
            {
              display: "flex",
              fontSize: isLandscape ? 18 : 22,
              fontWeight: 400,
              color: palette.mutedText,
            },
            input.eyebrow.trim().slice(0, 48),
          )
        : null,
    ),
    // Elevated quote surface
    el(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        gap: isLandscape ? 20 : 30,
        backgroundColor: palette.surface,
        borderWidth: 2,
        borderStyle: "solid",
        borderColor: palette.surfaceBorder,
        borderRadius: 28,
        paddingTop: isLandscape ? 36 : 56,
        paddingBottom: isLandscape ? 36 : 56,
        paddingLeft: isLandscape ? 44 : 56,
        paddingRight: isLandscape ? 44 : 56,
      },
      el(
        "div",
        {
          display: "flex",
          fontSize: isLandscape ? 68 : 88,
          fontWeight: 700,
          lineHeight: 0.75,
          color: palette.accent,
        },
        "“",
      ),
      el(
        "div",
        {
          display: "flex",
          fontSize: headlineSize,
          fontWeight: 700,
          lineHeight: 1.26,
          color: palette.text,
        },
        input.headline,
      ),
      input.subline?.trim()
        ? el(
            "div",
            {
              display: "flex",
              fontSize: isLandscape ? 22 : 28,
              fontWeight: 400,
              lineHeight: 1.5,
              color: palette.mutedText,
            },
            input.subline.trim(),
          )
        : null,
    ),
    // Author / brand signature footer
    el(
      "div",
      {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
      },
      el(
        "div",
        {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
        },
        el(
          "div",
          {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: isLandscape ? 46 : 54,
            height: isLandscape ? 46 : 54,
            borderRadius: 999,
            backgroundColor: palette.accent,
            color: palette.accentText,
            fontSize: isLandscape ? 22 : 26,
            fontWeight: 700,
          },
          monogram,
        ),
        el(
          "div",
          {
            display: "flex",
            flexDirection: "column",
            gap: 2,
          },
          el(
            "div",
            {
              display: "flex",
              fontSize: isLandscape ? 22 : 26,
              fontWeight: 700,
              color: palette.text,
            },
            brandName,
          ),
          hostLabel
            ? el(
                "div",
                {
                  display: "flex",
                  fontSize: isLandscape ? 16 : 20,
                  fontWeight: 400,
                  color: palette.mutedText,
                },
                hostLabel,
              )
            : null,
        ),
      ),
      el("div", {
        display: "flex",
        width: isLandscape ? 96 : 120,
        height: 6,
        borderRadius: 999,
        backgroundColor: palette.accent,
      }),
    ),
  );
}

interface LazyRenderDeps {
  satori: typeof import("satori").default;
  Resvg: typeof import("@resvg/resvg-wasm").Resvg;
}

let lazyRenderDepsPromise: Promise<LazyRenderDeps> | null = null;

async function ensureSatoriAndResvg(): Promise<LazyRenderDeps> {
  if (!lazyRenderDepsPromise) {
    lazyRenderDepsPromise = (async () => {
      const [satoriMod, resvgMod] = await Promise.all([
        import("satori"),
        import("@resvg/resvg-wasm"),
      ]);
      const require = createRequire(import.meta.url);
      const wasmPath = require.resolve("@resvg/resvg-wasm/index_bg.wasm");
      const wasmBytes = await fs.readFile(wasmPath);
      try {
        await resvgMod.initWasm(wasmBytes);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/already initialized/i.test(message)) {
          throw error;
        }
      }
      return {
        satori: satoriMod.default,
        Resvg: resvgMod.Resvg,
      };
    })().catch((err) => {
      lazyRenderDepsPromise = null;
      throw err;
    });
  }
  return lazyRenderDepsPromise;
}

export class SatoriImageProvider implements ImageProvider {
  readonly id = "satori" as const;
  readonly name = "Satori Deterministic Visual Cards";

  isAvailable(): boolean {
    return true;
  }

  async renderCard(
    rawInput: VisualCardInput,
    opts?: ImageRendererOptions,
  ): Promise<ImageRenderResult> {
    const input = VisualCardInputSchema.parse(rawInput);
    const { width, height } = VISUAL_CARD_DIMENSIONS[input.ratio];
    const palette = resolveCardPalette(input);

    const combinedText = [
      input.headline,
      input.subline ?? "",
      input.eyebrow ?? "",
      input.badge ?? "",
      input.footerText ?? "",
      input.brandDna?.name ?? "",
      input.brandDna?.tagline ?? "",
      input.language === "zh" ? "中文" : "",
    ].join("\n");

    const loadedFonts = await loadFontsForText(combinedText, {
      allowDownload: opts?.allowCjkDownload,
      cjkFontPath: opts?.cjkFontPath,
      fontCacheDir: opts?.fontCacheDir,
      skipSystemScan: opts?.skipSystemCjkScan,
      signal: opts?.signal,
    });

    const hasLoadedCjk = loadedFonts.some((font) => font.name === CJK_FONT_FAMILY);
    const fontFamily = hasLoadedCjk
      ? `${BUNDLED_LATIN_FONT_FAMILY}, ${CJK_FONT_FAMILY}`
      : BUNDLED_LATIN_FONT_FAMILY;

    let tree: SatoriVNode;
    switch (input.templateId) {
      case "editorial-hero":
        tree = buildEditorialHeroTree(input, palette, fontFamily, width, height);
        break;
      case "xhs-cover":
        tree = buildXhsCoverTree(input, palette, fontFamily, width, height);
        break;
      case "social-quote":
        tree = buildSocialQuoteTree(input, palette, fontFamily, width, height);
        break;
    }

    const { satori, Resvg } = await ensureSatoriAndResvg();
    // Satori accepts plain ReactNode-compatible element descriptors at runtime.
    const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
      width,
      height,
      fonts: loadedFonts.map((font) => ({
        name: font.name,
        data: font.data,
        weight: font.weight,
        style: font.style,
      })),
    });

    const resvg = new Resvg(svg, {
      fitTo: {
        mode: "width",
        value: width,
      },
    });
    const rendered = resvg.render();
    const pngBytes = rendered.asPng();
    const renderedWidth = rendered.width;
    const renderedHeight = rendered.height;
    rendered.free();

    return {
      buffer: Buffer.from(pngBytes),
      mimeType: "image/png",
      width: renderedWidth,
      height: renderedHeight,
      ratio: input.ratio,
      templateId: input.templateId,
      fontsUsed: Array.from(new Set(loadedFonts.map((font) => font.name))),
    };
  }
}

export function createSatoriImageProvider(): SatoriImageProvider {
  return new SatoriImageProvider();
}
