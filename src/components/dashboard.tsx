"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type Ref } from "react";
import { createDemoReport } from "../lib/demo";
import { getHistory, HISTORY_LIMIT, isReport, limitHistory } from "../lib/history";
import { MODULES, type ModuleId, type Report } from "../lib/report";
import { formatMarkdownReport, getExportFilename } from "../lib/report-export";
import { getModuleGuidance, getSubdomainNames } from "../lib/report-guidance";
import { getRiskLevel, GRADE_THRESHOLDS, RISK_BANDS, WEIGHTS } from "../lib/scoring";
import { Icon } from "./icons";

const SOURCE = "https://github.com/g0xlden/attack-surface-lens";
const HISTORY_KEY = "attack-surface-lens:history:v1";
const HISTORY_EVENT = "asl-history-change";
const IDS = Object.keys(MODULES) as ModuleId[];
const MODULE_ICONS = { subdomains: "branch", dns: "dns", email: "email", headers: "headers", tls: "tls" };
const MODULE_HINTS = { subdomains: "Certificate Transparency", dns: "Cloudflare DNS-over-HTTPS",
  email: "SPF, DMARC & DKIM", headers: "HTTPS response policies", tls: "Certificate trust & expiry" };

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(HISTORY_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(HISTORY_EVENT, callback);
  };
}

function readHistory() {
  try { return localStorage.getItem(HISTORY_KEY) ?? "[]"; } catch { return "[]"; }
}

function updateHistory(entries: Report[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(HISTORY_EVENT));
    return true;
  } catch { return false; }
}

function saveReport(report: Report) {
  const entries = limitHistory([report, ...getHistory(readHistory())]);
  for (let count = entries.length; count > 0; count--) {
    if (updateHistory(entries.slice(0, count))) return true;
  }
  return false;
}

