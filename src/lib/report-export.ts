import { MODULES, type ModuleId, type ModuleResult, type Report } from "./report";
import { getModuleGuidance, getSubdomainNames } from "./report-guidance";
import { getRiskLevel, WEIGHTS } from "./scoring";

const MODULE_IDS = Object.keys(MODULES) as ModuleId[];
const MAX_MARKDOWN_SUBDOMAINS = 25;

function cleanLine(value: string): string {
  return value.replace(/\r?\n+/g, " ").trim();
}

function escapeTableCell(value: string): string {
  return cleanLine(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function formatCodeCell(value: string): string {
  const escaped = cleanLine(value).replace(/\|/g, "\\|");
  const runs = escaped.match(/`+/g);
  const fence = "`".repeat((runs ? Math.max(...runs.map((run) => run.length)) : 0) + 1);
  const needsPadding = escaped.startsWith("`") || escaped.endsWith("`");
  return needsPadding ? `${fence} ${escaped} ${fence}` : `${fence}${escaped}${fence}`;
}

function getPriorityLabel(score: number): "High" | "Medium" | "Low" {
  if (score < 60) return "High";
  if (score < 80) return "Medium";
  return "Low";
}

function formatGradeLabel(id: ModuleId, result: ModuleResult): string {
  if (result.status === "error") return "Not scored";
  if (id === "subdomains" && result.grade === null) return "Info only";
  return result.grade ?? "Not scored";
}

function formatWeightLabel(id: ModuleId, result: ModuleResult): string {
  if (id === "subdomains") {
    return result.status === "ok" && result.grade !== null ? "Legacy" : "Info only";
  }
  return String(WEIGHTS[id]);
}

export function getExportFilename(report: Report, extension: "json" | "md"): string {
  const safeDomain = report.domain.replace(/[^a-zA-Z0-9.-]+/g, "_").replace(/^\.+|\.+$/g, "") || "domain";
  return `${safeDomain}${report.demo ? "-demo" : ""}-report.${extension}`;
}

export function formatMarkdownReport(report: Report): string {
  const partial = report.completedModules !== MODULE_IDS.length;
  const legacyRisk = report.modules.subdomains.grade !== null;
  const riskLabel = report.riskScore === null
    ? "Unavailable"
    : `${report.riskScore}/100 (${getRiskLevel(report.riskScore)})`;

  const lines: string[] = [
    `# Attack Surface Lens — Security Report: ${cleanLine(report.domain)}`,
    "",
    "## Executive Summary",
    "",
    `- **Domain:** \`${cleanLine(report.domain)}\``,
    `- **Report type:** ${report.demo ? "Simulated (Demo)" : "Live passive scan"}`,
    `- **Scanned at (UTC):** ${cleanLine(report.scannedAt)}`,
    `- **Duration:** ${report.demo ? "N/A (demo)" : `${(report.durationMs / 1000).toFixed(1)}s`}`,
    `- **Risk score (higher = more risk):** ${riskLabel}`,
    `- **Modules completed:** ${report.completedModules}/${MODULE_IDS.length}${partial ? " (Partial)" : ""}`,
    "",
    "> **Scope:** Passive OSINT assessment based on public signals (Certificate Transparency, Cloudflare DoH, final HTTPS headers, and TLS handshake). Public signals only, not a penetration test.",
  ];

  if (report.demo) {
    lines.push("> **Demo notice:** Sample data only. No network requests were made.");
  }
  if (partial) {
    lines.push("> **Partial report:** Unavailable modules were excluded from scoring. Scores based on different graded modules are not directly comparable.");
  }
  if (legacyRisk) {
    lines.push("> **Legacy score:** This saved report used an older method that graded Subdomains. Run a new scan for current weights.");
  }

  lines.push(
    "",
    "## Module Overview",
    "",
    "| Module | Status | Grade | Score | Weight |",
    "| --- | --- | --- | --- | --- |",
  );

  for (const id of MODULE_IDS) {
    const result = report.modules[id];
    const status = result.status === "ok" ? "OK" : "Unavailable";
    const grade = formatGradeLabel(id, result);
    const score = result.status === "ok" && result.score !== null
      ? `${result.score}/100`
      : "—";
    lines.push(`| ${MODULES[id]} | ${status} | ${grade} | ${score} | ${formatWeightLabel(id, result)} |`);
  }

  lines.push("", "## Prioritized Remediation Checklist", "");

  const gradedActions = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[])
    .map((id) => ({ id, result: report.modules[id] }))
    .filter((entry): entry is { id: keyof typeof WEIGHTS; result: Extract<ModuleResult, { status: "ok" }> } =>
      entry.result.status === "ok" && entry.result.score !== null)
    .sort((a, b) => (a.result.score ?? 0) - (b.result.score ?? 0));

  let hasActionItems = false;

  for (const { id, result } of gradedActions) {
    if (result.score === null || result.score >= 100) continue;
    const guidance = getModuleGuidance(id, result);
    const priority = getPriorityLabel(result.score);
    lines.push(`- [ ] **[${priority}] ${MODULES[id]} (Grade ${result.grade}):** ${cleanLine(guidance.next)}`);
    hasActionItems = true;
  }

  for (const id of MODULE_IDS) {
    const result = report.modules[id];
    if (result.status !== "error") continue;
    lines.push(`- [ ] **[Investigate] ${MODULES[id]} (Unavailable):** Re-run scan or verify external source availability (${cleanLine(result.error)}).`);
    hasActionItems = true;
  }

  const subdomainResult = report.modules.subdomains;
  if (subdomainResult.status === "ok") {
    const guidance = getModuleGuidance("subdomains", subdomainResult);
    lines.push(`- [ ] **[Info] ${MODULES.subdomains}:** ${cleanLine(guidance.next)}`);
    hasActionItems = true;
  }

  if (!hasActionItems) {
    lines.push("- [ ] **[Monitor] All graded modules scored 100/100:** Keep continuous monitoring and certificate/policy reviews in place.");
  }

  lines.push("", "## Module Breakdown");

  for (const id of MODULE_IDS) {
    const result = report.modules[id];
    const badge = result.status === "error"
      ? "Unavailable (Not scored)"
      : id === "subdomains" && result.grade === null
        ? "Info only"
        : `Grade ${result.grade} (${result.score}/100)`;

    lines.push("", `### ${MODULES[id]} — ${badge}`, "");

    if (result.status === "error") {
      lines.push(`Source unavailable; not scored. Error: ${cleanLine(result.error)}`);
      continue;
    }

    lines.push("| Signal | Value |", "| --- | --- |");
    for (const finding of result.findings) {
      lines.push(`| ${escapeTableCell(finding.label)} | ${formatCodeCell(finding.value)} |`);
    }

    const guidance = getModuleGuidance(id, result);
    lines.push(
      "",
      `- **${id === "subdomains" ? "What this means" : "Why this grade"}:** ${cleanLine(guidance.reason)}`,
      `- **Next step:** ${cleanLine(guidance.next)}`,
    );

    if (id === "subdomains") {
      const names = getSubdomainNames(result.raw);
      if (names.length > 0) {
        const shown = names.slice(0, MAX_MARKDOWN_SUBDOMAINS);
        const suffix = names.length > shown.length
          ? ` (showing first ${shown.length} of ${names.length}; see JSON export for full list)`
          : "";
        lines.push("", `**Discovered certificate names${suffix}:**`, "");
        for (const name of shown) {
          lines.push(`- \`${cleanLine(name)}\``);
        }
      }
    }
  }

  lines.push("");
  return lines.join("\n");
}
