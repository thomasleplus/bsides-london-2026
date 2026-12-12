import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIcs, escapeText, fold, utcStamp } from "../js/ics.js";
import { prepare } from "../js/schedule.js";

const session = (id, start, end, extra = {}) => ({
  id,
  kind: "talk",
  title: `Talk ${id}`,
  start,
  end,
  room: "FVT Track",
  tracks: ["Main talk track"],
  speakers: [{ name: "Ada" }],
  description: "",
  details: "",
  url: `https://pretalx.com/bsides-london-2026/talk/${id}/`,
  ...extra,
});

const sessions = prepare([
  session("1", "2026-12-12T10:00:00+00:00", "2026-12-12T10:45:00+00:00", {
    title: "Commas, semicolons; back\\slash",
  }),
  session("2", "2026-12-12T10:50:00+00:00", "2026-12-12T11:35:00+00:00"),
  session("3", "2026-12-12T13:00:00+00:00", "2026-12-12T13:45:00+00:00"),
  session("4", "2026-12-12T09:00:00+00:00", "2026-12-12T17:00:00+00:00", {
    kind: "all-day",
    room: "RF Village",
  }),
]);
const state = {
  picks: { 1: "must", 2: "maybe", 3: "skip", 4: "must" },
  notes: { 1: "Sit near the front\nbring laptop" },
};
const now = Date.parse("2026-12-10T12:00:00Z");

test("escapes text values", () => {
  assert.equal(escapeText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
  // A lone CR from an imported note must not start a new property.
  assert.equal(escapeText("x\rATTACH:y\r\nz\u0007"), "x\\nATTACH:y\\nz");
});

test("folds long lines at 75 octets without splitting characters", () => {
  const line = `DESCRIPTION:${"é".repeat(100)}`;
  const parts = fold(line).split("\r\n");
  assert.ok(parts.length > 1);
  for (const [i, part] of parts.entries()) {
    assert.ok(
      Buffer.byteLength(part) <= 75,
      `line ${i} is ${Buffer.byteLength(part)} octets`,
    );
    if (i > 0) assert.equal(part[0], " ");
  }
  assert.equal(parts.map((p, i) => (i ? p.slice(1) : p)).join(""), line);
  assert.equal(fold("SHORT:x"), "SHORT:x");
});

test("formats UTC timestamps", () => {
  assert.equal(
    utcStamp(Date.parse("2026-12-12T10:00:00Z")),
    "20261212T100000Z",
  );
});

test("exports Must and Maybe timed picks with reminders", () => {
  const ics = buildIcs(sessions, state, { now });
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(ics), "all line breaks are CRLF");
  const unfolded = ics.replace(/\r\n /g, "");
  assert.equal(unfolded.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(unfolded, /UID:1@bsides-london-2026/);
  assert.match(unfolded, /DTSTART:20261212T100000Z\r\nDTEND:20261212T104500Z/);
  assert.match(unfolded, /SUMMARY:Commas\\, semicolons\\; back\\\\slash/);
  assert.match(unfolded, /SUMMARY:\[Maybe\] Talk 2/);
  assert.match(unfolded, /STATUS:TENTATIVE/);
  assert.match(
    unfolded,
    /LOCATION:FVT Track\\, Novotel London West\\, Hammersmith/,
  );
  assert.match(unfolded, /Note: Sit near the front\\nbring laptop/);
  assert.match(unfolded, /TRIGGER:-PT10M/);
  assert.doesNotMatch(
    unfolded,
    /Talk 3|Talk 4/,
    "skipped and all-day sessions are left out",
  );
});

test("export options drop Maybes and reminders", () => {
  const ics = buildIcs(sessions, state, {
    now,
    includeMaybe: false,
    alarmMinutes: 0,
  });
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
  assert.doesNotMatch(ics, /VALARM/);
});
