import { afterEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import { SteamService } from "./steam-service";

vi.mock("axios");

describe("SteamService", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("returns game name when steam api succeeds", async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({
      data: {
        "2535830": {
          success: true,
          data: { name: "Great Game" }
        }
      }
    });

    const service = new SteamService();
    const result = await service.getGameName("2535830");
    expect(result).toEqual({ gameName: "Great Game", gameNameKnown: true });
  });

  it("returns Unknown when steam api fails", async () => {
    vi.mocked(axios.get).mockRejectedValueOnce(new Error("network"));

    const service = new SteamService();
    const result = await service.getGameName("2535830");
    expect(result).toEqual({ gameName: "Unknown", gameNameKnown: false });
  });
});

