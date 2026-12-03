import "dotenv/config";
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { getHistory, getRates } from "./api/_lib/ratesService.js";

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // Endpoint for rates (mirrors Vercel /api/rates)
  app.get("/api/rates", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const rates = await getRates(forceRefresh);
      res.json(rates);
    } catch (error: any) {
      console.error("Error in /api/rates:", error?.message ?? error);
      res.status(500).json({ error: "Failed to load exchange rates" });
    }
  });

  // Endpoint for historical data (mirrors Vercel /api/history)
  app.get("/api/history", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const history = await getHistory(forceRefresh);
      res.json(history);
    } catch (error: any) {
      console.error("Error in /api/history:", error?.message ?? error);
      res.status(500).json({ error: "Failed to load historical rates" });
    }
  });

  // Vite middleware for local development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
