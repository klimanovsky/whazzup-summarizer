/**
 * Email rendering (SPEC §4.6). Pure. All model output is HTML-escaped.
 */
import { esc, labelsFor, type ActionItem, type Footer, type Labels } from "./labels.js";
import type { DigestResult } from "./prompts.js";

export type { ActionItem, Footer } from "./labels.js";

export interface Email {
  subject: string;
  text: string;
  html: string;
}

function page(dir: "rtl" | "ltr", body: string): string {
  return `<!DOCTYPE html><html><body dir="${dir}" style="font-family:-apple-system,Segoe UI,Arial,sans-serif;line-height:1.45;max-width:680px">${body}</body></html>`;
}

function itemsText(items: ActionItem[], l: Labels): string[] {
  return items.map(
    (i) =>
      `• [${i.group}] ${i.title}: ${i.action}${i.deadline ? ` (${l.deadline}: ${i.deadline})` : ""}`,
  );
}

function itemsHtml(items: ActionItem[], l: Labels): string {
  const li = items.map(
    (i) =>
      `<li><b>${esc(i.title)}</b> <small>[${esc(i.group)}]</small><br>${esc(i.action)}${
        i.deadline ? `<br><small>${esc(l.deadline)}: ${esc(i.deadline)}</small>` : ""
      }</li>`,
  );
  return `<ul>${li.join("")}</ul>`;
}

function uniqueGroups(items: ActionItem[]): string {
  return [...new Set(items.map((i) => i.group))].join(", ");
}

export function renderUrgent(input: {
  items: ActionItem[];
  language: string;
  date: string;
  footer: Footer;
}): Email {
  const { labels: l, dir } = labelsFor(input.language);
  const footer = l.footer(input.footer);
  return {
    subject: `[URGENT] ${input.date} · ${uniqueGroups(input.items)}`,
    text: [l.urgent, "", ...itemsText(input.items, l), "", footer].join("\n"),
    html: page(
      dir,
      `<h2>${esc(l.urgent)}</h2>${itemsHtml(input.items, l)}<hr><small>${esc(footer)}</small>`,
    ),
  };
}

export function renderDigest(input: {
  result: DigestResult | null;
  mode: "digest" | "followup";
  language: string;
  date: string;
  footer: Footer;
  warnings: string[];
}): Email {
  const { labels: l, dir } = labelsFor(input.language);
  const tag = input.mode === "digest" ? "[Digest]" : "[Follow-up]";
  const footer = l.footer(input.footer);
  const warningsText = input.warnings.length ? [`${l.warnings}:`, ...input.warnings, ""] : [];
  const warningsHtml = input.warnings.length
    ? `<p><b>${esc(l.warnings)}:</b><br>${input.warnings.map(esc).join("<br>")}</p>`
    : "";
  const r = input.result;

  if (!r) {
    return {
      subject: `${tag} ${input.date} · nothing new`,
      text: [l.nothingNew, "", ...warningsText, footer].join("\n"),
      html: page(
        dir,
        `<p>${esc(l.nothingNew)}</p>${warningsHtml}<hr><small>${esc(footer)}</small>`,
      ),
    };
  }

  const text: string[] = [...warningsText];
  let html = warningsHtml;
  if (r.action_items.length) {
    text.push(l.actionItems, ...itemsText(r.action_items, l), "");
    html += `<h2>${esc(l.actionItems)}</h2>${itemsHtml(r.action_items, l)}`;
  }
  if (r.groups.length) {
    text.push(l.groups);
    html += `<h2>${esc(l.groups)}</h2>`;
    for (const g of r.groups) {
      text.push("", `== ${g.group} ==`, g.summary);
      html += `<h3>${esc(g.group)}</h3><p>${esc(g.summary)}</p>`;
      if (g.highlights.length) {
        html += "<ul>";
        for (const h of g.highlights) {
          text.push(`• ${h.text}${h.quote ? `\n  «${h.quote}»` : ""}`);
          html += `<li>${esc(h.text)}${h.quote ? `<blockquote dir="auto">${esc(h.quote)}</blockquote>` : ""}</li>`;
        }
        html += "</ul>";
      }
    }
    text.push("");
  }
  text.push(footer);
  html += `<hr><small>${esc(footer)}</small>`;
  return {
    subject: `${tag} ${input.date} · ${r.action_items.length} action item(s)`,
    text: text.join("\n"),
    html: page(dir, html),
  };
}

export function renderNotice(input: {
  kind: "relink" | "budget";
  language: string;
  date: string;
}): Email {
  const { labels: l, dir } = labelsFor(input.language);
  const title = input.kind === "relink" ? l.relinkTitle : l.budgetTitle;
  const body = input.kind === "relink" ? l.relinkBody : l.budgetBody;
  return {
    subject: `[Action needed] ${input.date} · ${title}`,
    text: `${title}\n\n${body}`,
    html: page(dir, `<h2>${esc(title)}</h2><p>${esc(body)}</p>`),
  };
}
