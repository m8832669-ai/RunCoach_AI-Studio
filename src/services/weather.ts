import type { AppState, EnvData, WorkoutItem } from '../types';
import { TEMP_GPS_CACHE_KEY } from '../core/constants';
import { todayStr } from '../core/dates';
import { fetchWithTimeout } from './gemini';

export interface CityCandidate {
  name: string;
  admin1?: string;
  country?: string;
  lat: number;
  lon: number;
}

export async function reverseGeocodeName(lat: number, lon: number): Promise<string> {
  try {
    const res = await fetchWithTimeout(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=zh-TW`,
      {},
      6000
    );
    if (!res.ok) return `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
    const d = (await res.json()) as { address?: Record<string, string> };
    const a = d.address || {};
    return a.city || a.town || a.county || a.suburb || a.state || `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  } catch {
    return `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  }
}

export async function getTempTodayGpsLocation(forceFresh = false): Promise<{ name: string; lat: number; lon: number } | null> {
  if (!forceFresh) {
    try {
      const raw = localStorage.getItem(TEMP_GPS_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as { name: string; lat: number; lon: number; ts: number; date: string };
        if (cached.date === todayStr() && Date.now() - cached.ts < 3 * 3600000) {
          return { name: cached.name, lat: cached.lat, lon: cached.lon };
        }
      }
    } catch {
      // ignore
    }
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = +pos.coords.latitude.toFixed(4);
        const lon = +pos.coords.longitude.toFixed(4);
        const name = await reverseGeocodeName(lat, lon);
        try {
          localStorage.setItem(TEMP_GPS_CACHE_KEY, JSON.stringify({ name, lat, lon, ts: Date.now(), date: todayStr() }));
        } catch {
          // ignore
        }
        resolve({ name, lat, lon });
      },
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 600000 }
    );
  });
}

export async function searchCitiesOpenMeteo(query: string): Promise<CityCandidate[]> {
  const q = query.trim();
  if (!q) return [];
  const res = await fetchWithTimeout(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=zh&format=json`,
    {},
    7000
  );
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: Array<{ name: string; admin1?: string; country?: string; latitude: number; longitude: number }>;
  };
  return (data.results || []).map((r) => ({
    name: r.name,
    admin1: r.admin1,
    country: r.country,
    lat: +r.latitude.toFixed(4),
    lon: +r.longitude.toFixed(4),
  }));
}

export async function resolveWorkoutLocation(st: AppState, wo: WorkoutItem): Promise<{ name: string; lat: number; lon: number; source: 'gps' | 'custom' | 'home' }> {
  if (wo.customLoc) {
    return { ...wo.customLoc, source: 'custom' };
  }
  if (wo.date === todayStr() && st.autoGpsToday) {
    const gps = await getTempTodayGpsLocation(false);
    if (gps) return { ...gps, source: 'gps' };
  }
  return { name: st.locName || 'Taipei', lat: st.lat || 25.033, lon: st.lon || 121.5654, source: 'home' };
}

export async function fetchEnvAndSleep(args: {
  dateStr: string;
  runHour: string;
  sleepScore: number | null;
  sleepHrs: number | null;
  treadmillMode: boolean;
  locObj: { name: string; lat: number; lon: number; source: 'gps' | 'custom' | 'home' };
}): Promise<EnvData> {
  const { dateStr, runHour, sleepScore, sleepHrs, treadmillMode, locObj } = args;
  const isToday = dateStr === todayStr();
  let temp: number | null = null;
  let hum: number | null = null;
  let pm25: number | null = null;

  if (!treadmillMode) {
    try {
      const hrIdx = Math.max(0, Math.min(23, Number(runHour) || 6));
      const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${locObj.lat}&longitude=${locObj.lon}&hourly=temperature_2m,relative_humidity_2m&timezone=auto&start_date=${dateStr}&end_date=${dateStr}`;
      const wRes = await fetchWithTimeout(weatherUrl, {}, 7000);
      if (wRes.ok) {
        const w = (await wRes.json()) as { hourly?: { temperature_2m?: number[]; relative_humidity_2m?: number[] } };
        if (w.hourly?.temperature_2m?.[hrIdx] != null) temp = Math.round(w.hourly.temperature_2m[hrIdx]);
        if (w.hourly?.relative_humidity_2m?.[hrIdx] != null) hum = Math.round(w.hourly.relative_humidity_2m[hrIdx]);
      }
      const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${locObj.lat}&longitude=${locObj.lon}&hourly=pm2_5&timezone=auto&start_date=${dateStr}&end_date=${dateStr}`;
      const aRes = await fetchWithTimeout(aqUrl, {}, 6000);
      if (aRes.ok) {
        const a = (await aRes.json()) as { hourly?: { pm2_5?: number[] } };
        if (a.hourly?.pm2_5?.[hrIdx] != null) pm25 = Math.round(a.hourly.pm2_5[hrIdx]);
      }
    } catch {
      // network offline or date out of forecast window
    }
  }

  let adjSec = 0;
  const advice: string[] = [];
  if (!treadmillMode) {
    if (temp != null && temp >= 29) {
      adjSec += 12;
      advice.push('酷熱環境：配速建議放慢 10–15s/km，嚴格補水與補鈉');
    } else if (temp != null && temp >= 25) {
      adjSec += 6;
      advice.push('偏悶熱：建議略降速並留意後半段心率漂移');
    }
    if (hum != null && hum >= 82) {
      adjSec += 5;
      advice.push('高濕度散熱受阻：依體感心率而非死守配速');
    }
    if (pm25 != null && pm25 >= 55) {
      adjSec += 8;
      advice.push('空氣品質不佳：可改室內跑步機或縮短高強度段');
    } else if (pm25 != null && pm25 >= 35) {
      advice.push('PM2.5 普通偏高：敏感族群請留意呼吸負荷');
    }
  } else {
    advice.push('跑步機模式：建議設定 1% 坡度模擬平路風阻，並加強室內散熱與補水');
  }

  return {
    temp,
    hum,
    pm25,
    sleepScore,
    sleepHrs,
    treadmillMode,
    sourceTime: `${dateStr} ${String(runHour || '06').padStart(2, '0')}:00`,
    locLabel: locObj.name,
    locSource: locObj.source,
    isToday,
    adjSec: Math.min(20, adjSec),
    advice,
  };
}
