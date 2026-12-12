import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  agenda,
  conflicts,
  dayKey,
  dayLabel,
  days,
  floorOf,
  hhmm,
  matches,
  nowNext,
  picked,
  prepare,
  roomSlug,
  rooms,
  slots,
} from "../js/schedule.js";

const data = JSON.parse(
  readFileSync(new URL("../data/sessions.json", import.meta.url), "utf8"),
);
const sessions = prepare(data.sessions);
const byTitle = (t) => sessions.find((s) => s.title.startsWith(t));
const slotAt = (time) =>
  slots(sessions, "2026-12-12").find((x) => hhmm(x.startMs) === time).sessions;

test("formats times in London time", () => {
  assert.equal(hhmm(Date.parse("2026-12-12T10:50:00Z")), "10:50");
  assert.equal(dayKey(Date.parse("2026-12-12T23:30:00Z")), "2026-12-12");
  assert.equal(dayKey(Date.parse("2026-07-09T23:30:00Z")), "2026-07-10"); // BST, to prove the zone is applied
  assert.equal(dayLabel("2026-12-12"), "Sat 12 Dec");
  assert.equal(roomSlug("Workshop Room 1"), "workshop-room-1");
});

test("groups all sessions by room", () => {
  const list = rooms(sessions);
  const names = list.map((r) => r.room);
  assert.deepEqual(
    names,
    [...names].sort((a, b) => a.localeCompare(b)),
  );
  assert.ok(names.includes("RF Village"));
  assert.equal(new Set(names.map(roomSlug)).size, names.length);
  for (const { room, sessions: here } of list) {
    assert.ok(here.every((s) => s.room === room));
    assert.ok(
      here.every((s, i) => i === 0 || s.startMs >= here[i - 1].startMs),
    );
  }
  assert.equal(list.flatMap((r) => r.sessions).length, sessions.length);
});

test("puts every room on a floor of the map", () => {
  const slugs = new Set(rooms(sessions).map((r) => roomSlug(r.room)));
  for (const floor of data.floors) {
    assert.ok(!slugs.has(floor.id), `floor id ${floor.id} clashes with a room`);
    assert.match(floor.plan, /^data\/floor-[a-z]+\.webp$/);
  }
  for (const { room } of rooms(sessions))
    assert.ok(floorOf(data.floors, room), room);
  const fvt = floorOf(data.floors, "FVT Track");
  assert.equal(fvt.floor.name, "First Floor");
  assert.equal(fvt.sign, "FVT");
  assert.equal(floorOf(data.floors, "Nowhere"), undefined);
});

test("prepares the real data", () => {
  assert.deepEqual(days(sessions), ["2026-12-12"]);
  for (const s of sessions) {
    assert.ok(s.endMs > s.startMs, s.title);
    assert.ok(
      s.url.startsWith("https://pretalx.com/bsides-london-2026/"),
      s.title,
    );
  }
  const sat = slots(sessions, "2026-12-12");
  assert.equal(hhmm(sat[0].startMs), "09:30");
  assert.ok(
    sat.every((slot, i) => i === 0 || slot.startMs > sat[i - 1].startMs),
  );
  assert.ok(!sat.flatMap((x) => x.sessions).some((s) => s.kind === "all-day"));
  assert.equal(sessions.filter((s) => s.kind === "all-day").length, 7);
  assert.ok(!sessions.some((s) => s.room === "Guest Village"));
});

test("finds conflicts between overlapping Musts only", () => {
  const [a, b, c] = slotAt("10:00");
  const picks = { [a.id]: "must", [b.id]: "must", [c.id]: "maybe" };
  const result = conflicts(sessions, picks);
  assert.deepEqual(result.get(a.id), [b.id]);
  assert.deepEqual(result.get(b.id), [a.id]);
  assert.equal(result.has(c.id), false);
});

test("staggered sessions conflict, back-to-back ones do not", () => {
  const talk = byTitle("Automation fatigue");
  const next = byTitle("Spoofing, stomping");
  const rookie = byTitle("AI Inherits Permissions");
  assert.equal(
    conflicts(sessions, { [talk.id]: "must", [next.id]: "must" }).size,
    0,
  );
  assert.deepEqual(
    conflicts(sessions, { [talk.id]: "must", [rookie.id]: "must" }).get(
      talk.id,
    ),
    [rookie.id],
  );
});

test("all-day activities never conflict", () => {
  const village = byTitle("RF Village");
  const talk = byTitle("Automation fatigue");
  assert.equal(village.kind, "all-day");
  assert.equal(
    conflicts(sessions, { [village.id]: "must", [talk.id]: "must" }).size,
    0,
  );
});

test("now/next follows picks, Musts first", () => {
  const at1050 = slotAt("10:50");
  const at1300 = slotAt("13:00");
  const picks = {
    [at1050[0].id]: "maybe",
    [at1050[1].id]: "must",
    [at1300[0].id]: "must",
  };
  const list = picked(sessions, picks);
  assert.deepEqual(
    list.slice(0, 2).map((s) => s.id),
    [at1050[1].id, at1050[0].id],
  );

  const during = nowNext(list, Date.parse("2026-12-12T11:00:00Z"));
  assert.deepEqual(
    during.current.map((s) => s.id),
    [at1050[1].id, at1050[0].id],
  );
  assert.deepEqual(
    during.next.map((s) => s.id),
    [at1300[0].id],
  );

  const after = nowNext(list, Date.parse("2026-12-13T09:00:00Z"));
  assert.deepEqual(after, { current: [], next: [] });
});

test("search matches every word across fields", () => {
  const s = byTitle("Spoofing, stomping");
  assert.ok(matches(s, ""));
  assert.ok(matches(s, "shellcode wilk"));
  assert.ok(matches(s, "main talk"));
  assert.ok(matches(s, "entropy"), "searches the details too");
  assert.ok(!matches(s, "shellcode bluetooth"));
});

test("My picks merges empty slots into gaps, and no gap while a pick runs", () => {
  const day = "2026-12-12";
  const all = slots(sessions, day);
  assert.deepEqual(agenda(sessions, {}, day), [
    {
      gap: true,
      startMs: all[0].startMs,
      lastStartMs: all.at(-1).startMs,
      options: all.reduce((n, x) => n + x.sessions.length, 0),
    },
  ]);

  const talk = byTitle("Automation fatigue");
  const [before, mine, after, ...rest] = agenda(
    sessions,
    { [talk.id]: "must" },
    day,
  );
  assert.deepEqual(rest, []);
  assert.equal(before.startMs, all[0].startMs);
  assert.ok(before.gap && before.lastStartMs < talk.startMs);
  assert.deepEqual(mine, { startMs: talk.startMs, sessions: [talk] });
  assert.ok(
    all.some((x) => x.startMs > talk.startMs && x.startMs < talk.endMs),
    "some slots start while the talk runs",
  );
  assert.ok(after.gap && after.startMs >= talk.endMs);
  assert.equal(after.lastStartMs, all.at(-1).startMs);
});
