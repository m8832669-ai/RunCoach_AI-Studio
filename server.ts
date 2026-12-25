import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODEL = 'gemini-helium';
const ALLOWED_MODELS = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
const MAX_PROMPT_LEN = 40000;
const MAX_SYSTEM_LEN = 8000;

let cachedAi: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedAi || cachedApiKey !== apiKey) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedAi;
}

function resolveModel(requested: unknown): string {
  if (typeof requested === 'string') {
    const trimmed = requested.trim();
    if ((ALLOWED_MODELS as readonly string[]).includes(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_MODEL;
}

function extractErrorStatus(err: unknown): number {
  if (err && typeof err === 'object') {
    const rec = err as { status?: unknown; code?: unknown };
    const status = Number(rec.status ?? rec.code);
    if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/401|UNAUTHENTICATED/i.test(msg)) return 401;
  if (/429|RESOURCE_EXHAUSTED/i.test(msg)) return 429;
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  if (/400|INVALID_ARGUMENT|API_KEY_INVALID/i.test(msg)) return 400;
  return 500;
}

function formatFriendlyError(status: number, rawMessage: string): string {
  if (status === 403 || (status === 400 && /API_KEY/i.test(rawMessage))) {
    return 'Gemini API 金鑰無效或無權限，請於 Settings > Secrets 檢查 GEMINI_API_KEY。';
  }
  if (status === 429) {
    return 'Gemini API 流量或額度已達上限，請稍後再試或檢查 Settings > Secrets 的金鑰方案。';
  }
  return rawMessage ? rawMessage.slice(0, 240) : 'AI 服務暫時無法回應，請稍後再試。';
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/gemini/models', (_req, res) => {
    res.json({
      configured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      defaultModel: DEFAULT_MODEL,
      models: [...ALLOWED_MODELS],
    });
  });

  app.post('/api/gemini/generate', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(500).json({
        error: '伺服器尚未設定 GEMINI_API_KEY，請於 Settings > Secrets 完成設定。',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      model?: unknown;
      systemInstruction?: unknown;
    } | null;

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: '請提供有效的提示文字。' });
      return;
    }
    if (prompt.length > MAX_PROMPT_LEN) {
      res.status(400).json({ error: '提示內容過長，請精簡後再試。' });
      return;
    }

    const systemInstruction =
      typeof body?.systemInstruction === 'string' ? body.systemInstruction.trim().slice(0, MAX_SYSTEM_LEN) : '';
    const model = resolveModel(body?.model);

    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        store: false,
        generation_config: { thinking_level: 'minimal' },
        ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      });

      const text = (interaction.output_text ?? '').trim();
      if (!text) {
        res.status(502).json({
          error: 'AI 服務未回傳文字內容，請稍後再試。',
          attempts: [{ model, status: 'EMPTY' }],
        });
        return;
      }

      res.json({
        text,
        model,
        attempts: [{ model, status: 200 }],
      });
    } catch (err) {
      const status = extractErrorStatus(err);
      const rawMsg = err instanceof Error ? err.message : 'Gemini API error';
      res.status(status).json({
        error: formatFriendlyError(status, rawMsg),
        attempts: [{ model, status, msg: rawMsg.slice(0, 120) }],
      });
    }
  });

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtml);
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed) return next();
        const patched = transformed.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in middleware mode */'
        );
        res.type('application/javascript').send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`RunCoach server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
