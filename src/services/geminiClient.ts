import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';

let _aiClient: GoogleGenAI | null = null;
let _audioAiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!_aiClient) {
    _aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _aiClient;
}

// Dedicated v1beta client required for Gemini 3.8 TTS & audio transcription models
export function getGeminiAudioClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!_audioAiClient) {
    _audioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _audioAiClient;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeConfigForModel(
  model: string,
  config: GenerateContentParameters['config'],
): GenerateContentParameters['config'] {
  if (!config) return undefined;
  // Do not pass deprecated sampling parameters (temperature, topP, topK, candidateCount) to Gemini 4 models
  if (/^gemini-4-/i.test(model)) {
    const cleaned = { ...config } as Record<string, unknown>;
    delete cleaned['temperature'];
    delete cleaned['topP'];
    delete cleaned['topK'];
    delete cleaned['candidateCount'];
    return cleaned as GenerateContentParameters['config'];
  }
  return config;
}

export function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('rate limit')
  );
}

function parseRetryDelayMs(err: unknown, attempt: number): number {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const retryInMatch = msg.match(/retry in\s+([\d.]+)s/i);
  if (retryInMatch) {
    const secs = Number(retryInMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(65_000, Math.ceil(secs * 1000) + 1500);
    }
  }
  const jsonDelayMatch = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (jsonDelayMatch) {
    const secs = Number(jsonDelayMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(65_000, secs * 1000 + 1500);
    }
  }
  return Math.min(60_000, 12_000 * Math.pow(2, attempt));
}

export async function generateContentWithRetry(
  request: GenerateContentParameters,
  maxRetries = 3,
): Promise<GenerateContentResponse> {
  const ai = getGeminiClient();
  const sanitizedRequest: GenerateContentParameters = {
    ...request,
    config: sanitizeConfigForModel(request.model, request.config),
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent(sanitizedRequest);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const is429 = isRateLimitError(err);
      const isTransient5xx = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('500');

      if ((is429 || isTransient5xx) && attempt < maxRetries) {
        const delayMs = is429 ? parseRetryDelayMs(err, attempt) : 2500 * (attempt + 1);
        console.warn(
          `Gemini API ${is429 ? 'rate limit (429)' : 'transient error'}, retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt + 1}/${maxRetries})...`,
        );
        await sleep(delayMs);
        continue;
      }

      if (is429) {
        throw new Error(
          'Gemini API rate limit exceeded (5 requests/minute on Free Tier). Wait a minute and retry, or upgrade to a billing-enabled Gemini API key in Settings > Secrets.',
        );
      }
      throw err;
    }
  }

  throw new Error('Gemini API request failed after retries.');
}
