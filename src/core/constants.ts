export const STORAGE_KEY = 'runcoach_v9';
export const AUTH_BACKUP_KEY = 'rc_auth_backup_v15';
export const LOCAL_SECRETS_KEY = 'rc_local_secrets';
export const TEMP_GPS_CACHE_KEY = 'rc_temp_gps_v14';
export const APP_VERSION = 'v16.0';
export const GIST_DESC_MARKER = 'RunCoach Sync';
export const ICON_PATH = './assets/aistudio/Icon_60a4b231.JPEG';

export const WEEK_DAYS_MON = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'] as const;

export const LR_SHARE_CAPS_BY_DAYS: Record<number, number> = {
  2: 0.55,
  3: 0.44,
  4: 0.40,
  5: 0.33,
  6: 0.30,
  7: 0.26,
};

export const AI_STYLE_QUICK_TAGS = [
  '太囉嗦，再精簡',
  '建議太保守',
  '語氣太嚴格',
  '少複述已知數據',
  '沒抓到重點',
] as const;

export const SHOE_CATEGORIES = [
  '恢復與輕鬆跑',
  '純有氧長跑',
  '品質長跑',
  '速度與門檻品質',
  '比賽日',
] as const;

export const LEGACY_SHOE_TAG_TO_CAT: Record<string, string> = {
  有氧輕鬆跑: '恢復與輕鬆跑',
  恢復跑: '恢復與輕鬆跑',
  週末長跑: '純有氧長跑',
  減量期中長跑: '純有氧長跑',
  長距離混合馬配: '品質長跑',
  漸進加速跑: '速度與門檻品質',
  'Sub-Threshold': '速度與門檻品質',
  巡航間歇: '速度與門檻品質',
  乳酸門檻節奏跑: '速度與門檻品質',
  VO2max: '速度與門檻品質',
  馬配間歇: '速度與門檻品質',
  馬拉松配速適應: '速度與門檻品質',
  乳酸清除: '速度與門檻品質',
  'B 級賽事': '比賽日',
  比賽日: '比賽日',
};

export const GEMINI_DEFAULT_CANDIDATES = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-helium',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
] as const;

export const LOCAL_SECRET_FIELDS = [
  'ghToken',
  'ghGistId',
  'icuId',
  'icuKey',
  'geminiKey',
  'geminiPreferredModel',
] as const;

export const AI_CHAT_ALLOWED_ACTIONS = new Set([
  'relax_pace',
  'reduce_volume',
  'downgrade_to_easy',
  'convert_to_rest',
  'shift_to_rest_day',
]);

export const RUN_HOURS = ['05', '06', '07', '08', '16', '17', '18', '19', '20'] as const;

export const WT_ROLE_META: Record<string, { title: string; sub: string }> = {
  long: { title: '長跑日', sub: '長距離耐力核心日（品質長跑佔第 1 席）' },
  quality1: { title: '主品質日', sub: '門檻／間歇核心強度課（第 2 席）' },
  quality2: { title: '次品質日（彈性）', sub: '遇品質長跑或單堂配額週自動降階' },
  easy: { title: '輕鬆／恢復日', sub: '有氧底盤（長跑隔日優先排恢復跑）' },
};
