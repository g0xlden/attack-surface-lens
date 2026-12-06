import { describe, expect, it } from "vitest";
import { createDemoReport } from "../src/lib/demo";
import type { Report } from "../src/lib/report";
import { formatMarkdownReport, getExportFilename } from "../src/lib/report-export";

describe("report export", () => {
  it("formats a demo report into a structured SOC Markdown summary with prioritized checklist", () => {
    const report = createDemoReport();
    const markdown = formatMarkdownReport(report);

    expect(markdown).toContain("# Attack Surface Lens — Security Report: example.com");
    expect(markdown).toContain("**Report type:** Simulated (Demo)");
    expect(markdown).toContain("**Demo notice:** Sample data only.");
    expect(markdown).toContain("## Module Overview");
    expect(markdown).toContain("| Subdomains | OK | Info only | — | Info only |");
    expect(markdown).toContain("## Prioritized Remediation Checklist");
    expect(markdown).toContain("- [ ] **[");
    expect(markdown).toContain("api.example.com");

    // Lower-scoring graded modules appear before higher-scoring ones in the checklist.
    const checklistSection = markdown.split("## Prioritized Remediation Checklist")[1].split("## Module Breakdown")[0];
    const headersIdx = checklistSection.indexOf("HTTP security headers");
    const emailIdx = checklistSection.indexOf("Email security");
    if (headersIdx !== -1 && emailIdx !== -1) {
      const headersScore = report.modules.headers.status === "ok" ? (report.modules.headers.score ?? 100) : 100;
      const emailScore = report.modules.email.status === "ok" ? (report.modules.email.score ?? 100) : 100;
      if (headersScore < emailScore) expect(headersIdx).toBeLessThan(emailIdx);
      if (emailScore < headersScore) expect(emailIdx).toBeLessThan(headersIdx);
    }
  });

  it("handles partial reports with unavailable modules and missing risk score", () => {
    const base = createDemoReport();
    const partial: Report = {
      ...base,
      demo: undefined,
      riskScore: null,
      completedModules: 3,
      modules: {
        ...base.modules,
        headers: {
          status: "error",
          score: null,
          grade: null,
          findings: [],
          raw: null,
          durationMs: 8000,
          error: "HTTPS request timed out\nnext line",
        },
        tls: {
          status: "error",
          score: null,
          grade: null,
          findings: [],
          raw: null,
          durationMs: 8000,
          error: "Connection refused",
        },
      },
    };

    const markdown = formatMarkdownReport(partial);
    expect(markdown).toContain("**Report type:** Live passive scan");
    expect(markdown).toContain("**Risk score (higher = more risk):** Unavailable");
    expect(markdown).toContain("**Modules completed:** 3/5 (Partial)");
    expect(markdown).toContain("**Partial report:** Unavailable modules were excluded from scoring.");
    expect(markdown).toContain("| HTTP security headers | Unavailable | Not scored | — | 25 |");
    expect(markdown).toContain("- [ ] **[Investigate] HTTP security headers (Unavailable):** Re-run scan or verify external source availability (HTTPS request timed out next line).");
    expect(markdown).toContain("### TLS certificate — Unavailable (Not scored)");
  });

  it("renders finding values as literal code spans preserving CSP wildcards, underscores, pipes, and backticks", () => {
    const base = createDemoReport();
    const custom: Report = {
      ...base,
      modules: {
        ...base.modules,
        dns: {
          status: "ok",
          score: 100,
          grade: "A",
          durationMs: 120,
          findings: [
            { label: "TXT raw", value: "v=spf1 a\\b | include:mail.example.com\nsecond-line" },
          ],
          raw: {},
        },
        headers: {
          status: "ok",
          score: 85,
          grade: "B",
          durationMs: 120,
          findings: [
            { label: "Graded endpoint", value: "https://example.com/my_path (HTTP 200)" },
            { label: "content-security-policy", value: "default-src 'self'; img-src *.example.com *.cdn.example.com" },
            { label: "custom-header", value: "token=`abc`" },
          ],
          raw: {},
        },
      },
    };

    const markdown = formatMarkdownReport(custom);
    expect(markdown).toContain("- **TXT raw:** `v=spf1 a\\b | include:mail.example.com second-line`");
    expect(markdown).toContain("- **Graded endpoint:** `https://example.com/my_path (HTTP 200)`");
    expect(markdown).toContain("- **content-security-policy:** `default-src 'self'; img-src *.example.com *.cdn.example.com`");
    expect(markdown).toContain("- **custom-header:** `` token=`abc` ``");
  });

  it("caps subdomain names at 25 and notes the JSON export for the full list", () => {
    const base = createDemoReport();
    const names = Array.from({ length: 30 }, (_, index) => `sub${index + 1}.example.com`);
    const manySubdomains: Report = {
      ...base,
      modules: {
        ...base.modules,
        subdomains: {
          status: "ok",
          score: null,
          grade: null,
          durationMs: 300,
          findings: [{ label: "Discovered names", value: "30" }],
          raw: { names },
        },
      },
    };

    const markdown = formatMarkdownReport(manySubdomains);
    expect(markdown).toContain("showing first 25 of 30; see JSON export for full list");
    expect(markdown).toContain("- `sub25.example.com`");
    expect(markdown).not.toContain("- `sub26.example.com`");
  });

  it("preserves legacy Subdomains grade and score in saved reports", () => {
    const base = createDemoReport();
    const legacy: Report = {
      ...base,
      demo: undefined,
      modules: {
        ...base.modules,
        subdomains: {
          status: "ok",
          score: 80,
          grade: "B",
          durationMs: 420,
          findings: [{ label: "Discovered names", value: "4" }],
          raw: { names: ["api.example.com"] },
        },
      },
    };

    const markdown = formatMarkdownReport(legacy);
    expect(markdown).toContain("**Legacy score:**");
    expect(markdown).toContain("| Subdomains | OK | B | 80/100 | Legacy |");
    expect(markdown).toContain("### Subdomains — Grade B (80/100)");
  });

  it("builds safe export filenames for live and demo reports", () => {
    const demo = createDemoReport();
    expect(getExportFilename(demo, "md")).toBe("example.com-demo-report.md");
    expect(getExportFilename(demo, "json")).toBe("example.com-demo-report.json");

    const live: Report = { ...demo, demo: undefined, domain: "sub.example.com" };
    expect(getExportFilename(live, "md")).toBe("sub.example.com-report.md");
  });
});
