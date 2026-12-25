export type RaceType = 'FM' | 'HM';
export type IntensityLevel = 'steady' | 'balanced' | 'intense';
export type WeekTemplateRole = 'long' | 'quality1' | 'quality2' | 'easy' | 'rest';
export type PhaseKey = 'base' | 'build' | 'specific' | 'taper' | 'race';
export type WorkoutType = 'easy' | 'quality' | 'long' | 'race' | 'b-race';
export type TabId = 'run' | 'progress' | 'me' | 'settings';
export type MatrixMetric = 'load' | 'duration' | 'distance' | 'elevation';
export type ReviewType = 'weekly' | 'monthly' | 'yearly';

export interface PaceZones {
  z2: string;
  t: string;
  v: string;
  source: string;
  confidence?: 'high' | 'medium' | 'low';
  reason?: string;
}

export interface HRZones {
  z1: number | null;
  z2: number | null;
  z3: number | null;
  z4: number | null;
  z5: number | null;
  method: string;
}

export interface WellnessUpdatedDates {
  rhr?: string;
  hrv?: string;
  sleep?: string;
  sleepScoreDate?: string;
  sleepManualDate?: string;
  vo2max?: string;
}

export interface WellnessState {
  readiness: number | null;
  rhr: number | null;
  hrv: number | null;
  sleepHrs: number | null;
  sleepScore: number | null;
  acwr: number | null;
  ctl: number | null;
  ctlTrend: string;
  vo2max: number | null;
  ef: number | null;
  efDeltaPct: number | null;
  pm25: number | null;
  updatedDates: WellnessUpdatedDates;
}

export interface WellnessSeriesPoint {
  date: string;
  rhr: number | null;
  hrv: number | null;
  sleepHrs: number | null;
  sleepScore: number | null;
  ctl: number | null;
  atl: number | null;
  vo2max: number | null;
}

export interface EFSeriesPoint {
  date: string;
  ef: number;
}

export interface RunActivity {
  id: string | null;
  name?: string;
  type?: string;
  trainer?: boolean;
  isIndoor?: boolean;
  date: string;
  distKm: number;
  durationMin: number;
  elevM?: number;
  load?: number;
  avgHR?: number | null;
  avgPaceSec?: number;
  rpe?: number | null;
  feel?: number | null;
  hrZones?: number[] | null;
  decoupling?: number | null;
  avgCadence?: number | null;
  avgStride?: number | null;
  telemetry?: ActivityTelemetry | null;
}

export interface NonRunLoad {
  date: string;
  type: string;
  name: string;
  durationMin: number;
  load: number;
  rpe?: number | null;
  feel?: number | null;
}

export interface TelemetrySegment {
  kind: 'warmup' | 'work' | 'recovery' | 'cooldown';
  rawLabel: string;
  label: string;
  shortLabel: string;
  startSec: number;
  endSec: number;
  durSec: number;
  distKm: number | null;
  avgPaceSec: number | null;
  avgHR: number | null;
  startHR: number | null;
  endHR: number | null;
  maxHR: number | null;
  minHR: number | null;
  hrDelta: number | null;
  hrDeltaText: string;
  hrr60: number | null;
  avgCadence: number | null;
  avgStrideM: number | null;
  avgGctMs: number | null;
  avgVoCm: number | null;
}

export interface TelemetrySeriesPoint {
  t: number;
  hr: number | null;
  p: number | null;
  c: number | null;
}

export interface ActivityTelemetry {
  isIndoor: boolean;
  totalSec: number;
  t0: number;
  segments: TelemetrySegment[];
  series?: TelemetrySeriesPoint[];
  workDriftBpm: number | null;
  avgRecoveryDropBpm: number | null;
  hasGct: boolean;
  hasVo: boolean;
  hasStride: boolean;
  hasCadence: boolean;
  csvHeaders: string[];
}

export interface AICacheEntry {
  text: string;
  model?: string;
  ts?: string;
  actId?: string | null;
  mode?: 'tm' | 'out';
  date?: string;
}

export interface ActivityArchiveEntry {
  id: string;
  date: string;
  workoutTitle: string;
  activity: RunActivity;
  telemetry: ActivityTelemetry | null;
  aiPostCache: AICacheEntry | null;
  postFeedback: string;
  updatedAt: string;
}

export interface WorkoutStep {
  kind: 'warmup' | 'cooldown' | 'main' | 'interval' | 'float' | 'strides' | 'prog';
  label?: string;
  duration?: string;
  icuDur?: string;
  stepTitle?: string;
  progIdx?: number;
  pctMP?: number;
  repeat?: number;
  workDur?: string;
  restDur?: string;
  restPaceSec?: number;
  paceSec?: number;
  note?: string;
}

