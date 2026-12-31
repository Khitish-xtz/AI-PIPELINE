import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { log } from "./util.mjs";

const DEFAULT_VOICES = {
  hi: process.env.EDGE_TTS_VOICE_HI || "hi-IN-MadhurNeural",
  en: process.env.EDGE_TTS_VOICE_EN || "en-IN-PrabhatNeural",
};

function parseVttTime(s) {
  // 00:00:01.234 or 00:01.234
  const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+\.\d+)/);
  if (!m) return 0;
  const h = m[1] ? Number(m[1]) : 0;
  return h * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function parseVttWords(vttText) {
  // Edge TTS vtt contains cues like "00:00:00.100 --> 00:00:00.500\nHello"
  // Sometimes word-level, sometimes sentence-level depending on version.
  const words = [];
  const blocks = vttText.replace(/\r/g, "").split(/\n\n+/);
  for (const block of blocks) {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    const timeLine = lines.find(l => l.includes("-->"));
    if (!timeLine) continue;
    const [a, b] = timeLine.split("-->").map(s => s.trim().split(" ")[0]);
    const start = parseVttTime(a);
    const end = parseVttTime(b);
    const text = lines.filter(l => !l.includes("-->") && !/^WEBVTT/i.test(l) && !/^\d+$/.test(l)).join(" ").trim();
    if (!text) continue;
    // Split cue text into words and distribute timing across them
    const parts = text.split(/\s+/).filter(Boolean);
    if (parts.length === 0) continue;
    const dur = Math.max(0.05, end - start);
    for (let i = 0; i < parts.length; i++) {
      const ws = start + (dur * i) / parts.length;
      const we = start + (dur * (i + 1)) / parts.length;
      words.push({ text: parts[i], start: ws, end: we });
    }
  }
  return words;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf-8", timeout: 180000, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(`${cmd} failed (${r.status}): ${(r.stderr || r.stdout || "").slice(-400)}`);
  }
  return r;
}

export async function synthesizeWithEdgeTTS({ text, language, cfg, outFile }) {
  const voice = (language === "hi" ? (cfg.tts?.edgeVoiceHi || DEFAULT_VOICES.hi) : (cfg.tts?.edgeVoiceEn || DEFAULT_VOICES.en));
  const rate = cfg.tts?.rate || "+0%";
  const pitch = cfg.tts?.pitch || "+0Hz";
  const vttFile = outFile.replace(/\.[^.]+$/, ".vtt");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  // Try python edge-tts module (most reliable cross-platform)
  const args = ["-m", "edge_tts", "--voice", voice, "--rate", rate, "--pitch", pitch, "--text", text, "--write-media", outFile, "--write-subtitles", vttFile];
  log.info(`EdgeTTS (${language}) voice=${voice}`);
  try {
    run("python", args);
  } catch (e) {
    // try py launcher or edge-tts binary
    try {
      run("py", ["-3", ...args]);
    } catch (e2) {
      run("edge-tts", ["--voice", voice, "--rate", rate, "--pitch", pitch, "--text", text, "--write-media", outFile, "--write-subtitles", vttFile]);
    }
  }

  if (!fs.existsSync(outFile)) throw new Error("EdgeTTS did not produce audio file");

  // duration from ffprobe if available, else estimate from size
  let audioSeconds = 0;
  try {
    const p = run("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_format", outFile]);
    const info = JSON.parse(p.stdout || "{}");
    audioSeconds = parseFloat(info?.format?.duration || "0") || 0;
  } catch {
    // rough estimate: 128kbps mp3
    const size = fs.statSync(outFile).size;
    audioSeconds = (size * 8) / (128 * 1000);
  }

  let words = null;
  if (fs.existsSync(vttFile)) {
    try {
      const vtt = fs.readFileSync(vttFile, "utf-8");
      words = parseVttWords(vtt);
      log.info(`EdgeTTS subtitles parsed: ${words.length} words`);
      if (words.length === 0) words = null;
    } catch (e) {
      log.warn(`EdgeTTS subtitle parse failed: ${e.message}`);
    }
  }

  return { audioSeconds, words, model: `edge-tts:${voice}`, provider: "edge-tts" };
}
