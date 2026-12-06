/**
 * Group selection (SPEC §4.1): config entries match a group by ID or by name.
 */

export interface GroupInfo {
  jid: string;
  name: string;
}

export interface GroupSelection {
  jids: Set<string>;
  /** Entries that match no group. */
  unmatched: string[];
  /** Names shared by several groups; nothing is selected for them. */
  ambiguous: string[];
}

function normalizeName(name: string): string {
  return name.normalize("NFC").trim().toLocaleLowerCase();
}

export function resolveSelectedGroups(entries: string[], groups: GroupInfo[]): GroupSelection {
  const selection: GroupSelection = { jids: new Set(), unmatched: [], ambiguous: [] };
  for (const entry of entries) {
    const byId = groups.find((g) => g.jid === entry.trim());
    if (byId) {
      selection.jids.add(byId.jid);
      continue;
    }
    const wanted = normalizeName(entry);
    const byName = groups.filter((g) => normalizeName(g.name) === wanted);
    const [only] = byName;
    if (only && byName.length === 1) selection.jids.add(only.jid);
    else if (byName.length > 1) selection.ambiguous.push(entry);
    else selection.unmatched.push(entry);
  }
  return selection;
}