function downloadFile(content: string, mimeType: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJsonReport(report: Report) {
  downloadFile(JSON.stringify(report, null, 2), "application/json", getExportFilename(report, "json"));
}

function exportMarkdownReport(report: Report) {
  downloadFile(formatMarkdownReport(report), "text/markdown;charset=utf-8", getExportFilename(report, "md"));
}

function formatRanges(items: ReadonlyArray<{ minimum: number }>, labels: string[]) {
  return items.map(({ minimum }, index) =>
    `${labels[index]} ${minimum}–${index === items.length - 1 ? 100 : items[index + 1].minimum - 1}`).join(" · ");
}

function SubdomainList({ names }: { names: string[] }) {
  const [copyStatus, setCopyStatus] = useState("");

  async function copyNames() {
    try {
      await navigator.clipboard.writeText(names.join("\n"));
      setCopyStatus("Subdomains copied.");
    } catch {
      setCopyStatus("Could not copy automatically. You can select and copy the names.");
    }
  }

  return <details className="subdomain-list">
    <summary>View subdomains ({names.length})</summary>
    <button type="button" className="quiet-button" onClick={copyNames}>Copy names</button>
    <span role="status">{copyStatus}</span>
    <ul>{names.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul>
  </details>;
}

function ReportView({ report, headingRef }: { report: Report; headingRef: Ref<HTMLHeadingElement> }) {
  const risk = report.riskScore;
  const partial = report.completedModules !== IDS.length;
  const legacyRisk = report.modules.subdomains.grade !== null;
  const scoringModules = Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[];
  return <>
    <div className="report-summary panel">
      <div className="gauge" role="img" aria-label={risk === null ? "Risk score unavailable" : `Risk score ${risk} out of 100`}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="42" className="gauge-track" />
          <circle cx="50" cy="50" r="42" className="gauge-fill" pathLength="100" strokeDasharray={`${risk ?? 0} 100`} />
        </svg>
        <span><strong>{risk ?? "–"}</strong><small>/ 100</small></span>
      </div>
      <div className="report-heading">
        <div className="eyebrow">{report.demo ? "SIMULATED REPORT" : "LIVE SCAN REPORT"}
          {partial && <span className="partial-badge">Partial</span>}</div>
        <h2 id="report-title" ref={headingRef} tabIndex={-1} aria-label={`Report for ${report.domain}`}>{report.domain}</h2>
        <p><strong>Risk score</strong> (higher = more risk) · {getRiskLevel(risk)}</p>
        <p>{report.completedModules}/{IDS.length} modules completed {!report.demo && `· ${(report.durationMs / 1000).toFixed(1)}s`}</p>
        <p className="print-only">Scanned at (UTC): {report.scannedAt}</p>
        {partial && <p className="partial">Unavailable modules are excluded. Scores based on different graded modules are not directly comparable.</p>}
        {legacyRisk && <p className="partial">This saved score used the previous method, which graded Subdomains. Run a new scan to use the current method.</p>}
        {report.demo && <p className="partial">Sample data only. No network requests were made.</p>}
      </div>
      <div className="report-actions">
        <button type="button" className="quiet-button" onClick={() => exportMarkdownReport(report)}><Icon name="document" size={16} /> Export Markdown</button>
        <button type="button" className="quiet-button" onClick={() => window.print()}><Icon name="print" size={16} /> Print / Save PDF</button>
        <button type="button" className="quiet-button" onClick={() => exportJsonReport(report)}><Icon name="download" size={16} /> Export JSON</button>
      </div>
    </div>
    <details className="methodology">
      <summary>How scoring works</summary>
      <p>Risk is 100 minus the weighted average of successful graded modules. Subdomains is informational only. The weights of failed graded modules are redistributed.</p>
      <p><strong>Relative weights:</strong> {scoringModules.map((id) => `${MODULES[id]} ${WEIGHTS[id]}`).join(" · ")}</p>
      <p><strong>Risk bands:</strong> {formatRanges(RISK_BANDS, RISK_BANDS.map(({ label }) => label))}</p>
      <p><strong>Module grades:</strong> {formatRanges(GRADE_THRESHOLDS, GRADE_THRESHOLDS.map(({ grade }) => grade))}. Higher grades mean stronger posture.</p>
    </details>
    <div className="section-heading"><h3>Module breakdown</h3><p>Higher module grades indicate stronger posture.</p></div>
    <div className="report-modules">
      {IDS.map((id) => {
        const result = report.modules[id];
        const guidance = result.status === "ok" ? getModuleGuidance(id, result) : null;
        const names = id === "subdomains" && result.status === "ok" ? getSubdomainNames(result.raw) : [];
        return <article className="module-card panel" key={id}>
          <header>
            <span className="module-icon"><Icon name={MODULE_ICONS[id]} /></span>
            <div><h4>{MODULES[id]}</h4><p>{MODULE_HINTS[id]}</p></div>
            {id === "subdomains" && result.status === "ok"
              ? <span className="grade">Info only</span>
              : <span className={`grade grade-${result.grade ?? "error"}`}>{result.grade ?? "Not scored"}</span>}
          </header>
          {result.status === "error" ? <div className="module-error"><strong>Source unavailable; not scored.</strong><p>{result.error}</p></div> : <>
            <dl>{result.findings.map((finding) => <div key={finding.label}><dt>{finding.label}</dt><dd>{finding.value}</dd></div>)}</dl>
            {guidance && <div className="module-guidance"><p><strong>{id === "subdomains" ? "What this means:" : "Why this grade:"}</strong> {guidance.reason}</p>
              <p><strong>Next step:</strong> {guidance.next}</p></div>}
            {names.length > 0 && <SubdomainList names={names} />}
            <details><summary>View raw data</summary><pre>{JSON.stringify(result.raw, null, 2)}</pre></details>
          </>}
        </article>;
      })}
    </div>
  </>;
}

export function Dashboard() {
  const [domain, setDomain] = useState("");
  const [selection, setSelection] = useState<{ report: Report } | null>(null);
  const [error, setError] = useState<{ message: string; field: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attemptedDomain, setAttemptedDomain] = useState("");
  const [clearedHistory, setClearedHistory] = useState<Report[] | null>(null);
  const reportSection = useRef<HTMLElement>(null);
  const reportHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const snapshot = useSyncExternalStore(subscribe, readHistory, () => "[]");
  const history = getHistory(snapshot);
  const report = selection?.report;

  useEffect(() => {
    if (!selection) return;
    reportSection.current?.scrollIntoView({ block: "start" });
    reportHeading.current?.focus({ preventScroll: true });
  }, [selection]);

  useEffect(() => {
    if (!clearedHistory) return;
    undoButton.current?.focus({ preventScroll: true });
    const timeout = window.setTimeout(() => {
      if (document.activeElement === undoButton.current) historyHeading.current?.focus({ preventScroll: true });
      setClearedHistory(null);
    }, 5000);
    return () => window.clearTimeout(timeout);
  }, [clearedHistory]);

  function showReport(next: Report, save: boolean) {
    setSelection({ report: next });
    setError(null);
    setAttemptedDomain("");
    setNotice(save && !saveReport(next) ? "Browser storage is unavailable. You can still export this report." : "");
  }

  async function handleScan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setAttemptedDomain(domain.trim() || "the entered domain");
    setError(null);
    setNotice("");
    try {
      const response = await fetch("/api/scan", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain }), signal: AbortSignal.timeout(29_000),
      });
      const payload = await response.json().catch(() => null);
      if (response.ok && isReport(payload)) showReport(payload, true);
      else setError({ message: payload?.error ?? "The scan did not complete. Please try again.",
        field: response.status === 400 || response.status === 422 });
    } catch (error) {
      setError({ message: error instanceof Error && error.name === "TimeoutError" ? "The scan timed out. Please try again." :
        "Could not reach the scan service. Please try again.", field: false });
    } finally {
      setBusy(false);
    }
  }

  function changeHistory(entries: Report[]) {
    const saved = updateHistory(entries);
    setNotice(saved ? "" : "Could not update history in this browser.");
    return saved;
  }

  function clearHistory() {
    const previous = getHistory(readHistory());
    if (previous.length && changeHistory([])) setClearedHistory(previous);
  }

  function undoClearHistory() {
    if (clearedHistory && changeHistory(limitHistory([...getHistory(readHistory()), ...clearedHistory]))) {
      historyHeading.current?.focus({ preventScroll: true });
      setClearedHistory(null);
    }
  }

  function deleteHistoryItem(id: string) {
    if (changeHistory(getHistory(readHistory()).filter((item) => item.id !== id))) {
      historyHeading.current?.focus({ preventScroll: true });
    }
  }

  return <>
    <header className="topbar">
      <div className="shell nav">
        <Link href="/" className="brand" aria-label="Attack Surface Lens home"><span className="brand-mark"><Icon name="lens" size={23} /></span>Attack Surface <span>Lens</span></Link>
        <a className="github" href={SOURCE} target="_blank" rel="noopener noreferrer"><Icon name="github" size={16} /> GitHub <span aria-hidden="true">↗</span></a>
      </div>
    </header>
    <main className="shell">
      <section className="hero" aria-labelledby="hero-title">
        <p className="hero-tag"><span /> DOMAIN SECURITY INTELLIGENCE</p>
        <h1 id="hero-title">See your domain<br className="desktop-break" /> from <em>the outside in.</em></h1>
        <p className="hero-copy">See what your public DNS, email records, and HTTPS settings reveal, without probing ports or signing up.</p>
      </section>
      <section className="scan-panel panel" aria-label="Start a scan">
        <form onSubmit={handleScan}>
          <label htmlFor="domain">Domain name</label>
          <div className="form-line">
            <div className="input-wrap"><Icon name="globe" size={21} /><input id="domain" value={domain} onChange={(event) => {
              setDomain(event.target.value);
              if (error?.field) setError(null);
            }} aria-invalid={error?.field || undefined} aria-describedby={error?.field ? "domain-hint scan-error" : "domain-hint"}
              placeholder="example.com" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} required /></div>
            <div className="scan-actions">
              <button type="submit" className="primary" disabled={busy}>{busy ? "Scanning…" : "Scan domain"}<Icon name="arrow" /></button>
              <button className="quiet-button demo" type="button" lang="es" aria-describedby="demo-hint" disabled={busy}
                onClick={() => showReport(createDemoReport(), true)}><Icon name="play" size={14} /> Cargar escaneo de ejemplo (Demo)</button>
            </div>
          </div>
          <div className="scan-meta">
            <span id="domain-hint">Enter a hostname such as example.com, without https:// or a path.</span>
            <span id="demo-hint">Sample report · no scan required</span>
          </div>
          {error && <p id="scan-error" className="form-feedback error" role="alert">{error.message}</p>}
        </form>
        {busy && <p className="form-feedback" role="status">Scanning {attemptedDomain} across five modules.</p>}
        {notice && <p className="form-feedback" role="status">{notice}</p>}
      </section>
      <section ref={reportSection} className="results" aria-label={report ? "Scan report" : "What we check"}>
        {report ? <>
          {attemptedDomain && <p className="report-context"><strong>Previous report</strong> · {busy ?
            `Scanning ${attemptedDomain}…` : `No new report was generated for ${attemptedDomain}.`}</p>}
          <ReportView key={report.id} report={report} headingRef={reportHeading} />
        </> : <>
          <div className="section-heading"><h2>What we check</h2><p>Five modules · One risk score</p></div>
          <div className="module-preview">{IDS.map((id, i) => <div className="preview-card panel" key={id}>
            <div className="preview-top"><span className="module-icon"><Icon name={MODULE_ICONS[id]} /></span><span>0{i + 1}</span></div>
            <h3>{MODULES[id]}</h3><p>{MODULE_HINTS[id]}</p>
          </div>)}</div>
        </>}
      </section>
      <section className="history" aria-labelledby="history-title">
        <div className="section-heading">
          <div><h2 id="history-title" ref={historyHeading} tabIndex={-1}>Scan history</h2><p>Keeps your last {HISTORY_LIMIT} scans</p></div>
          {history.length > 0 && <button className="text-button" onClick={clearHistory}>Clear all</button>}
        </div>
        {clearedHistory && <div className="history-toast panel"><p role="status">Scan history cleared.</p>
          <button type="button" className="text-button" ref={undoButton} onClick={undoClearHistory}>Undo</button></div>}
        {history.length === 0 ? <div className="empty-history panel"><Icon name="clock" /><p>No scans yet. Reports you open will be saved in this browser.</p></div> :
          <ul className="history-list panel">{history.map((entry) => <li key={entry.id}>
            <button className="history-open" disabled={busy} onClick={() => showReport(entry, false)}>
              <Icon name="clock" /><span><strong>{entry.domain}</strong><small>{entry.demo ? "Demo" : new Date(entry.scannedAt).toLocaleString()}</small></span>
              <span className="history-risk">{entry.riskScore ?? "–"}/100</span><Icon name="arrow" size={16} />
            </button>
            <button className="delete-button" aria-label={`Delete ${entry.demo ? "demo report" : entry.domain} from history`}
              onClick={() => deleteHistoryItem(entry.id)}><Icon name="trash" size={17} /></button>
          </li>)}</ul>}
      </section>
    </main>
    <footer className="shell footer"><span><Icon name="lens" size={16} /> Attack Surface Lens</span><span>Public signals, not a penetration test.</span></footer>
  </>;
}
