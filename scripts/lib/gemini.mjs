import { http, retry, HttpError, log, sleep } from "./util.mjs";
import { storySchema, validateStory, BACKGROUNDS, EMOTIONS, CAMERAS, POPUPS, SFX } from "./story.mjs";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

async function generate(model, body) {
  const res = await http(`${BASE}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify(body),
  });
  const j = await res.json();
  const cand = j.candidates?.[0];
  const text = cand?.content?.parts?.map((p) => p.text || "").join("") || "";
  if (!text) throw new Error(`Gemini returned no text (finishReason=${cand?.finishReason || j.promptFeedback?.blockReason || "unknown"})`);
  return text;
}

/** Try each configured model in order; free-tier quotas are per model, so falling through helps. */
async function generateWithFallback(models, body) {
  let last;
  for (const m of models) {
    try {
      return await retry(() => generate(m, body), {
        tries: 3,
        baseMs: 5000,
        label: `gemini:${m}`,
        shouldRetry: (e) => !(e instanceof HttpError) || e.status >= 500 || e.status === 429,
      }).then((t) => ({ text: t, model: m }));
    } catch (e) {
      last = e;
      log.warn(`Gemini model ${m} failed: ${e.message.slice(0, 200)}`);
    }
  }
  throw last;
}

function buildPrompt({ trends, recentTitles, category, cfg, feedback, language }) {
  const trendList = trends.map((t, i) => `${i + 1}. [${t.source}] ${t.title}${t.hint ? ` (${t.hint})` : ""}`).join("\n");
  const isHindi = language === "hi";

  const langBlock = isHindi
    ? `LANGUAGE: Hindi (Hinglish style for on-screen text).
- narration_hi: natural spoken Hindi in Devanagari script. You may mix common English words written in Devanagari (like "AI", "phone") only when natural.
- narration_roman: the SAME sentence in Roman Hinglish with EXACTLY the same number of space-separated words (word i of roman = word i of Devanagari). Do not merge or split words differently.
- narration_hi may contain ElevenLabs v3 audio tags in square brackets, e.g. [excited], [whispers], [laughs], [gasps], [sighs]. Use them sparingly (4-8 total). Never put tags in narration_roman.
- title: catchy Hindi/Hinglish, max 70 chars. hook_roman/title_roman/description: Hinglish/Roman.`
    : `LANGUAGE: English.
- narration_hi: natural spoken English (simple, punchy, for voiceover). No audio tags.
- narration_roman: EXACTLY the same text as narration_hi, same number of space-separated words (copy it word-for-word).
- title: catchy English, max 70 chars. title_roman/hook_roman: same as English title/hook. description: English.`;

  return `You are the head writer of a viral YouTube Shorts channel called "${cfg.channel.name}".

TASK: Write ONE completely original, entertaining short animated cartoon story/explainer that takes 40-60 seconds to narrate (about 115-150 words), split into 12-16 animated cartoon scenes.

TODAY'S PUBLIC TREND SIGNALS (pick a theme/angle connected to ONE of them when possible, especially news/tech/science/entertainment; ignore boring finance tickers):
${trendList}

REQUIRED CATEGORY FOR THIS VIDEO: ${category}

${langBlock}

STORY RULES
- Make it a "complete AI story animation" style: fictional cartoon characters acting out the topic as a mini story/explainer (characters react, discover, explain, joke). It should feel like an animated story, not a plain news read.
- Fictional, invented characters only (e.g. Raju, Mehta ji, Pinky / or Alex, Mia, Bob for English). NEVER use real people as characters, no hate, no politics/religion/caste attacks, no sexual content, no medical/financial advice, no misinformation.
- Scene 1 = a POWERFUL HOOK in under 15 words. Build curiosity/suspense, include at least two funny/light dialogue moments, and finish with a satisfying twist or clear takeaway + a follow/subscribe call-to-action in the final scene.
- Each scene's narration: 5-13 words. Keep it punchy. Use punctuation for natural pauses.
- Visuals: vary background across at least 5 different values; vary camera, transition, emotion. Use a popup in about half of the scenes, and sfx in most scenes. speaker = the character talking in that scene (mouth will lip-sync), or "narrator".
- Every scene must specify action, second_action, shot and setting_detail. Actions: talk, walk, run, sit, point, hold, type, pay, read, react, jump, think. Shots: wide, medium, close, insert, two_shot. Use action that depicts the actual narrated event, not generic talking. Use at least 5 action types. First shot should be a striking close or insert.
- 1-3 characters with distinct looks (hex colours).
- description: 2-3 short lines + CTA. hashtags: 6-10 relevant ones without '#', include Shorts.

AVOID repeating these recent videos (pick a clearly different idea):
${recentTitles.length ? recentTitles.map((t) => `- ${t}`).join("\n") : "- (none yet)"}

ALLOWED VALUES
background: ${BACKGROUNDS.join(", ")}
emotion: ${EMOTIONS.join(", ")}
camera: ${CAMERAS.join(", ")}
popup: ${POPUPS.join(", ")}
sfx: ${SFX.join(", ")}
${feedback ? `\nYOUR PREVIOUS ATTEMPT WAS REJECTED: ${feedback}\nFix exactly this and return the full corrected JSON.` : ""}
Return ONLY the JSON object that matches the schema.`;
}

export async function generateStory({ trends, history, category, cfg, checkDuplicate, feedbackSeed = "", language = "hi" }) {
  const recent = history.items.slice(-40).map((i) => i.title_roman || i.title);
  let feedback = feedbackSeed;
  for (let attempt = 1; attempt <= cfg.gemini.maxStoryAttempts; attempt++) {
    log.info(`Gemini story attempt ${attempt}/${cfg.gemini.maxStoryAttempts} (category: ${category}, lang=${language})`);
    const body = {
      contents: [{ role: "user", parts: [{ text: buildPrompt({ trends, recentTitles: recent, category, cfg, feedback, language }) }] }],
      generationConfig: {
        temperature: cfg.gemini.temperature,
        responseMimeType: "application/json",
        responseSchema: storySchema,
        maxOutputTokens: 16384,
      },
    };
    let text, model;
    try {
      ({ text, model } = await generateWithFallback(cfg.gemini.models, body));
    } catch (e) {
      // schema rejected by this API version? retry without schema, JSON mode only
      if (e instanceof HttpError && e.status === 400) {
        log.warn("Gemini rejected the response schema; retrying in plain JSON mode");
        delete body.generationConfig.responseSchema;
        ({ text, model } = await generateWithFallback(cfg.gemini.models, body));
      } else throw e;
    }
    try {
      const parsed = JSON.parse(text.replace(/^```json\s*|```\s*$/g, "").trim());
      const story = validateStory(parsed, cfg);
      if (story.scenes.length < 12) throw new Error("Need 12-16 story shots");
      const dup = checkDuplicate(history, story, cfg.history.similarityThreshold);
      if (dup.duplicate) throw new Error(`too similar to an earlier video ("${dup.with.title_roman || dup.with.title}", similarity ${dup.score.toFixed(2)}). Choose a totally different idea`);
      story.model = model;
      story.language = language;
      return story;
    } catch (e) {
      feedback = e.message;
      log.warn(`Story rejected: ${e.message}`);
      await sleep(3000);
    }
  }
  throw new Error(`Could not obtain a valid, non-duplicate story after ${cfg.gemini.maxStoryAttempts} attempts. Last problem: ${feedback}`);
}
