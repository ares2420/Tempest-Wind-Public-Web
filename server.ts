import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const WEATHERFLOW_BASE = 'https://swd.weatherflow.com/swd/rest';
const OPEN_METEO_ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
const UPSTREAM_TIMEOUT_MS = 15_000;

const UNAUTHORIZED_TOKEN_MESSAGE =
  'Invalid or unauthorized Personal Access Token. Please verify your 36-character token from tempestwx.com.';

function extractToken(req: express.Request): string | null {
  const headerToken = req.header('x-tempest-token');
  if (typeof headerToken !== 'string') return null;
  const cleaned = headerToken.trim().replace(/^(?:bearer\s+)+/i, '').trim();
  if (!cleaned || cleaned.length > 256 || /\s/.test(cleaned)) return null;
  return cleaned;
}

function extractUpstreamErrorMessage(data: unknown, httpStatus: number): string {
  if (httpStatus === 401 || httpStatus === 403) {
    return UNAUTHORIZED_TOKEN_MESSAGE;
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, any>;
    const statusCode = Number(obj?.status?.status_code);
    if (statusCode === 401 || statusCode === 403) {
      return UNAUTHORIZED_TOKEN_MESSAGE;
    }
    if (typeof obj?.status?.status_message === 'string' && obj.status.status_message.trim()) {
      return obj.status.status_message.trim();
    }
    if (typeof obj?.error === 'string' && obj.error.trim()) {
      return obj.error.trim();
    }
    if (obj?.error && typeof obj.error === 'object') {
      if (typeof obj.error.message === 'string' && obj.error.message.trim()) {
        return obj.error.message.trim();
      }
      if (typeof obj.error.status_message === 'string' && obj.error.status_message.trim()) {
        return obj.error.status_message.trim();
      }
    }
    if (typeof obj?.message === 'string' && obj.message.trim()) {
      return obj.message.trim();
    }
    try {
      return JSON.stringify(data);
    } catch {
      return `WeatherFlow API returned HTTP ${httpStatus}`;
    }
  }
  if (typeof data === 'string' && data.trim()) {
    return data.trim();
  }
  return `WeatherFlow API returned HTTP ${httpStatus}`;
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) return null;
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

function parseCoordinateList(raw: unknown, minVal: number, maxVal: number): string | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 1 || parts.length > 25) return null;
  const validated: string[] = [];
  for (const part of parts) {
    if (!/^-?\d+(?:\.\d+)?$/.test(part)) return null;
    const num = Number(part);
    if (!Number.isFinite(num) || num < minVal || num > maxVal) return null;
    validated.push(num.toFixed(5));
  }
  return validated.join(',');
}

async function fetchJsonUpstream(url: string): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: 'Upstream returned non-JSON response' };
    }
    return { status: response.status, data };
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'tempest-wind' });
  });

  // WeatherFlow Station Discovery Proxy
  app.get('/api/weatherflow/stations', async (req, res) => {
    const token = extractToken(req);
    if (!token) {
      res.status(400).json({ error: 'Missing or invalid WeatherFlow Personal Access Token.' });
      return;
    }
    try {
      const url = `${WEATHERFLOW_BASE}/stations?token=${encodeURIComponent(token)}`;
      const { status, data } = await fetchJsonUpstream(url);
      if (status < 200 || status >= 300) {
        res.status(status).json({ error: extractUpstreamErrorMessage(data, status) });
        return;
      }
      res.status(status).json(data);
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? 'WeatherFlow API request timed out.'
          : 'Unable to reach WeatherFlow REST API.',
      });
    }
  });

  // WeatherFlow Station Observation Proxy
  app.get('/api/weatherflow/observations/station/:stationId', async (req, res) => {
    const token = extractToken(req);
    if (!token) {
      res.status(400).json({ error: 'Missing or invalid WeatherFlow Personal Access Token.' });
      return;
    }
    const stationId = parsePositiveInt(req.params.stationId);
    if (!stationId) {
      res.status(400).json({ error: 'Invalid stationId parameter.' });
      return;
    }
    try {
      const url = `${WEATHERFLOW_BASE}/observations/station/${stationId}?token=${encodeURIComponent(token)}`;
      const { status, data } = await fetchJsonUpstream(url);
      if (status < 200 || status >= 300) {
        res.status(status).json({ error: extractUpstreamErrorMessage(data, status) });
        return;
      }
      res.status(status).json(data);
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? 'WeatherFlow station observation request timed out.'
          : 'Unable to reach WeatherFlow REST API.',
      });
    }
  });

  // WeatherFlow Device Historical Observations Proxy
  app.get('/api/weatherflow/observations/device/:deviceId', async (req, res) => {
    const token = extractToken(req);
    if (!token) {
      res.status(400).json({ error: 'Missing or invalid WeatherFlow Personal Access Token.' });
      return;
    }
    const deviceId = parsePositiveInt(req.params.deviceId);
    const timeStart = parsePositiveInt(req.query.time_start);
    const timeEnd = parsePositiveInt(req.query.time_end);
    if (!deviceId || !timeStart || !timeEnd || timeEnd <= timeStart) {
      res.status(400).json({ error: 'Invalid deviceId, time_start, or time_end parameters.' });
      return;
    }
    // Cap maximum window to 45 days for safety
    if (timeEnd - timeStart > 45 * 86400) {
      res.status(400).json({ error: 'Requested time window exceeds 45-day maximum.' });
      return;
    }
    try {
      const url =
        `${WEATHERFLOW_BASE}/observations/device/${deviceId}` +
        `?time_start=${timeStart}&time_end=${timeEnd}&token=${encodeURIComponent(token)}`;
      const { status, data } = await fetchJsonUpstream(url);
      if (status < 200 || status >= 300) {
        res.status(status).json({ error: extractUpstreamErrorMessage(data, status) });
        return;
      }
      res.status(status).json(data);
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? 'WeatherFlow device history request timed out.'
          : 'Unable to reach WeatherFlow REST API.',
      });
    }
  });

  // Open-Meteo Elevation API Proxy (for 17-point GPS Topographic Calibration)
  app.get('/api/elevation', async (req, res) => {
    const latitudes = parseCoordinateList(req.query.latitude, -90, 90);
    const longitudes = parseCoordinateList(req.query.longitude, -180, 180);
    if (!latitudes || !longitudes) {
      res.status(400).json({ error: 'Invalid latitude or longitude coordinates.' });
      return;
    }
    if (latitudes.split(',').length !== longitudes.split(',').length) {
      res.status(400).json({ error: 'Latitude and longitude arrays must have matching lengths.' });
      return;
    }
    try {
      const url = `${OPEN_METEO_ELEVATION_URL}?latitude=${encodeURIComponent(latitudes)}&longitude=${encodeURIComponent(longitudes)}`;
      const { status, data } = await fetchJsonUpstream(url);
      res.status(status).json(data);
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? 'Open-Meteo Elevation API timed out.'
          : 'Unable to reach Open-Meteo Elevation API.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tempest Wind server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Tempest Wind server:', err);
  process.exit(1);
});
