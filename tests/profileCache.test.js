const { describe, it, expect, beforeEach } = require("@jest/globals");

jest.mock("../config.json", () => require("../config.example.json"), { virtual: true });

const A = "a".repeat(32);
const B = "b".repeat(32);

jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUUID: async (name) => name, getUsername: async (uuid) => uuid.slice(0, 3) }));
jest.mock("axios", () => ({
  get: jest.fn(async (url) => {
    const [a, b] = ["a".repeat(32), "b".repeat(32)];
    if (url.includes("/museum")) return { data: { success: true, members: { [a]: { owner: "A" }, [b]: { owner: "B" } } } };
    if (url.includes("/garden")) return { data: { success: true, garden: { garden_experience: 5 } } };
    return { data: { success: true, profiles: [{ profile_id: "P1", selected: true, members: { [a]: {}, [b]: {} } }] } };
  })
}));

describe("profile cache", () => {
  let getLatestProfile;
  let get;

  beforeEach(() => {
    jest.resetModules();
    ({ get } = require("axios"));
    get.mockClear();
    ({ getLatestProfile } = require("../API/functions/getLatestProfile.js"));
  });

  it("finds the museum and garden of a player who was looked up without them", async () => {
    await getLatestProfile(A);
    const { museum, garden } = await getLatestProfile(A, { museum: true, garden: true });

    expect(museum).toEqual({ owner: "A" });
    expect(garden).toEqual({ garden_experience: 5 });
  });

  it("gives co-op members their own museum and the shared garden", async () => {
    await getLatestProfile(A, { museum: true, garden: true });
    const { museum, garden } = await getLatestProfile(B, { museum: true, garden: true });

    expect(museum).toEqual({ owner: "B" });
    expect(garden).toEqual({ garden_experience: 5 });
  });

  it("passes the profiles on for the daily stats, without failing when that fails", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const profiles = jest.fn().mockRejectedValue("full disk");
    require("../src/contracts/fetchedStats.js").onFetchedStats({ profiles });

    await expect(getLatestProfile(A)).resolves.toMatchObject({ uuid: A });
    await new Promise(setImmediate);
    expect(profiles).toHaveBeenCalledWith(A, [expect.objectContaining({ profile_id: "P1" })]);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("full disk"));
  });

  it("requests each thing only once", async () => {
    await getLatestProfile(A, { museum: true, garden: true });
    await getLatestProfile(A, { museum: true, garden: true });

    expect(get).toHaveBeenCalledTimes(3);
  });
});
