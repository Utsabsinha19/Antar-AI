import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from 'react';

export type AnalysisStatus = 'idle' | 'running' | 'stopped';
export type InsightType = 'success' | 'warning' | 'critical' | 'info';

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SensorSample {
  faceDetected: boolean | null;
  faceBox?: FaceBox;
  videoWidth?: number;
  videoHeight?: number;
  audioEnergy: number;
  tabVisible: boolean;
  detectorAvailable: boolean;
  capturedAt: number;
}

export interface TimeSeriesPoint {
  time: string;
  attention: number;
  focus: number;
  voice: number;
  engagement: number;
}

export interface LiveMetrics {
  attention: number;
  focus: number;
  voice: number;
  engagement: number;
  facePresence: number;
  framing: number;
  stability: number;
  confidence: number;
  detectorAvailable: boolean;
  sampleCount: number;
  capturedAt: number | null;
}

export interface CompletedSession {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  averageEngagement: number;
  averageAttention: number;
  averageFocus: number;
  averageVoice: number;
  sampleCount: number;
}

export interface AnalysisInsight {
  id: string;
  type: InsightType;
  title: string;
  description: string;
  value?: number;
}

interface AnalysisState {
  status: AnalysisStatus;
  sessionId: string;
  startedAt: number | null;
  elapsedSeconds: number;
  metrics: LiveMetrics;
  timeline: TimeSeriesPoint[];
  completedSessions: CompletedSession[];
  insights: AnalysisInsight[];
  recommendations: AnalysisInsight[];
  startSession: () => void;
  stopSession: () => void;
  resetSession: () => void;
  ingestSample: (sample: SensorSample) => void;
}

const defaultMetrics: LiveMetrics = {
  attention: 0,
  focus: 0,
  voice: 0,
  engagement: 0,
  facePresence: 0,
  framing: 0,
  stability: 100,
  confidence: 0,
  detectorAvailable: false,
  sampleCount: 0,
  capturedAt: null,
};

const AnalysisContext = createContext<AnalysisState | null>(null);

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value));

