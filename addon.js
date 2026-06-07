// addon.js
// edit by malik ai

const { addonBuilder, getRouter } = require("stremio-addon-sdk");
const express = require("express");
const axios = require("axios");
const sharp = require("sharp");
const path = require("path");
const fs = require("fs");

const { isHaram, load } = require("./bouncer.js");

const MAX_CACHE_SIZE = 500;
const posterCache = new Map();

const PORT = process.env.PORT || 7001;
const SERVER_URL = process.env.SERVER_URL || `http://localhost:${PORT}`;

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const BLOCKED_LOG_FILE = path.join(__dirname, "blocked-movies.log");

function evictCache() {
  if (posterCache.size > MAX_CACHE_SIZE) {
    const oldestKey = posterCache.keys().next().value;
    posterCache.delete(oldestKey);
  }
}

function logBlocked(movieName, movieId, score, reason) {
  const entry = `[${new Date().toISOString()}] BLOCKED | Name: ${movieName} | ID: ${movieId} | Score: ${score.toFixed(2)} | Reason: ${reason}\n`;
  fs.appendFileSync(BLOCKED_LOG_FILE, entry);
  console.log(`📝 Logged to blocked-movies.log: ${movieName}`);
}

async function generatePlaceholderImage(movieName) {
  const svg = `
    <svg width="300" height="450" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#1a1a2e"/>
      <rect x="20" y="20" width="260" height="410" rx="8" fill="#16213e" stroke="#e94560" stroke-width="2"/>
      <text x="150" y="180" font-family="Arial" font-size="48" fill="#e94560" text-anchor="middle">🛡️</text>
      <text x="150" y="240" font-family="Arial" font-size="18" fill="#ffffff" text-anchor="middle" font-weight="bold">Content Hidden</text>
      <text x="150" y="270" font-family="Arial" font-size="12" fill="#a0a0a0" text-anchor="middle">Filtered for child safety</text>
      <text x="150" y="320" font-family="Arial" font-size="11" fill="#666666" text-anchor="middle">${movieName.substring(0, 25)}</text>
    </svg>
  `;
  return await sharp(Buffer.from(svg)).png().toBuffer();
}

// ========================================
// MANIFEST
// ========================================

const manifest = {
  id: "org.halalCovers",
  version: "1.0.3",
  name: "Halal Movie Covers",
  description:
    "Automatically blurs posters to help you lower your gaze",

  resources: ["catalog", "meta", "stream"],

  types: ["Movie" ],

  idPrefixes: ["tt"],

  catalogs: [
    {
      type: "movie" , 
      id: "halal_movies",
      name: "Filtered Movies",
      extra: [{ name: "skip", isRequired: false }],
    },
  ],
};

const builder = new addonBuilder(manifest);

// ========================================
// DUMMY STREAM HANDLER
// ========================================

builder.defineStreamHandler(async () => {
  return { streams: [] };
});

// ========================================
// CATALOG
// ========================================

builder.defineCatalogHandler(async (args) => {
  try {
    const skip = Number((args.extra || {}).skip || 0);

    const url =
      skip > 0
        ? `https://v3-cinemeta.strem.io/catalog/movie/top/skip=${skip}.json`
        : `https://v3-cinemeta.strem.io/catalog/movie/top.json`;

    console.log(`📥 Fetching catalog (skip=${skip})`);

    const response = await axios.get(url, {
      headers: {
        "User-Agent": USER_AGENT,
      },
      timeout: 15000,
    });

    const movies = response.data.metas || [];

    console.log(`✅ Got ${movies.length} movies`);

    const filteredMovies = movies
      .filter((m) => m.poster)
      .map((movie) => ({
        ...movie,

        poster:
          `${SERVER_URL}/blur` +
          `?url=${encodeURIComponent(movie.poster)}` +
          `&name=${encodeURIComponent(movie.name || "Unknown")}` +
          `&id=${encodeURIComponent(movie.id || "")}`,
      }));

    console.log(`🎬 Processed ${filteredMovies.length} posters`);

    return {
      metas: filteredMovies,
    };
  } catch (err) {
    console.error("❌ Catalog Error:", err.message);

    if (err.response) {
      console.error("Status:", err.response.status);
    }

    return {
      metas: [],
    };
  }
});

// ========================================
// META
// ========================================

builder.defineMetaHandler(async (args) => {
  try {
    const metaUrl = `https://v3-cinemeta.strem.io/meta/movie/${args.id}.json`;

    const response = await axios.get(metaUrl, {
      headers: {
        "User-Agent": USER_AGENT,
      },
      timeout: 15000,
    });

    const meta = response.data.meta;

    if (!meta) {
      return { meta: null };
    }

    if (meta.poster) {
      meta.poster =
        `${SERVER_URL}/blur` +
        `?url=${encodeURIComponent(meta.poster)}` +
        `&name=${encodeURIComponent(meta.name || "Unknown")}` +
        `&id=${encodeURIComponent(meta.id || "")}`;
    }

    return { meta };
  } catch (err) {
    console.error("❌ Meta Error:", err.message);

    return { meta: null };
  }
});