export interface WorkoutSnapshot {
  date?: string;
  day?: string;
  title?: string;
  type?: WorkoutType;
  durationMin: number;
  distKm: number;
  paceSec?: number;
  pace?: string;
  steps: WorkoutStep[];
}

export interface ChatWorkoutProposal {
  id: string;
  status: 'pending' | 'accepted' | 'dismissed';
  wIdx: number;
  workoutId: string;
  origDate: string;
  changeType: string;
  intro: string;
  orig: {
    date: string;
    day: string;
    title: string;
    type: WorkoutType;
    durationMin: number;
    distKm: number;
    paceSec: number;
    steps: WorkoutStep[];
  };
  next: {
    date: string;
    day: string;
    title: string;
    type: WorkoutType;
    durationMin: number;
    distKm: number;
    paceSec: number;
    steps: WorkoutStep[];
    removeWorkout: boolean;
  };
}

export interface CustomWorkoutLocation {
  name: string;
  lat: number;
  lon: number;
}

export interface WorkoutItem {
  id: string;
  uid?: string;
  date: string;
  day: string;
  role?: string;
  title: string;
  type: WorkoutType;
  durationMin: number;
  distKm: number;
  qualityWorkMin: number;
  pace: string;
  paceSec: number;
  elevM?: number;
  priority?: boolean;
  priorityLabel?: string;
  featured?: boolean;
  completed?: boolean;
  lead?: string;
  desc?: string;
  steps: WorkoutStep[];
  treadmillMode?: boolean;
  customLoc?: CustomWorkoutLocation;
  realActivity?: RunActivity;
  aiPreCache?: AICacheEntry;
  aiPostCache?: AICacheEntry;
  postFeedback?: string;
  fb?: 'up' | 'down' | 'calibrated';
  proposalAccepted?: boolean;
  proposalDismissed?: boolean;
  autoCoachNote?: string;
  originalSnapshot?: WorkoutSnapshot;
  pendingChatProposal?: ChatWorkoutProposal;
}

export interface TrainingWeek {
  weekNum: number;
  startDate: string;
  phaseKey: PhaseKey;
  latePhase?: boolean;
  blockLabel?: string;
  isDeload?: boolean;
  isPostDeloadRebound?: boolean;
  isResidualNew?: boolean;
  hasBRace?: boolean;
  hasBRaceRecovery?: boolean;
  isBlockBridge?: boolean;
  isPeak?: boolean;
  hasMixedFreeze?: boolean;
  subtitle: string;
  plannedKm: number;
  plannedMin: number;
  totalKm: number;
  totalMin: number;
  actualKm: number;
  restOverrideCount?: number;
  workouts: WorkoutItem[];
}

export interface PastPlanEntry {
  id: string;
  status: 'completed' | 'cancelled';
  raceType: RaceType;
  raceName: string;
  raceDate: string;
  createdAt: string;
  archivedAt: string;
  intensity: IntensityLevel;
  tier: number;
  predMin: number;
  doneCount: number;
  totalCount: number;
  weeks: TrainingWeek[];
}

export interface ShoeItem {
  name: string;
  km: number;
  tags: string[];
}

export interface ReviewCacheEntry {
  text: string;
  createdAt: string;
  model?: string;
  sourceNote?: string;
}

export interface ChatMessage {
  role: 'ai' | 'user';
  text: string;
  thinking?: boolean;
  proposal?: ChatWorkoutProposal | null;
}

export interface AIStylePrefs {
  tags: string[];
  notes: string[];
}

export interface PaceTrace {
  totalRuns: number;
  outdoorRuns: number;
  usedIndoorFallback: boolean;
  chosenTier: string | null;
  reason: string;
}

export interface PlanTrace {
  todayIso: string;
  targetDate: string | null;
  raceErr: string | null;
  diffDays: number;
  totalWeeks: number;
  raceWeekIdx: number;
  raceDayMonIdx: number;
}

export interface SyncTrace {
  totalRuns: number;
  outdoorRuns: number;
  lthr: number | null;
  hasThresholdPace: boolean;
  paceSource: string;
  endpoints?: string;
}

export interface ModelAttempt {
  model: string;
  status: number | string;
  msg?: string;
}

