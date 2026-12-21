const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const fs = require("fs");
const os = require("os");
const path = require("path");

describe("former guild members", () => {
  const originalCwd = process.cwd();
  let formerMembers;

  beforeEach(() => {
    process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "former-members-")));
    fs.mkdirSync("data");
    jest.resetModules();
    formerMembers = require(path.join(originalCwd, "src/contracts/formerMembers.js"));
  });

  afterEach(() => process.chdir(originalCwd));

  it("knows members from the GEXP history, with or without dashes", () => {
    fs.writeFileSync("data/gexpHistory.json", JSON.stringify({ members: { abcdef0123456789abcdef0123456789: {} } }));
    expect(formerMembers.hasBeenGuildMember("abcdef01-2345-6789-abcd-ef0123456789")).toBe(true);
    expect(formerMembers.hasBeenGuildMember("00000000000000000000000000000000")).toBe(false);
  });

  it("remembers recorded members without any history file", () => {
    expect(formerMembers.hasBeenGuildMember("aaaa")).toBe(false);
    formerMembers.recordGuildMember("AAAA");
    expect(formerMembers.hasBeenGuildMember("aaaa")).toBe(true);
    expect(Object.keys(JSON.parse(fs.readFileSync("data/formerMembers.json", "utf8")))).toEqual(["aaaa"]);
  });
});
