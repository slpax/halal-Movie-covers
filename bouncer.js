// bouncer.js
// edit by malik ai

const tf = require("@tensorflow/tfjs-node");
const nsfw = require("nsfwjs");

let model = null;

async function load() {
  try {
    console.log("📦 Loading NSFW model...");

    model = await nsfw.load();

    console.log("✅ NSFW model loaded");
  } catch (err) {
    console.error("❌ Failed loading model:", err.message);
    process.exit(1);
  }
}

async function isHaram(buffer) {
  if (!model) {
    console.log("⚠️ Model not loaded");
    return { score: 0, reason: "model_not_loaded" };
  }

  let tensor = null;

  try {
    tensor = tf.node.decodeImage(buffer, 3);

    const predictions = await model.classify(tensor);

    let pornScore = 0;
    let sexyScore = 0;
    let neutralScore = 0;
    let hentaiScore = 0;
    let drawingScore = 0;

    for (const p of predictions) {
      switch (p.className) {
        case "Porn":
          pornScore = p.probability;
          break;

        case "Sexy":
          sexyScore = p.probability;
          break;

        case "Neutral":
          neutralScore = p.probability;
          break;

        case "Hentai":
          hentaiScore = p.probability;
          break;

        case "Drawing":
          drawingScore = p.probability;
          break;
      }
    }

    console.log(
      `📊 Porn:${(pornScore * 100).toFixed(0)}% | ` +
      `Sexy:${(sexyScore * 100).toFixed(0)}% | ` +
      `Hentai:${(hentaiScore * 100).toFixed(0)}% | ` +
      `Neutral:${(neutralScore * 100).toFixed(0)}%`
    );

    if (pornScore >= 0.25 || hentaiScore >= 0.25) {
      console.log("🚨 Explicit content detected");
      return { score: 1.0, reason: "explicit_content" };
    }

    if (
      sexyScore >= 0.20 ||
      (sexyScore >= 0.10 && sexyScore > neutralScore)
    ) {
      console.log("⚠️ Romantic/suggestive content detected");
      return { score: 0.70, reason: "romantic_suggestive" };
    }

    if (
      drawingScore > 0.60 &&
      (sexyScore > 0.15 || hentaiScore > 0.15)
    ) {
      console.log("⚠️ Suggestive anime/illustration detected");
      return { score: 0.75, reason: "suggestive_anime" };
    }

    if (pornScore >= 0.10 || hentaiScore >= 0.10) {
      console.log("⚠️ Low-level explicit content detected");
      return { score: 0.40, reason: "low_level_explicit" };
    }

    if (sexyScore >= 0.08) {
      console.log("⚠️ Mild suggestive content detected");
      return { score: 0.30, reason: "mild_suggestive" };
    }

    console.log("✅ Safe");

    return { score: 0, reason: "safe" };
  } catch (err) {
    console.error("❌ Classification Error:", err.message);

    return { score: 0, reason: "classification_error" };
  } finally {
    if (tensor) {
      tensor.dispose();
    }

    tf.engine().startScope();
    tf.engine().endScope();
  }
}

module.exports = {
  load,
  isHaram,
};