export interface AppState {
  userName: string;
  age: string;
  sex: '' | 'M' | 'F';
  maxHR: string;
  raceType: RaceType;
  raceName: string;
  raceDate: string;
  goalTime: string;
  bRace: string;
  bRaceDate: string;
  bRaceDist: string;
  intensity: IntensityLevel;
  daysPerWeek: number;
  initMileage: string;
  initLongRun: string;
  deloadCycle: number;
  longCapMin: number;
  lastSettlementLog: string;
  lastSettledWeekKey: string;
  lastPaceUpgradeDate: string;
  planCapacityWarning: string;
  paceSyncNotice?: string;
  runDays: string[];
  weekTemplate: WeekTemplateRole[];
  onboardingDone: boolean;
  pastPlans: PastPlanEntry[];
  activityArchive: Record<string, ActivityArchiveEntry>;
  fetchedRanges: Record<string, string>;
  restOverrideDates: string[];
  ghToken: string;
  ghGistId: string;
  cloudBaseRev: number;
  cloudDirty: boolean;
  cloudLastSync: string;
  cloudLastError: string;
  localUpdatedAt: string;
  birthdate: string;
  heightCm: string;
  weightKg: string;
  locName: string;
  runHour: string;
  lat: number;
  lon: number;
  autoGpsToday: boolean;
  prefGelCarbG: number;
  aiStylePrefs: AIStylePrefs;
  lastIcuSyncMs: number;
  planDirty: boolean;
  shoes: ShoeItem[];
  efSeries: EFSeriesPoint[];
  paces: PaceZones;
  hrz: HRZones;
  wellness: WellnessState;
  wellnessSeries: WellnessSeriesPoint[];
  activities: RunActivity[];
  recentNonRunLoads: NonRunLoad[];
  icuId: string;
  icuKey: string;
  geminiKey: string;
  geminiModel: string;
  geminiPreferredModel: string;
  geminiKeyFp: string;
  lastModelAttempts: ModelAttempt[];
  diag: {
    paceTrace: PaceTrace | null;
    planTrace: PlanTrace | null;
    syncTrace: SyncTrace | null;
  };
  lastSync: string;
  lastSyncError: string;
  streak: number;
  totalDistKm: number;
  planCreatedAt: string;
  planTier: number;
  proposalDismissed: boolean;
  selectedWeekIdx: number;
  currentWeekIdx: number;
  weeks: TrainingWeek[];
  reviews: Record<string, ReviewCacheEntry>;
  chat: ChatMessage[];
}

export interface EnvData {
  temp: number | null;
  hum: number | null;
  pm25: number | null;
  sleepScore: number | null;
  sleepHrs: number | null;
  treadmillMode: boolean;
  sourceTime: string;
  locLabel: string;
  locSource: 'gps' | 'custom' | 'home';
  isToday: boolean;
  adjSec: number;
  advice: string[];
}

export interface DailyProposal {
  intro: string;
  changeType: string;
  orig: { durationMin: number; distKm: number; paceSec: number };
  next: { durationMin: number; distKm: number; paceSec: number; steps: WorkoutStep[] };
  changed: { dur: boolean; dist: boolean; pace: boolean };
}

export interface CloudBundle {
  gistId: string;
  core: {
    schema: string;
    appVersion?: string;
    rev: number;
    updatedAt: string;
    deviceName?: string;
    icuId?: string;
    profile?: Record<string, unknown>;
    aiStylePrefs?: AIStylePrefs;
    wellnessSnapshot?: Record<string, unknown>;
    paces?: PaceZones;
    hrz?: HRZones;
    plan?: Record<string, unknown>;
    shoes?: ShoeItem[];
  };
  activityArchive: Record<string, ActivityArchiveEntry>;
  reviews: Record<string, ReviewCacheEntry>;
  pastPlans: PastPlanEntry[];
}

export interface IntensityParams {
  label: string;
  slope: number;
  deloadCycle: number;
  durScale: number;
  lrStep: number;
  longCapMinFM: number;
  longCapMinHM: number;
  longKmCapFM: number;
  longKmCapHM: number;
  qCapMin: number;
  easyMinMin: number;
  easyMaxMin: number;
  ltCapMin: number;
  ltCapKm: number;
  ltPct: number;
  ctCapMin: number;
  ctCapKm: number;
  ctPct: number;
  stCapMin: number;
  stCapKm: number;
  stPct: number;
  maCapMin: number;
  maCapKm: number;
  maPct: number;
  miCapMin: number;
  miCapKm: number;
  miPct: number;
  lrMpTimeCap: number;
  lrMpKmCap: number;
  lrSubtCap: number;
  lrProgCap: number;
  peakFloorMult: number;
  wkGain: number;
  maxGain: number;
}

export interface DerivedRacePrediction {
  durMin: number;
  baseMin: number;
  currentMpSec: number;
  paceSec: number;
  pace: string;
  gainPct: number;
  effWeeks: number;
  isMultiBlock: boolean;
  totalWeeks: number;
}

export interface PlanPaceSet {
  mpSec: number;
  goalMpSec: number;
  subTSec: number;
  subTSpecSec: number;
  tSec: number;
  vo2Sec: number;
  floatLooseSec: number;
  floatStdSec: number;
  floatTightSec: number;
  floatSec: number;
  easySec: number;
  recSec: number;
}
