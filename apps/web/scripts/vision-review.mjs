// ---------------------------------------------------------------------------
// Dev tool only — NOT part of the app, not bundled by Vite, never called at
// runtime. The web app stays local-first; this script is run manually during
// development to review fixture screenshots.
//
// PRIVACY NOTE: screenshots passed to this script are SENT TO NVIDIA'S HOSTED
// API (integrate.api.nvidia.com) for vision analysis. Only send screenshots of
// the fixture/sample game. Never send saved games, real usernames, or any
// personal data.
//
// The API key is read from the environment (NVIDIA_API_KEY; VISION_API_KEY
// overrides it). It is never written to files or logs and is redacted from all
// output. Optional overrides: VISION_MODEL, VISION_API_BASE_URL.
//
// Usage:
//   node scripts/vision-review.mjs --check-key
//   node scripts/vision-review.mjs path/to/shot.png "optional question"
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
const DEFAULT_API_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const MAX_IMAGE_WIDTH = 1600;

const DEFAULT_PROMPT =
  'This is a chess game-review web app screenshot. Describe the layout: ' +
  'where the board, eval bar, player bars, sidebar, and move list are; ' +
  'whether anything overlaps, is clipped, or looks misaligned; whether text ' +
  'is readable; and how it compares to chess.com\'s Game Review layout. ' +
  'Be specific and list concrete problems. Do not invent elements you cannot see.';

/** Returns the API key from the environment, or '' if unset. */
export function getApiKey() {
  return process.env.VISION_API_KEY || process.env.NVIDIA_API_KEY || '';
}

/**
 * Redacts secrets from text before it is printed or logged. Removes anything
 * matching the nvapi- key pattern as well as the exact secret value.
 * Safe to call with no secret set.
 */
export function redact(text, secret = getApiKey()) {
  let out = String(text).replace(/nvapi-[A-Za-z0-9_-]+/g, '[REDACTED]');
  if (secret) out = out.split(secret).join('[REDACTED]');
  return out;
}

/**
 * Downscale screenshots wider than ~1600px using sharp, but only if sharp is
 * already installed. If it is not a dependency, the image is sent as-is —
 * capture screenshots at the target size instead.
 */
async function prepareImage(buffer) {
  try {
    const { default: sharp } = await import('sharp');
    const meta = await sharp(buffer).metadata();
    if (meta.width && meta.width > MAX_IMAGE_WIDTH) {
      return sharp(buffer).resize({ width: MAX_IMAGE_WIDTH }).png().toBuffer();
    }
  } catch {
    // sharp not available — skip resizing.
  }
  return buffer;
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--check-key')) {
    // Never print any characters of the value, not even a prefix or its length.
    console.log(getApiKey() ? 'key present' : 'key missing');
    return 0;
  }

  const key = getApiKey();
  if (!key) {
    console.log(
      'Vision review skipped: NVIDIA_API_KEY (or VISION_API_KEY) is not set.\n' +
      'Nothing was sent anywhere. Set the key in your environment and re-run,\n' +
      'or check with: npm run vision:check-key'
    );
    return 0;
  }

  const [screenshotPath, ...questionParts] = args;
  if (!screenshotPath) {
    console.error(
      'Usage: node scripts/vision-review.mjs [--check-key] <screenshot.png> [question]'
    );
    return 2;
  }
  const question = questionParts.join(' ') || DEFAULT_PROMPT;

  let pngBuffer;
  try {
    pngBuffer = readFileSync(resolve(screenshotPath));
  } catch (err) {
    console.error(redact(`Could not read screenshot: ${err.message}`));
    return 1;
  }

  const imageData = await prepareImage(pngBuffer);
  const base64 = imageData.toString('base64');

  const model = process.env.VISION_MODEL || DEFAULT_MODEL;
  const baseUrl = (process.env.VISION_API_BASE_URL || DEFAULT_API_BASE_URL)
    .replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: question },
              {
                type: 'image_url',
                image_url: { url: `data:image/png;base64,${base64}` }
              }
            ]
          }
        ],
        temperature: 0.6,
        top_p: 0.95,
        max_tokens: 8192,
        reasoning_budget: 4096,
        stream: false
      })
    });
  } catch (err) {
    console.error(redact(`Vision request failed: ${err.stack || err.message}`));
    return 1;
  }

  const bodyText = await res.text();

  if (!res.ok) {
    console.error(redact(`API error ${res.status} ${res.statusText}`.trim()));
    console.error(redact(bodyText));
    return 1;
  }

  let data;
  try {
    data = JSON.parse(bodyText);
  } catch {
    console.error(redact('Vision response was not valid JSON. Raw body:'));
    console.error(redact(bodyText));
    return 1;
  }

  const message = data?.choices?.[0]?.message;
  // The reasoning budget can eat the token limit, leaving content empty —
  // fall back to reasoning_content in that case.
  const content = typeof message?.content === 'string' ? message.content.trim() : '';
  const text = content || (typeof message?.reasoning_content === 'string'
    ? message.reasoning_content.trim()
    : '');

  if (!text) {
    console.error(redact(
      'API returned no content and no reasoning_content. Raw response body:'
    ));
    console.error(redact(bodyText));
    return 1;
  }

  console.log(text);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(redact(err?.stack || String(err)));
      process.exitCode = 1;
    }
  );
}
