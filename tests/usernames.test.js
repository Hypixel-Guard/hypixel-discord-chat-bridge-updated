const fs = require("fs");
const os = require("os");
const path = require("path");

jest.mock("../config.json", () => require("../config.example.json"), { virtual: true });
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUsername: jest.fn() }));

const { getUsername } = require("../src/contracts/API/mowojangAPI.js");
const { populateUsernames, readHistory } = require("../src/minecraft/other/gexpTracker.js");

describe("names of guild members", () => {
  const cwd = process.cwd();
  const DAY = 24 * 60 * 60 * 1000;
  const guildMembers = [{ uuid: "renamed" }, { uuid: "recent" }, { uuid: "new" }, { uuid: "failing" }];

  beforeEach(() => process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "names-"))));
  afterEach(() => process.chdir(cwd));

  it("notices new names once a day, and keeps the old one when the lookup fails", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    getUsername.mockImplementation(async (uuid) => (uuid === "failing" ? Promise.reject("down") : `${uuid}_now`));
    const history = {
      members: {
        // Saved before the bot kept track of when it looked.
        renamed: { username: "OldName", days: { "2027-01-01": 5 } },
        recent: { username: "Recent", usernameCheckedAt: Date.now() - DAY / 2, days: {} },
        new: { username: null, days: {} },
        failing: { username: "Failing", usernameCheckedAt: Date.now() - 2 * DAY, days: {} }
      }
    };

    await populateUsernames(guildMembers, history);
    const names = Object.fromEntries(Object.entries(readHistory().members).map(([uuid, { username }]) => [uuid, username]));
    expect(names).toEqual({ renamed: "renamed_now", recent: "Recent", new: "new_now", failing: "Failing" });
    expect(history.members.renamed.days).toEqual({ "2027-01-01": 5 });

    getUsername.mockClear();
    await populateUsernames(guildMembers, history);
    expect(getUsername.mock.calls.flat()).toEqual(["failing"]);
  });
});
