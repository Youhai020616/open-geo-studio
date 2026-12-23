import { describe, expect, it } from "vitest";
import { isExternalHttpUrl, safeUrlTransform } from "../../src/web/lib/markdown.js";

describe("safeUrlTransform (Markdown XSS protection)", () => {
  describe("blocks dangerous schemes and obfuscated payloads", () => {
    const blockedUrls: Array<[string, string]> = [
      ["javascript scheme", "javascript:alert(1)"],
      ["uppercase JAVASCRIPT scheme", "JAVASCRIPT:void(0)"],
      ["mixed-case javascript with leading whitespace", "   JaVaScRiPt:alert(document.cookie)"],
      ["tab-obfuscated javascript scheme", "java\tscript:alert(1)"],
      ["newline-obfuscated javascript scheme", "java\nscript:alert(1)"],
      ["control-character prefixed javascript", "\u0001javascript:alert(1)"],
      ["vbscript scheme", "vbscript:msgbox('xss')"],
      ["data text/html", "data:text/html,<script>alert(1)</script>"],
      ["data text/html base64", "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="],
      ["data image/svg+xml inline", "data:image/svg+xml,<svg onload=alert(1)>"],
      [
        "data image/svg+xml base64",
        "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
      ],
      ["data application/javascript", "data:application/javascript,alert(1)"],
      ["file protocol", "file:///etc/passwd"],
      ["ftp protocol", "ftp://example.com/file.txt"],
      ["blob URL", "blob:https://example.com/550e8400-e29b-41d4-a716-446655440000"],
      ["protocol-relative URL", "//evil.example.com/phish"],
      ["local asset path traversal", "/api/assets/../../etc/passwd"],
      ["local asset with query injection", "/api/assets/abc123?redirect=evil"],
      ["arbitrary root path outside assets", "/api/settings"],
      ["empty string", ""],
      ["whitespace only", "   "],
    ];

    for (const [label, payload] of blockedUrls) {
      it(`returns empty string for ${label}`, () => {
        expect(safeUrlTransform(payload)).toBe("");
      });
    }
  });

  describe("allows strictly whitelisted safe URLs", () => {
    it("allows https URLs", () => {
      expect(safeUrlTransform("https://example.com/docs?q=geo#top")).toBe(
        "https://example.com/docs?q=geo#top",
      );
    });

    it("allows http URLs", () => {
      expect(safeUrlTransform("http://localhost:3000/preview")).toBe(
        "http://localhost:3000/preview",
      );
    });

    it("allows mailto links", () => {
      expect(safeUrlTransform("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    });

    it("allows safe /api/assets/:id paths", () => {
      expect(safeUrlTransform("/api/assets/abc-123_XYZ")).toBe("/api/assets/abc-123_XYZ");
    });

    it("allows raster base64 image data URIs (png, jpeg, webp, gif)", () => {
      const png =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/";
      const webp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
      const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

      expect(safeUrlTransform(png)).toBe(png);
      expect(safeUrlTransform(jpeg)).toBe(jpeg);
      expect(safeUrlTransform(webp)).toBe(webp);
      expect(safeUrlTransform(gif)).toBe(gif);
    });

    it("allows safe in-page hash anchors", () => {
      expect(safeUrlTransform("#section-1")).toBe("#section-1");
      expect(safeUrlTransform("#faq_overview")).toBe("#faq_overview");
    });
  });

  describe("isExternalHttpUrl helper", () => {
    it("identifies http/https URLs only", () => {
      expect(isExternalHttpUrl("https://opengeostudio.dev")).toBe(true);
      expect(isExternalHttpUrl("http://localhost:3000")).toBe(true);
      expect(isExternalHttpUrl("/api/assets/abc-123")).toBe(false);
      expect(isExternalHttpUrl("#section")).toBe(false);
      expect(isExternalHttpUrl("mailto:hi@example.com")).toBe(false);
    });
  });
});