const formatDuration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${secs.toString().padStart(2, '0')}`;
};

const average = (items: TimeSeriesPoint[], key: keyof Pick<TimeSeriesPoint, 'attention' | 'focus' | 'voice' | 'engagement'>) => {
  if (!items.length) return 0;
  return items.reduce((sum, item) => sum + item[key], 0) / items.length;
};

function buildSessionId() {
  return `session-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`;
}

function calculateMetrics(sample: SensorSample, previous: LiveMetrics): LiveMetrics {
  const facePresence = sample.faceDetected === null ? 0 : sample.faceDetected ? 100 : 0;
  const visibleScore = sample.tabVisible ? 100 : 20;
  let framing = sample.faceDetected ? 75 : 0;

  if (sample.faceBox && sample.videoWidth && sample.videoHeight) {
    const centerX = sample.faceBox.x + sample.faceBox.width / 2;
    const centerY = sample.faceBox.y + sample.faceBox.height / 2;
    const xScore = 100 - Math.abs(centerX / sample.videoWidth - 0.5) * 200;
    const yScore = 100 - Math.abs(centerY / sample.videoHeight - 0.45) * 180;
    const faceArea = (sample.faceBox.width * sample.faceBox.height) / (sample.videoWidth * sample.videoHeight);
    const sizeScore = 100 - Math.abs(faceArea - 0.18) * 260;
    framing = clamp(xScore * 0.4 + yScore * 0.3 + sizeScore * 0.3);
  }

  const attention = clamp(facePresence * 0.45 + framing * 0.35 + visibleScore * 0.2);
  const stability = previous.sampleCount === 0
    ? 100
    : clamp(100 - Math.abs(attention - previous.attention) * 1.6);
  const voice = clamp(sample.audioEnergy);
  const focus = clamp(attention * 0.55 + stability * 0.3 + (100 - Math.abs(voice - 35)) * 0.15);
  const engagement = clamp(attention * 0.45 + focus * 0.35 + voice * 0.2);
  const confidence = clamp(
    (sample.detectorAvailable ? 35 : 10) +
    (sample.faceDetected === true ? 35 : 0) +
    (sample.audioEnergy > 2 ? 20 : 0) +
    (sample.tabVisible ? 10 : 0),
  );

  return {
    attention,
    focus,
    voice,
    engagement,
    facePresence,
    framing,
    stability,
    confidence,
    detectorAvailable: sample.detectorAvailable,
    sampleCount: previous.sampleCount + 1,
    capturedAt: sample.capturedAt,
  };
}

function buildInsights(metrics: LiveMetrics, elapsedSeconds: number): AnalysisInsight[] {
  if (!metrics.sampleCount) {
    return [{
      id: 'waiting-for-samples',
      type: 'info',
      title: 'Waiting for real input',
      description: 'Start analysis and allow camera or microphone access to generate live feedback.',
    }];
  }

  const insights: AnalysisInsight[] = [];

  if (!metrics.detectorAvailable) {
    insights.push({
      id: 'face-detector-unavailable',
      type: 'warning',
      title: 'Face detection unavailable',
      description: 'This browser does not expose native face detection, so attention uses camera state, audio, and tab visibility only.',
    });
  }

  if (metrics.attention < 45) {
    insights.push({
      id: 'low-attention',
      type: 'critical',
      title: 'Low visual attention',
      description: 'The camera signal suggests the participant is not consistently framed or visible.',
      value: metrics.attention,
    });
  } else if (metrics.attention >= 75) {
    insights.push({
      id: 'strong-attention',
      type: 'success',
      title: 'Strong visual attention',
      description: 'Face presence, framing, and active-tab signals are supporting a strong attention score.',
      value: metrics.attention,
    });
  }

  if (metrics.voice < 8 && elapsedSeconds > 20) {
    insights.push({
      id: 'low-voice',
      type: 'warning',
      title: 'Low voice activity',
      description: 'Microphone energy is low, so interaction may be passive or the microphone may be muted.',
      value: metrics.voice,
    });
  }

  if (metrics.stability < 55) {
    insights.push({
      id: 'unstable-focus',
      type: 'warning',
      title: 'Unstable focus pattern',
      description: 'Recent attention changes are large. Improve camera framing or reduce interruptions.',
      value: metrics.stability,
    });
  }

  return insights.slice(0, 5);
}

function buildRecommendations(metrics: LiveMetrics): AnalysisInsight[] {
  if (!metrics.sampleCount) {
    return [{
      id: 'start-session',
      type: 'info',
      title: 'Begin live analysis',
      description: 'Open the webcam panel and start analysis to collect real-time engagement samples.',
    }];
  }

  const recommendations: AnalysisInsight[] = [];

  if (metrics.framing < 65) {
    recommendations.push({
      id: 'improve-framing',
      type: 'warning',
      title: 'Improve camera framing',
      description: 'Center the face and keep shoulders in frame to improve attention confidence.',
      value: metrics.framing,
    });
  }

  if (metrics.voice < 12) {
    recommendations.push({
      id: 'check-microphone',
      type: 'warning',
      title: 'Check microphone signal',
      description: 'Use a working microphone or speak closer to it if the session depends on voice interaction.',
      value: metrics.voice,
    });
  }

  if (metrics.engagement >= 80) {
    recommendations.push({
      id: 'maintain-conditions',
      type: 'success',
      title: 'Maintain current setup',
      description: 'Current framing, focus stability, and interaction signals are producing a strong engagement score.',
      value: metrics.engagement,
    });
  }

  recommendations.push({
    id: 'formula',
    type: 'info',
    title: 'Scoring formula',
    description: 'Engagement = 45% attention + 35% focus stability + 20% voice interaction.',
    value: metrics.engagement,
  });

  return recommendations.slice(0, 5);
}

export function AnalysisProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AnalysisStatus>('idle');
  const [sessionId, setSessionId] = useState(buildSessionId);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [metrics, setMetrics] = useState<LiveMetrics>(defaultMetrics);
  const [timeline, setTimeline] = useState<TimeSeriesPoint[]>([]);
  const [completedSessions, setCompletedSessions] = useState<CompletedSession[]>(() => {
    try {
      return JSON.parse(
        localStorage.getItem('antar-ai.sessions') ||
        localStorage.getItem('neurolens.sessions') ||
        '[]',
      ) as CompletedSession[];
    } catch {
      return [];
    }
  });

  const persistSessions = useCallback((sessions: CompletedSession[]) => {
    setCompletedSessions(sessions);
    localStorage.setItem('antar-ai.sessions', JSON.stringify(sessions));
  }, []);

  const startSession = useCallback(() => {
    setStatus('running');
    setSessionId(buildSessionId());
    setStartedAt(Date.now());
    setElapsedSeconds(0);
    setMetrics(defaultMetrics);
    setTimeline([]);
  }, []);

  const stopSession = useCallback(() => {
    setStatus('stopped');
    setStartedAt(currentStartedAt => {
      if (currentStartedAt && timeline.length) {
        const endedAt = Date.now();
        const completed: CompletedSession = {
          id: sessionId,
          startedAt: new Date(currentStartedAt).toISOString(),
          endedAt: new Date(endedAt).toISOString(),
          durationSeconds: Math.max(1, Math.round((endedAt - currentStartedAt) / 1000)),
          averageEngagement: average(timeline, 'engagement'),
          averageAttention: average(timeline, 'attention'),
          averageFocus: average(timeline, 'focus'),
          averageVoice: average(timeline, 'voice'),
          sampleCount: timeline.length,
        };
        persistSessions([completed, ...completedSessions].slice(0, 20));
      }
      return currentStartedAt;
    });
  }, [completedSessions, persistSessions, sessionId, timeline]);

  const resetSession = useCallback(() => {
    setStatus('idle');
    setSessionId(buildSessionId());
    setStartedAt(null);
    setElapsedSeconds(0);
    setMetrics(defaultMetrics);
    setTimeline([]);
  }, []);

  const ingestSample = useCallback((sample: SensorSample) => {
    setStartedAt(currentStartedAt => {
      const effectiveStartedAt = currentStartedAt || sample.capturedAt;
      const elapsed = Math.max(0, Math.round((sample.capturedAt - effectiveStartedAt) / 1000));
      setElapsedSeconds(elapsed);
      setMetrics(previous => {
        const next = calculateMetrics(sample, previous);
        setTimeline(current => {
          const point: TimeSeriesPoint = {
            time: formatDuration(elapsed),
            attention: next.attention,
            focus: next.focus,
            voice: next.voice,
            engagement: next.engagement,
          };
          return [...current, point].slice(-120);
        });
        return next;
      });
      return effectiveStartedAt;
    });
    setStatus('running');
  }, []);

  const insights = useMemo(() => buildInsights(metrics, elapsedSeconds), [elapsedSeconds, metrics]);
  const recommendations = useMemo(() => buildRecommendations(metrics), [metrics]);

  const value = useMemo<AnalysisState>(() => ({
    status,
    sessionId,
    startedAt,
    elapsedSeconds,
    metrics,
    timeline,
    completedSessions,
    insights,
    recommendations,
    startSession,
    stopSession,
    resetSession,
    ingestSample,
  }), [
    completedSessions,
    elapsedSeconds,
    ingestSample,
    insights,
    metrics,
    recommendations,
    resetSession,
    sessionId,
    startSession,
    startedAt,
    status,
    stopSession,
    timeline,
  ]);

  return <AnalysisContext.Provider value={value}>{children}</AnalysisContext.Provider>;
}

export function useAnalysis() {
  const ctx = useContext(AnalysisContext);
  if (!ctx) throw new Error('useAnalysis must be inside AnalysisProvider');
  return ctx;
}
