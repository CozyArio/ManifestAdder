import axios from "axios";

const APP_DETAILS_URL = "https://store.steampowered.com/api/appdetails";
const UNKNOWN_NAME = "Unknown";

export interface SteamLookupResult {
  gameName: string;
  gameNameKnown: boolean;
}

export class SteamService {
  private cache = new Map<string, SteamLookupResult>();

  async getGameName(appId: string): Promise<SteamLookupResult> {
    if (this.cache.has(appId)) {
      return this.cache.get(appId)!;
    }

    try {
      const response = await axios.get(APP_DETAILS_URL, {
        params: {
          appids: appId,
          l: "english"
        },
        timeout: 2500
      });

      const payload = response.data?.[appId];
      const success = Boolean(payload?.success);
      const gameName = success ? (payload?.data?.name as string | undefined) : undefined;

      const result: SteamLookupResult =
        gameName && gameName.trim().length > 0
          ? { gameName: gameName.trim(), gameNameKnown: true }
          : { gameName: UNKNOWN_NAME, gameNameKnown: false };

      this.cache.set(appId, result);
      return result;
    } catch {
      const fallback: SteamLookupResult = { gameName: UNKNOWN_NAME, gameNameKnown: false };
      this.cache.set(appId, fallback);
      return fallback;
    }
  }
}

