import { describe, expect, it } from "vitest";
import { resolveSelectedGroups } from "./groups.js";

const groups = [
  { jid: "1@g.us", name: "Class 3B Parents" },
  { jid: "2@g.us", name: "Football" },
  { jid: "3@g.us", name: "Football" },
  { jid: "4@g.us", name: "הורים גן שקד" },
];

describe("resolveSelectedGroups", () => {
  it("matches by id and by name, ignoring case and surrounding spaces", () => {
    const r = resolveSelectedGroups(["4@g.us", "  class 3b parents "], groups);
    expect([...r.jids].sort()).toEqual(["1@g.us", "4@g.us"]);
    expect(r.unmatched).toEqual([]);
    expect(r.ambiguous).toEqual([]);
  });

  it("matches Hebrew names regardless of Unicode normalization form", () => {
    const r = resolveSelectedGroups(["הורים גן שקד".normalize("NFD")], groups);
    expect([...r.jids]).toEqual(["4@g.us"]);
  });

  it("reports entries that match nothing", () => {
    const r = resolveSelectedGroups(["Chess club"], groups);
    expect(r.jids.size).toBe(0);
    expect(r.unmatched).toEqual(["Chess club"]);
  });

  it("selects nothing for a name shared by several groups and reports it", () => {
    const r = resolveSelectedGroups(["football"], groups);
    expect(r.jids.size).toBe(0);
    expect(r.ambiguous).toEqual(["football"]);
  });

  it("selects a duplicate-named group when given its id", () => {
    const r = resolveSelectedGroups(["3@g.us"], groups);
    expect([...r.jids]).toEqual(["3@g.us"]);
  });
});
