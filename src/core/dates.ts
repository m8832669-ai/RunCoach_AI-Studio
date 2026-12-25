export function parseISODateSafe(str: unknown): Date | null {
  if (typeof str !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

export function fmtDate(d: Date | string): string {
  const dt = d instanceof Date ? d : parseISODateSafe(d) || new Date(`${d}T00:00:00`);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function todayStr(): string {
  return fmtDate(new Date());
}

export function validateFutureRaceDate(
  dateStr: string,
  todayIso: string = todayStr()
): { ok: true; date: string; dt: Date } | { ok: false; code: 'EMPTY' | 'INVALID' | 'PAST'; msg: string } {
  if (!dateStr || !String(dateStr).trim()) {
    return { ok: false, code: 'EMPTY', msg: '請先選擇比賽日期' };
  }
  const dt = parseISODateSafe(dateStr);
  if (!dt) {
    return { ok: false, code: 'INVALID', msg: `比賽日期格式無效 (${dateStr})` };
  }
  const todayDt = parseISODateSafe(todayIso);
  if (todayDt && dt < todayDt) {
    const nextYr = todayDt.getFullYear() + 1;
    return {
      ok: false,
      code: 'PAST',
      msg: `比賽日期 (${dateStr}) 早於今天，請確認年份（例如 ${nextYr}-${dateStr.slice(5)}）`,
    };
  }
  return { ok: true, date: dateStr, dt };
}

export function addDays(dateStr: string, days: number): string {
  const d = parseISODateSafe(dateStr) || new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return fmtDate(d);
}

export function getMondayOfWeek(dateStr: string): string {
  const d = parseISODateSafe(dateStr) || new Date(`${dateStr}T00:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return fmtDate(d);
}

export function fmtPace(secPerKm: number | null | undefined): string {
  if (!secPerKm || !Number.isFinite(secPerKm) || secPerKm < 150 || secPerKm > 900) return '';
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  if (s === 60) return `${m + 1}:00`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function parsePaceToSec(str: string | null | undefined): number | null {
  if (!str) return null;
  const parts = String(str).trim().split(':');
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s) && m > 0 && s >= 0 && s < 60) {
      return m * 60 + s;
    }
  }
  return null;
}

export function fmtDur(min: number | null | undefined): string {
  if (!min || min <= 0) return '--';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h === 0 ? `${m}分` : `${h}h${m ? String(m).padStart(2, '0') : ''}`;
}

export function fmtHM(min: number | null | undefined): string {
  const m = Math.max(0, Math.round(min || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}:${String(rem).padStart(2, '0')}` : `${rem}m`;
}

export function fmtSecMMSS(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '--';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function fmtSleep(hrs: number | null | undefined): string {
  if (hrs == null || !Number.isFinite(hrs)) return '--';
  const h = Math.floor(hrs);
  const m = Math.round((hrs - h) * 60);
  if (m === 60) return `${h + 1}h00m`;
  return `${h}h${String(m).padStart(2, '0')}m`;
}

export function fmtTreadmillSpeed(secPerKm: number | null | undefined): string {
  if (!secPerKm || !Number.isFinite(secPerKm) || secPerKm < 120 || secPerKm > 900) return '--';
  return `${(3600 / secPerKm).toFixed(1)} km/h`;
}

export function fmtSpeedByMode(paceSec: number | null | undefined, isTm: boolean, withSub = true): string {
  if (!paceSec || !Number.isFinite(paceSec)) return '--';
  if (isTm) {
    return `${fmtTreadmillSpeed(paceSec)}${withSub ? ` (${fmtPace(paceSec)})` : ''}`;
  }
  return `${fmtPace(paceSec)}/km`;
}

export function daysUntil(dateStr: string | null | undefined, todayIso: string = todayStr()): number | null {
  if (!dateStr) return null;
  const now = parseISODateSafe(todayIso) || new Date();
  now.setHours(0, 0, 0, 0);
  const target = parseISODateSafe(dateStr);
  if (!target) return null;
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / 86400000));
}

export function getISOWeekKey(dateStr: string): string {
  const d = parseISODateSafe(dateStr) || new Date(`${dateStr}T00:00:00`);
  const dayNum = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dayNum + 3);
  const firstThu = new Date(d.getFullYear(), 0, 4);
  const wk = 1 + Math.round(((d.getTime() - firstThu.getTime()) / 86400000 - 3 + ((firstThu.getDay() + 6) % 7)) / 7);
  return `${d.getFullYear()}-W${String(wk).padStart(2, '0')}`;
}

export function getISOWeekBounds(weekKeyOrDate: string): { start: string; end: string } {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(weekKeyOrDate || '').trim());
  if (m) {
    const year = Number(m[1]);
    const wk = Number(m[2]);
    const jan4 = new Date(year, 0, 4);
    const jan4MonOffset = (jan4.getDay() + 6) % 7;
    const wk1Mon = new Date(year, 0, 4 - jan4MonOffset);
    wk1Mon.setDate(wk1Mon.getDate() + (wk - 1) * 7);
    const start = fmtDate(wk1Mon);
    return { start, end: addDays(start, 6) };
  }
  const start = getMondayOfWeek(weekKeyOrDate || todayStr());
  return { start, end: addDays(start, 6) };
}

export function fmtWeekDateRange(startDate: string): string {
  if (!startDate) return '';
  const endDate = addDays(startDate, 6);
  const s = parseISODateSafe(startDate);
  const e = parseISODateSafe(endDate);
  if (!s || !e) return startDate;
  const fmt = (dt: Date) => `${dt.getMonth() + 1}/${dt.getDate()}`;
  return `${fmt(s)}–${fmt(e)}`;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
}

/** 計算距離下一個週日 18:00（本地時間）的剩餘時間 */
export function getNextSunday1800Countdown(now: Date = new Date()): CountdownParts {
  const target = new Date(now.getTime());
  const day = target.getDay(); // 0 = Sun
  const daysAhead = (7 - day) % 7;
  target.setDate(target.getDate() + daysAhead);
  target.setHours(18, 0, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 7);
  }
  const totalMs = Math.max(0, target.getTime() - now.getTime());
  const totalSec = Math.floor(totalMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { days, hours, minutes, seconds, totalMs };
}
