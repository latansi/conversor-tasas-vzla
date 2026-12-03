import { getRates } from "./_lib/ratesService.js";

interface ApiRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  setHeader(name: string, value: string): void;
  status(code: number): {
    json(body: unknown): void;
    end(): void;
  };
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method && req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const forceRefresh = req.query?.refresh === "1" || req.query?.refresh === "true";
    const rates = await getRates(forceRefresh);

    // Cache on Vercel Edge CDN for 2 minutes, serve stale up to 5 minutes while revalidating
    res.setHeader(
      "Cache-Control",
      forceRefresh
        ? "no-store"
        : "public, s-maxage=120, stale-while-revalidate=300"
    );
    return res.status(200).json(rates);
  } catch (error: any) {
    console.error("Error in /api/rates:", error?.message ?? error);
    return res.status(500).json({ error: "Failed to load exchange rates" });
  }
}