// ========================================
// EXPRESS
// ========================================

const addonInterface = builder.getInterface();

const app = express();

// ========================================
// CORS
// ========================================

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "*");
  next();
});

// ========================================
// HOME
// ========================================

app.get("/", (req, res) => {
  res.send(`
    <h1>✅ Halal Movie Covers Running</h1>
    <p>Manifest:</p>
    <a href="/manifest.json">/manifest.json</a>
  `);
});

// ========================================
// BLUR ROUTE
// ========================================

app.get("/blur", async (req, res) => {
  const imageUrl = req.query.url;
  const movieName = req.query.name || "Unknown Movie";
  const movieId = req.query.id || "";

  if (!imageUrl) {
    return res.status(400).send("Missing image URL");
  }

  try {
    if (posterCache.has(imageUrl)) {
      console.log(`⚡ Cached: ${movieName}`);

      res.set("Content-Type", "image/jpeg");

      return res.send(posterCache.get(imageUrl));
    }

    console.log(`\n🎬 ${movieName}`);
    console.log(`📥 Downloading poster...`);

    let imageResponse;
    try {
      imageResponse = await axios.get(imageUrl, {
        responseType: "arraybuffer",
        headers: {
          "User-Agent": USER_AGENT,
        },
        timeout: 10000,
      });
    } catch (downloadErr) {
      console.error(`❌ Failed to download poster: ${downloadErr.message}`);
      const placeholder = await generatePlaceholderImage(movieName);
      res.set("Content-Type", "image/png");
      return res.send(placeholder);
    }

    const buffer = Buffer.from(imageResponse.data);

    let resizedBuffer;

    try {
      resizedBuffer = await sharp(buffer)
        .resize(299, 299)
        .jpeg()
        .toBuffer();
    } catch (resizeError) {
      console.error("❌ Sharp resize failed:", resizeError.message);

      posterCache.set(imageUrl, buffer);
      evictCache();

      res.set("Content-Type", "image/jpeg");

      return res.send(buffer);
    }

    let score = 0;
    let reason = "";

    try {
      console.log("🔍 Analyzing image...");

      const result = await isHaram(resizedBuffer);
      score = result.score;
      reason = result.reason;

      if (typeof score !== "number") {
        score = 0;
        reason = "";
      }
    } catch (aiError) {
      console.error("❌ AI Error:", aiError.message);

      score = 0;
      reason = "";
    }

    console.log(`📊 Haram Score: ${score} (${reason || "none"})`);

    const blurAmount = Math.max(1, score * 25);

    if (score > 0.2) {
      console.log(`🚨 Applying blur (${blurAmount.toFixed(1)})`);
      logBlocked(movieName, movieId, score, reason);

      try {
        const blurredBuffer = await sharp(buffer)
          .blur(blurAmount)
          .jpeg({ quality: 60 })
          .toBuffer();

        posterCache.set(imageUrl, blurredBuffer);
        evictCache();

        res.set("Content-Type", "image/jpeg");

        return res.send(blurredBuffer);
      } catch (blurError) {
        console.error("❌ Blur failed:", blurError.message);
        const placeholder = await generatePlaceholderImage(movieName);
        res.set("Content-Type", "image/png");
        return res.send(placeholder);
      }
    }

    console.log("✅ Safe poster");

    posterCache.set(imageUrl, buffer);
    evictCache();

    res.set("Content-Type", "image/jpeg");

    return res.send(buffer);
  } catch (err) {
    console.error(`❌ Blur Route Error: ${err.message}`);

    try {
      const placeholder = await generatePlaceholderImage(movieName);
      res.set("Content-Type", "image/png");
      return res.send(placeholder);
    } catch (placeholderErr) {
      return res.status(500).send("Error processing image");
    }
  }
});

// ========================================
// ROUTER
// ========================================

const router = getRouter(addonInterface);

app.use("/", router);

// ========================================
// START
// ========================================

(async () => {
  try {
    console.log("========================================");
    console.log("⏳ Halal Movie Covers");
    console.log("========================================\n");

    console.log("📦 Loading AI detector...");

    await load();

    console.log("✅ AI Ready\n");

    app.listen(PORT, "0.0.0.0", () => {
      console.log("========================================");
      console.log("✅ Server Running");
      console.log(`🌐 ${SERVER_URL}`);
      console.log(`📍 ${SERVER_URL}/manifest.json`);
      console.log("========================================\n");
    });
  } catch (err) {
    console.error("❌ Startup Failed:", err);
  }
})();