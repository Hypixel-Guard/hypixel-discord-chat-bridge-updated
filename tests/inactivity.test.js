const { describe, it, expect } = require("@jest/globals");

jest.mock("../config.json", () => require("../config.example.json"), { virtual: true });

const { isNoticeActive, isIndefinite, describeExpiry } = require("../src/contracts/inactivity.js");
const { getModerationRows } = require("../src/contracts/gexpActivity.js");

describe("inactivity notices", () => {
  const now = 1_800_000_000;

  it("treats a notice as active until it expires", () => {
    expect(isNoticeActive({ expire: now + 60 }, now)).toBe(true);
    expect(isNoticeActive({ expire: now }, now)).toBe(false);
    expect(isNoticeActive({ expire: now - 60 }, now)).toBe(false);
    expect(isNoticeActive(undefined, now)).toBe(false);
  });

  it("never expires an indefinite notice", () => {
    const entry = { expire: null };
    expect(isIndefinite(entry)).toBe(true);
    expect(isNoticeActive(entry, now * 10)).toBe(true);
    expect(describeExpiry(entry)).toBe("indefinitely");
    expect(describeExpiry({ expire: now })).toBe(`until <t:${now}:F> (<t:${now}:R>)`);
  });
});

describe("GEXP moderation with inactivity notices", () => {
  const activity = (total, recordedDays = 7) => ({ total, recordedDays });
  const rows = [
    { uuid: "low", username: "Low", activity: activity(1000) },
    { uuid: "away", username: "Away", activity: activity(0), inactive: true },
    { uuid: "fine", username: "Fine", activity: activity(90000), inactive: true }
  ];

  it("leaves members on a notice off the below-requirement list", () => {
    const moderation = getModerationRows(rows, 50000, 7);
    expect(moderation.belowRows.map((row) => row.uuid)).toEqual(["low"]);
    expect(moderation.excusedRows.map((row) => row.uuid)).toEqual(["away"]);
    expect(moderation.meetingRows.map((row) => row.uuid)).toEqual(["fine"]);
  });
});
