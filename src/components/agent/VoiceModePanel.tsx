import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Hand,
  Mic,
  MicOff,
  PhoneOff,
  Volume2,
} from 'lucide-react';
import { auth } from '../../firebase';
import {
  LANGUAGE_OPTIONS,
  VOICE_OPTIONS,
  type AgentLanguageCode,
  type AgentProfile,
  type AgentVoiceName,
} from '../../types/agent';

type VoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'speaking';

export interface VoiceTranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestampMs: number;
}

interface VoiceModePanelProps {
  profile: AgentProfile;
  activeProjectId: string | null;
  onSaveTranscript: (entries: VoiceTranscriptEntry[]) => Promise<void>;
  onSwitchToChat: () => void;
}

function downsampleTo16k(
  float32: Float32Array,
  sourceRate: number
): Float32Array {
  if (!sourceRate || sourceRate <= 16000) return float32;
  const ratio = sourceRate / 16000;
  const targetLen = Math.max(1, Math.floor(float32.length / ratio));
  const output = new Float32Array(targetLen);
  let offsetBuffer = 0;
  for (let i = 0; i < targetLen; i++) {
    const nextOffsetBuffer = Math.min(
      float32.length,
      Math.round((i + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer; j++) {
      accum += float32[j];
      count++;
    }
    output[i] = count > 0 ? accum / count : (float32[offsetBuffer] ?? 0);
    offsetBuffer = nextOffsetBuffer;
  }
  return output;
}

function createCompatibleAudioContext(): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Audio playback/recording is not supported in this browser.');
  }
  try {
    return new AudioCtx({ latencyHint: 'interactive' });
  } catch {
    return new AudioCtx();
  }
}

function encodeFloat32ToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return window.btoa(binary);
}

function decodeBase64Pcm24kToFloat32(base64: string): Float32Array {
  const normalized = base64.replace(/-/g, '+').replace(/_/g, '/');
  const binary = window.atob(normalized);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(byteLen / 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const normalized = base64.replace(/-/g, '+').replace(/_/g, '/');
  const binary = window.atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode recorded voice clip.'));
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

type VoiceAudioMode = 'speaker' | 'headset';
type VoiceTransportMode = 'live_ws' | 'http_turn';

export function VoiceModePanel({
  profile,
  activeProjectId,
  onSaveTranscript,
  onSwitchToChat,
}: VoiceModePanelProps) {
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [muted, setMuted] = useState(false);
  const [selectedLanguage, setSelectedLanguage] = useState<AgentLanguageCode>(
    profile.preferredLanguage
  );
  const [selectedVoice, setSelectedVoice] = useState<AgentVoiceName>(
    profile.voiceName
  );
  const [audioMode, setAudioMode] = useState<VoiceAudioMode>('speaker');
  const [volumeBoostPct, setVolumeBoostPct] = useState<number>(140);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toolHint, setToolHint] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [transportMode, setTransportMode] =
    useState<VoiceTransportMode>('live_ws');
  const [httpRecording, setHttpRecording] = useState(false);
  const [transcript, setTranscript] = useState<VoiceTranscriptEntry[]>([]);
  const [savingTranscript, setSavingTranscript] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsOpenedRef = useRef(false);
  const transportModeRef = useRef<VoiceTransportMode>('live_ws');
  const httpRecorderRef = useRef<MediaRecorder | null>(null);
  const httpChunksRef = useRef<Blob[]>([]);
  const httpSessionActiveRef = useRef(false);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const preGainRef = useRef<GainNode | null>(null);
  const outputFilterRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const limiterRef = useRef<DynamicsCompressorNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micFilterRef = useRef<BiquadFilterNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const micLevelRef = useRef(0);
  const mutedRef = useRef(false);
  const audioModeRef = useRef<VoiceAudioMode>('speaker');
  const volumeBoostRef = useRef(1.4);
  const echoGateUntilMsRef = useRef(0);
  const voiceStateRef = useRef<VoiceState>('idle');
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const transcriptRef = useRef<VoiceTranscriptEntry[]>([]);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const onSaveTranscriptRef = useRef(onSaveTranscript);
  const autoSaveRef = useRef(profile.autoSaveVoiceTranscript);
  const receivedErrorRef = useRef(false);

  useEffect(() => {
    onSaveTranscriptRef.current = onSaveTranscript;
    autoSaveRef.current = profile.autoSaveVoiceTranscript;
  }, [onSaveTranscript, profile.autoSaveVoiceTranscript]);

  useEffect(() => {
    setSelectedLanguage(profile.preferredLanguage);
    setSelectedVoice(profile.voiceName);
  }, [profile.preferredLanguage, profile.voiceName]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    audioModeRef.current = audioMode;
  }, [audioMode]);

  useEffect(() => {
    const gainVal = Math.max(0.5, Math.min(2.5, volumeBoostPct / 100));
    volumeBoostRef.current = gainVal;
    const preGain = preGainRef.current;
    const ctx = audioCtxRef.current;
    if (preGain && ctx) {
      try {
        preGain.gain.setTargetAtTime(gainVal, ctx.currentTime, 0.02);
      } catch {
        preGain.gain.value = gainVal;
      }
    }
  }, [volumeBoostPct]);

  useEffect(() => {
    voiceStateRef.current = voiceState;
  }, [voiceState]);

  useEffect(() => {
    transcriptRef.current = transcript;
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  const stopAllPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore
      }
    }
    activeSourcesRef.current.clear();
    echoGateUntilMsRef.current = 0;
    if (audioCtxRef.current) {
      nextStartTimeRef.current = audioCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  }, []);

  const appendTranscriptDelta = useCallback(
    (role: 'user' | 'assistant', chunk: string) => {
      const cleaned = chunk.replace(/\s+/g, ' ');
      if (!cleaned.trim()) return;
      setSavedFlag(false);
      setTranscript((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === role && Date.now() - last.timestampMs < 9000) {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text}${last.text.endsWith(' ') || cleaned.startsWith(' ') ? '' : ' '}${cleaned.trim()}`,
            timestampMs: Date.now(),
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role,
            text: cleaned.trim(),
            timestampMs: Date.now(),
          },
        ];
      });
    },
    []
  );

  const playPcmChunk = useCallback((base64Pcm: string) => {
    const ctx = audioCtxRef.current;
    const preGain = preGainRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const floats = decodeBase64Pcm24kToFloat32(base64Pcm);
    if (floats.length === 0) return;

    const now = ctx.currentTime;
    // 95ms jitter pre-buffer on new speech burst absorbs network jitter so chunks stitch seamlessly with zero buzz
    const isNewBurst = nextStartTimeRef.current <= now + 0.008;
    const startAt = isNewBurst ? now + 0.095 : nextStartTimeRef.current;

    if (isNewBurst) {
      // Smooth 4ms fade-in on burst start eliminates startup pop
      const fadeSamples = Math.min(floats.length, 96);
      for (let i = 0; i < fadeSamples; i++) {
        floats[i] *= i / fadeSamples;
      }
    }

    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.getChannelData(0).set(floats);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (preGain) {
      source.connect(preGain);
    } else {
      source.connect(ctx.destination);
    }

    nextStartTimeRef.current = startAt + buffer.duration;
    const msUntilEnd = Math.max(0, (nextStartTimeRef.current - now) * 1000);
    echoGateUntilMsRef.current = Date.now() + msUntilEnd + 90;

    activeSourcesRef.current.add(source);
    setVoiceState('speaking');
    setToolHint(null);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        echoGateUntilMsRef.current = Date.now() + 80;
        if (
          wsRef.current?.readyState === WebSocket.OPEN ||
          httpSessionActiveRef.current
        ) {
          setVoiceState('listening');
        }
      }
    };

    source.start(startAt);
  }, []);

  const playServerAudio = useCallback(
    async (base64Audio: string, audioMimeType: string | null) => {
      const mime = (audioMimeType ?? '').toLowerCase();
      if (!mime || mime.includes('pcm') || mime.includes('l16')) {
        playPcmChunk(base64Audio);
        return;
      }

      const ctx = audioCtxRef.current;
      const preGain = preGainRef.current;
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }

      try {
        const arrayBuf = decodeBase64ToArrayBuffer(base64Audio);
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        if (preGain) {
          source.connect(preGain);
        } else {
          source.connect(ctx.destination);
        }
        activeSourcesRef.current.add(source);
        setVoiceState('speaking');
        setToolHint(null);
        source.onended = () => {
          activeSourcesRef.current.delete(source);
          if (activeSourcesRef.current.size === 0 && httpSessionActiveRef.current) {
            setVoiceState('listening');
          }
        };
        source.start();
      } catch {
        // Fallback to raw PCM 24kHz playback if browser cannot decode container header
        playPcmChunk(base64Audio);
      }
    },
    [playPcmChunk]
  );

  const teardownSession = useCallback(
    async (autoSaveIfEnabled: boolean) => {
      httpSessionActiveRef.current = false;
      wsOpenedRef.current = false;
      setHttpRecording(false);
      stopAllPlayback();

      if (httpRecorderRef.current) {
        try {
          httpRecorderRef.current.ondataavailable = null;
          httpRecorderRef.current.onstop = null;
          if (httpRecorderRef.current.state !== 'inactive') {
            httpRecorderRef.current.stop();
          }
        } catch {
          // Ignore
        }
        httpRecorderRef.current = null;
      }
      httpChunksRef.current = [];

      if (micAnalyserRef.current) {
        try {
          micAnalyserRef.current.disconnect();
        } catch {
          // Ignore
        }
        micAnalyserRef.current = null;
      }

      if (micFilterRef.current) {
        try {
          micFilterRef.current.disconnect();
        } catch {
          // Ignore
        }
        micFilterRef.current = null;
      }

      if (processorRef.current) {
        try {
          processorRef.current.disconnect();
        } catch {
          // Ignore
        }
        processorRef.current = null;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      for (const node of [
        preGainRef.current,
        outputFilterRef.current,
        compressorRef.current,
        limiterRef.current,
        analyserRef.current,
        masterGainRef.current,
      ]) {
        if (node) {
          try {
            node.disconnect();
          } catch {
            // Ignore
          }
        }
      }
      preGainRef.current = null;
      outputFilterRef.current = null;
      compressorRef.current = null;
      limiterRef.current = null;
      analyserRef.current = null;
      masterGainRef.current = null;

      if (audioCtxRef.current) {
        try {
          await audioCtxRef.current.close();
        } catch {
          // Ignore
        }
        audioCtxRef.current = null;
      }

      if (wsRef.current) {
        try {
          if (wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'end' }));
          }
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }

      transportModeRef.current = 'live_ws';
      setTransportMode('live_ws');
      setVoiceState('idle');
      micLevelRef.current = 0;
      setToolHint(null);

      if (
        autoSaveIfEnabled &&
        autoSaveRef.current &&
        transcriptRef.current.length > 0
      ) {
        try {
          setSavingTranscript(true);
          await onSaveTranscriptRef.current(transcriptRef.current);
          setSavedFlag(true);
        } catch {
          // Ignore background save error
        } finally {
          setSavingTranscript(false);
        }
      }
    },
    [stopAllPlayback]
  );

  const teardownRef = useRef(teardownSession);
  teardownRef.current = teardownSession;

  useEffect(() => {
    const canvas = stageCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let smoothEnergy = 0.08;
    let lastTime = performance.now();
    const freqBins = new Uint8Array(128);

    const drawStage = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const size = 160;
      const targetPx = Math.round(size * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const state = voiceStateRef.current;
      let targetEnergy = 0.08;
      if (state === 'speaking' && analyserRef.current) {
        analyserRef.current.getByteFrequencyData(freqBins);
        let sum = 0;
        const count = Math.min(48, freqBins.length);
        for (let i = 0; i < count; i++) sum += freqBins[i];
        targetEnergy = 0.25 + Math.min(0.75, (sum / (count * 255)) * 2.1);
      } else if (state === 'speaking') {
        targetEnergy = 0.55;
      } else if (state === 'listening') {
        if (mutedRef.current) {
          targetEnergy = 0.06;
        } else if (
          transportModeRef.current === 'http_turn' &&
          micAnalyserRef.current
        ) {
          micAnalyserRef.current.getByteTimeDomainData(freqBins);
          let sumSq = 0;
          for (let i = 0; i < freqBins.length; i++) {
            const v = (freqBins[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / freqBins.length);
          targetEnergy = 0.16 + Math.min(0.8, rms * 4.5);
        } else {
          targetEnergy = 0.16 + micLevelRef.current * 0.78;
        }
      } else if (state === 'processing' || state === 'connecting') {
        targetEnergy = 0.34;
      }

      smoothEnergy += (targetEnergy - smoothEnergy) * Math.min(1, dt * 8);
      phase += dt * (state === 'idle' ? 1.4 : 2.6 + smoothEnergy * 2.4);

      const cx = size / 2;
      const cy = size / 2;
      const colorRgb =
        state === 'speaking'
          ? '16, 185, 129'
          : state === 'processing'
            ? '245, 158, 11'
            : state === 'listening' && !mutedRef.current
              ? '37, 99, 235'
              : '100, 116, 139';

      // Two smooth organic wave rings around the center orb
      for (let ring = 0; ring < 2; ring++) {
        const baseR = 50 + ring * 10 + smoothEnergy * (ring === 0 ? 7 : 12);
        const rippleAmp = (ring === 0 ? 2.5 : 4.2) * (0.25 + smoothEnergy);
        ctx.beginPath();
        const pts = 72;
        for (let i = 0; i <= pts; i++) {
          const theta = (i / pts) * Math.PI * 2;
          const wave =
            Math.sin(theta * 3 - phase * (ring === 0 ? 1.0 : -0.8) + ring) * 0.6 +
            Math.sin(theta * 5 + phase * 1.2) * 0.4;
          const r = baseR + wave * rippleAmp;
          const x = cx + Math.cos(theta) * r;
          const y = cy + Math.sin(theta) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(${colorRgb}, ${ring === 0 ? 0.14 + smoothEnergy * 0.12 : 0.07 + smoothEnergy * 0.07})`;
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(drawStage);
    };

    rafId = window.requestAnimationFrame(drawStage);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  useEffect(() => {
    return () => {
      void teardownRef.current(false);
    };
  }, []);

  const startVoiceSession = async () => {
    setErrorMessage(null);
    setToolHint(null);
    setSavedFlag(false);
    receivedErrorRef.current = false;
    setVoiceState('connecting');

    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Please sign in before starting a voice session.');
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'Your browser does not support microphone capture for Voice mode.'
        );
      }

      // Native hardware sample rate avoids Android resampling buzz and keeps mic chunk latency low
      const audioCtx = createCompatibleAudioContext();
      audioCtxRef.current = audioCtx;
      nextStartTimeRef.current = audioCtx.currentTime;
      await audioCtx.resume().catch(() => {});

      // Clean voice chain: Pre-Gain -> 110Hz High-Pass (removes phone speaker rumble) -> Gentle Leveler -> Soft Limiter
      const preGain = audioCtx.createGain();
      preGain.gain.value = volumeBoostRef.current;

      const outputFilter = audioCtx.createBiquadFilter();
      outputFilter.type = 'highpass';
      outputFilter.frequency.value = 110;
      outputFilter.Q.value = 0.7;

      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 20;
      compressor.ratio.value = 2.5;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.24;

      const limiter = audioCtx.createDynamicsCompressor();
      limiter.threshold.value = -2.0;
      limiter.knee.value = 6;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.005;
      limiter.release.value = 0.16;

      const masterGain = audioCtx.createGain();
      masterGain.gain.value = 1.0;

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;

      preGain.connect(outputFilter);
      outputFilter.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(masterGain);
      masterGain.connect(audioCtx.destination);

      preGainRef.current = preGain;
      outputFilterRef.current = outputFilter;
      compressorRef.current = compressor;
      limiterRef.current = limiter;
      analyserRef.current = analyser;
      masterGainRef.current = masterGain;

      const useHeadsetAec = audioModeRef.current === 'headset';
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: useHeadsetAec,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const beginHttpRecording = () => {
        const activeStream = streamRef.current;
        if (!activeStream || !httpSessionActiveRef.current) return;
        if (typeof MediaRecorder === 'undefined') {
          setErrorMessage(
            'Your browser does not support MediaRecorder for serverless voice mode.'
          );
          void teardownSession(false);
          return;
        }
        stopAllPlayback();
        setErrorMessage(null);
        httpChunksRef.current = [];
        const mimeType = pickRecorderMimeType();
        const recorder = mimeType
          ? new MediaRecorder(activeStream, { mimeType })
          : new MediaRecorder(activeStream);
        httpRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            httpChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          const chunks = httpChunksRef.current;
          httpChunksRef.current = [];
          setHttpRecording(false);
          if (!httpSessionActiveRef.current || chunks.length === 0) {
            if (httpSessionActiveRef.current) setVoiceState('listening');
            return;
          }
          void (async () => {
            try {
              setVoiceState('processing');
              setToolHint('Transcribing & preparing voice reply...');
              const blob = new Blob(chunks, {
                type: recorder.mimeType || mimeType || 'audio/webm',
              });
              const audioBase64 = await blobToBase64(blob);
              const freshToken = await auth.currentUser?.getIdToken();
              if (!freshToken) {
                throw new Error('Sign-in session expired. Please sign in again.');
              }
              const resp = await fetch('/api/agent/voice/turn', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${freshToken}`,
                },
                body: JSON.stringify({
                  audioBase64,
                  mimeType: blob.type || 'audio/webm',
                  language: selectedLanguage,
                  voiceName: selectedVoice,
                  projectId: activeProjectId,
                  history: transcriptRef.current.slice(-10).map((t) => ({
                    role: t.role,
                    content: t.text,
                  })),
                }),
              });
              const data = (await resp.json().catch(() => ({}))) as {
                error?: string;
                userText?: string;
                replyText?: string;
                audioBase64?: string | null;
                audioMimeType?: string | null;
                model?: string;
              };
              if (!resp.ok) {
                throw new Error(data.error || 'Voice reply request failed.');
              }
              if (!httpSessionActiveRef.current) return;
              if (data.model) setActiveModel(data.model);
              if (data.userText) {
                appendTranscriptDelta('user', data.userText);
              }
              if (data.replyText) {
                appendTranscriptDelta('assistant', data.replyText);
              }
              if (data.audioBase64) {
                await playServerAudio(
                  data.audioBase64,
                  data.audioMimeType ?? null
                );
              } else {
                setToolHint(null);
                setVoiceState('listening');
                if (!data.userText) {
                  setErrorMessage(
                    'Awaaz clear nahi aayi. Phir se Tap to Speak karke bolein.'
                  );
                }
              }
            } catch (turnErr) {
              if (!httpSessionActiveRef.current) return;
              setErrorMessage(
                turnErr instanceof Error
                  ? turnErr.message
                  : 'Unable to complete voice turn.'
              );
              setToolHint(null);
              setVoiceState('listening');
            }
          })();
        };

        recorder.start(250);
        setHttpRecording(true);
        setVoiceState('listening');
      };

      const activateServerlessHttpVoice = () => {
        if (httpSessionActiveRef.current) return;
        httpSessionActiveRef.current = true;
        transportModeRef.current = 'http_turn';
        setTransportMode('http_turn');
        setActiveModel('gemini-3.8-flash-lite-tts');
        setErrorMessage(null);
        try {
          const micSrc = audioCtx.createMediaStreamSource(stream);
          const micAnalyser = audioCtx.createAnalyser();
          micAnalyser.fftSize = 256;
          micSrc.connect(micAnalyser);
          micAnalyserRef.current = micAnalyser;
        } catch {
          // Non-fatal visual analyser error
        }
        beginHttpRecording();
      };

      const token = await currentUser.getIdToken();
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProto}//${window.location.host}/api/agent/voice`;
      wsOpenedRef.current = false;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        wsOpenedRef.current = true;
        ws.send(
          JSON.stringify({
            type: 'auth',
            token,
            language: selectedLanguage,
            voiceName: selectedVoice,
            projectId: activeProjectId,
          })
        );
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const kind = typeof msg.type === 'string' ? msg.type : '';
        if (kind === 'connecting') {
          setVoiceState('connecting');
        } else if (kind === 'ready') {
          setActiveModel(typeof msg.model === 'string' ? msg.model : null);
          setVoiceState('listening');
          startMicStreaming(audioCtx, stream, ws);
        } else if (kind === 'audio' && typeof msg.data === 'string') {
          playPcmChunk(msg.data);
        } else if (kind === 'interrupted') {
          stopAllPlayback();
          setVoiceState('listening');
        } else if (kind === 'input_transcript' && typeof msg.text === 'string') {
          appendTranscriptDelta('user', msg.text);
          if (voiceStateRef.current === 'listening') {
            setVoiceState('processing');
          }
        } else if (kind === 'output_transcript' && typeof msg.text === 'string') {
          appendTranscriptDelta('assistant', msg.text);
        } else if (kind === 'tool_status' && typeof msg.label === 'string') {
          setToolHint(msg.label);
          setVoiceState('processing');
        } else if (kind === 'turn_complete') {
          setToolHint(null);
          if (activeSourcesRef.current.size === 0) {
            setVoiceState('listening');
          }
        } else if (kind === 'error') {
          receivedErrorRef.current = true;
          const message =
            typeof msg.message === 'string'
              ? msg.message
              : 'Voice connection encountered an error.';
          setErrorMessage(message);
          void teardownSession(false);
        } else if (kind === 'closed') {
          void teardownSession(true);
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        // On Vercel serverless, WebSocket upgrades are unsupported — fall back smoothly to HTTP Voice Mode
        if (!wsOpenedRef.current) {
          wsRef.current = null;
          activateServerlessHttpVoice();
          return;
        }
        receivedErrorRef.current = true;
        setErrorMessage(
          'Unable to connect to the Smartest Agent Voice service. Please try again.'
        );
        void teardownSession(false);
      };

      ws.onclose = (event) => {
        if (wsRef.current !== ws) return;
        if (!wsOpenedRef.current && !receivedErrorRef.current) {
          wsRef.current = null;
          activateServerlessHttpVoice();
          return;
        }
        if (voiceStateRef.current !== 'idle') {
          if (
            !receivedErrorRef.current &&
            event.code !== 1000 &&
            event.code !== 1001
          ) {
            setErrorMessage(
              event.reason ||
                `Voice connection closed unexpectedly (${event.code}). Please try again.`
            );
          }
          void teardownSession(!receivedErrorRef.current);
        }
      };
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Microphone or connection failed.';
      const lower = msg.toLowerCase();
      if (
        lower.includes('permission') ||
        lower.includes('denied') ||
        lower.includes('notallowederror')
      ) {
        setErrorMessage(
          'Microphone permission was denied. Please allow microphone access in your browser and try again.'
        );
      } else if (lower.includes('notfounderror') || lower.includes('device not found')) {
        setErrorMessage(
          'No microphone device was detected. Please connect a microphone and try again.'
        );
      } else if (lower.includes('notreadableerror') || lower.includes('in use')) {
        setErrorMessage(
          'Microphone is currently in use by another tab or app. Close other mic sessions and try again.'
        );
      } else {
        setErrorMessage(msg);
      }
      await teardownSession(false);
    }
  };

  const startMicStreaming = (
    inputCtx: AudioContext,
    stream: MediaStream,
    ws: WebSocket
  ) => {
    const source = inputCtx.createMediaStreamSource(stream);
    // 100Hz high-pass filter strips low-frequency room hum and phone handling vibration before VAD
    const micHighPass = inputCtx.createBiquadFilter();
    micHighPass.type = 'highpass';
    micHighPass.frequency.value = 100;
    micHighPass.Q.value = 0.7;
    micFilterRef.current = micHighPass;

    // ~42ms responsive frames (2048 @ 48kHz, 1024 @ 24kHz) keep conversational flow smooth
    const bufferSize = inputCtx.sampleRate >= 40000 ? 2048 : 1024;
    const processor = inputCtx.createScriptProcessor(bufferSize, 1, 1);
    const silentGain = inputCtx.createGain();
    silentGain.gain.value = 0;
    processorRef.current = processor;

    const target16kLen = Math.max(
      1,
      Math.floor(bufferSize / Math.max(1, inputCtx.sampleRate / 16000))
    );
    const silenceBase64 = encodeFloat32ToInt16Base64(
      new Float32Array(target16kLen)
    );

    processor.onaudioprocess = (event) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (mutedRef.current) {
        micLevelRef.current = 0;
        return;
      }

      // In Loud Speaker mode, keep Gemini VAD clock continuous with clean silence while speaker plays
      if (
        audioModeRef.current === 'speaker' &&
        (activeSourcesRef.current.size > 0 ||
          Date.now() < echoGateUntilMsRef.current)
      ) {
        micLevelRef.current = 0;
        ws.send(JSON.stringify({ type: 'audio', data: silenceBase64 }));
        return;
      }

      const channelData = event.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < channelData.length; i++) {
        sumSq += channelData[i] * channelData[i];
      }
      const rms = Math.sqrt(sumSq / channelData.length);
      micLevelRef.current = Math.min(1, rms * 5.5);

      const resampled = downsampleTo16k(channelData, inputCtx.sampleRate);
      const base64 = encodeFloat32ToInt16Base64(resampled);
      ws.send(JSON.stringify({ type: 'audio', data: base64 }));
    };

    source.connect(micHighPass);
    micHighPass.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(inputCtx.destination);
  };

  const handleToggleHttpTurn = () => {
    if (transportModeRef.current !== 'http_turn' || !httpSessionActiveRef.current) {
      return;
    }
    const existingRec = httpRecorderRef.current;
    if (existingRec && existingRec.state === 'recording') {
      existingRec.stop();
      return;
    }
    const activeStream = streamRef.current;
    if (!activeStream || typeof MediaRecorder === 'undefined') return;
    stopAllPlayback();
    setErrorMessage(null);
    httpChunksRef.current = [];
    const mimeType = pickRecorderMimeType();
    const recorder = mimeType
      ? new MediaRecorder(activeStream, { mimeType })
      : new MediaRecorder(activeStream);
    httpRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        httpChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const chunks = httpChunksRef.current;
      httpChunksRef.current = [];
      setHttpRecording(false);
      if (!httpSessionActiveRef.current || chunks.length === 0) {
        if (httpSessionActiveRef.current) setVoiceState('listening');
        return;
      }
      void (async () => {
        try {
          setVoiceState('processing');
          setToolHint('Transcribing & preparing voice reply...');
          const blob = new Blob(chunks, {
            type: recorder.mimeType || mimeType || 'audio/webm',
          });
          const audioBase64 = await blobToBase64(blob);
          const freshToken = await auth.currentUser?.getIdToken();
          if (!freshToken) {
            throw new Error('Sign-in session expired. Please sign in again.');
          }
          const resp = await fetch('/api/agent/voice/turn', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${freshToken}`,
            },
            body: JSON.stringify({
              audioBase64,
              mimeType: blob.type || 'audio/webm',
              language: selectedLanguage,
              voiceName: selectedVoice,
              projectId: activeProjectId,
              history: transcriptRef.current.slice(-10).map((t) => ({
                role: t.role,
                content: t.text,
              })),
            }),
          });
          const data = (await resp.json().catch(() => ({}))) as {
            error?: string;
            userText?: string;
            replyText?: string;
            audioBase64?: string | null;
            audioMimeType?: string | null;
            model?: string;
          };
          if (!resp.ok) {
            throw new Error(data.error || 'Voice reply request failed.');
          }
          if (!httpSessionActiveRef.current) return;
          if (data.model) setActiveModel(data.model);
          if (data.userText) {
            appendTranscriptDelta('user', data.userText);
          }
          if (data.replyText) {
            appendTranscriptDelta('assistant', data.replyText);
          }
          if (data.audioBase64) {
            await playServerAudio(
              data.audioBase64,
              data.audioMimeType ?? null
            );
          } else {
            setToolHint(null);
            setVoiceState('listening');
            if (!data.userText) {
              setErrorMessage(
                'Awaaz clear nahi aayi. Phir se Tap to Speak karke bolein.'
              );
            }
          }
        } catch (turnErr) {
          if (!httpSessionActiveRef.current) return;
          setErrorMessage(
            turnErr instanceof Error
              ? turnErr.message
              : 'Unable to complete voice turn.'
          );
          setToolHint(null);
          setVoiceState('listening');
        }
      })();
    };

    recorder.start(250);
    setHttpRecording(true);
    setVoiceState('listening');
  };

  const handleInterruptAi = () => {
    stopAllPlayback();
    setVoiceState('listening');
    setToolHint(null);
  };

  const handleManualSave = async () => {
    if (transcript.length === 0 || savingTranscript) return;
    setSavingTranscript(true);
    try {
      await onSaveTranscript(transcript);
      setSavedFlag(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not save voice transcript.'
      );
    } finally {
      setSavingTranscript(false);
    }
  };

  const isActive = voiceState !== 'idle';

  const statusText =
    voiceState === 'connecting'
      ? 'Connecting to Gemini Live Voice...'
      : voiceState === 'speaking'
        ? audioMode === 'speaker'
          ? 'Smartest Agent is speaking (tap Interrupt to jump in)'
          : 'Smartest Agent is speaking (speak anytime to interrupt)'
        : voiceState === 'processing'
          ? toolHint || 'Thinking & checking workspace...'
          : voiceState === 'listening'
            ? transportMode === 'http_turn'
              ? httpRecording
                ? 'Listening — bolne ke baad "Send Voice" dabayein'
                : 'Ready — "Tap to Speak" dabakar bolein'
              : muted
                ? 'Microphone muted'
                : 'Listening — speak in Hindi, English, or Hinglish'
            : 'Ready for real-time two-way voice conversation';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Voice Configuration Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                Voice Language
              </span>
              <select
                value={selectedLanguage}
                disabled={isActive}
                onChange={(e) =>
                  setSelectedLanguage(e.target.value as AgentLanguageCode)
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                Assistant Voice
              </span>
              <select
                value={selectedVoice}
                disabled={isActive}
                onChange={(e) =>
                  setSelectedVoice(e.target.value as AgentVoiceName)
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label} — {v.note}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                Speaker Output
              </span>
              <select
                value={audioMode}
                disabled={isActive}
                onChange={(e) =>
                  setAudioMode(e.target.value as VoiceAudioMode)
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60"
              >
                <option value="speaker">Phone Speaker (Loud)</option>
                <option value="headset">Headphones / Hands-Free</option>
              </select>
            </label>

            <label className="block space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                <span>Volume Boost</span>
                <span className="font-mono text-slate-800 tabular-nums">
                  {volumeBoostPct}%
                </span>
              </div>
              <input
                type="range"
                min={80}
                max={220}
                step={10}
                value={volumeBoostPct}
                onChange={(e) => setVolumeBoostPct(Number(e.target.value))}
                className="w-full h-2 mt-2 accent-slate-900 cursor-pointer"
                aria-label="Voice volume boost"
              />
            </label>
          </div>

          {/* Central Acoustic Stage */}
          <div className="border border-slate-200 rounded-2xl bg-white p-8 flex flex-col items-center justify-center text-center space-y-6">
            <div className="relative w-40 h-40 flex items-center justify-center">
              <canvas
                ref={stageCanvasRef}
                aria-hidden="true"
                className="absolute inset-0 w-40 h-40 pointer-events-none"
              />

              <div
                className={`relative z-10 w-24 h-24 rounded-full border-2 flex items-center justify-center transition-colors duration-200 ${
                  voiceState === 'speaking'
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                    : voiceState === 'processing'
                      ? 'bg-amber-50 border-amber-500 text-amber-700'
                      : voiceState === 'listening'
                        ? muted
                          ? 'bg-slate-100 border-slate-300 text-slate-500'
                          : 'bg-blue-50 border-blue-600 text-blue-700'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                {voiceState === 'speaking' ? (
                  <Volume2 className="w-9 h-9" />
                ) : muted && isActive ? (
                  <MicOff className="w-9 h-9" />
                ) : (
                  <Mic className="w-9 h-9" />
                )}
              </div>
            </div>

            <div className="space-y-1.5 max-w-md">
              <h2 className="text-base font-bold text-slate-900">
                Smartest Agent Voice
              </h2>
              <p className="text-sm text-slate-600">{statusText}</p>
              {isActive && (
                <p className="text-[11px] text-slate-500">
                  {audioMode === 'speaker'
                    ? `Loud Speaker (${volumeBoostPct}%) — Phone par volume kam lage to Volume Up (+) dabayein`
                    : `Headphones / Hands-Free (${volumeBoostPct}%)`}
                </p>
              )}
              {activeModel && isActive && (
                <p className="text-[11px] text-slate-400 font-mono">
                  Gemini Live Audio · {activeModel}
                </p>
              )}
            </div>

            {errorMessage && (
              <div className="w-full max-w-md p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2 text-left">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Action Controls */}
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {!isActive ? (
                <button
                  type="button"
                  onClick={() => void startVoiceSession()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Mic className="w-4 h-4" />
                  <span>Start Voice Conversation</span>
                </button>
              ) : (
                <>
                  {transportMode === 'http_turn' ? (
                    <button
                      type="button"
                      disabled={voiceState === 'processing'}
                      onClick={handleToggleHttpTurn}
                      className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                        httpRecording
                          ? 'bg-blue-600 hover:bg-blue-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <Mic className="w-4 h-4" />
                      <span>
                        {httpRecording ? 'Send Voice' : 'Tap to Speak'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setMuted((prev) => !prev)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        muted
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {muted ? (
                        <>
                          <MicOff className="w-4 h-4" />
                          <span>Unmute Mic</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-4 h-4" />
                          <span>Mute Mic</span>
                        </>
                      )}
                    </button>
                  )}

                  {voiceState === 'speaking' && (
                    <button
                      type="button"
                      onClick={handleInterruptAi}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Hand className="w-4 h-4 text-amber-600" />
                      <span>Interrupt</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void teardownSession(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>End Session</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Live Conversation Transcript */}
          <div className="border border-slate-200 rounded-2xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
              <div className="text-xs font-semibold text-slate-800">
                Live Voice Transcript
              </div>
              <div className="flex items-center gap-2">
                {transcript.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleManualSave()}
                    disabled={savingTranscript || savedFlag}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      {savingTranscript
                        ? 'Saving...'
                        : savedFlag
                          ? 'Saved to History'
                          : 'Save to Chat History'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSwitchToChat}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer whitespace-nowrap"
                >
                  Back to Text Chat
                </button>
              </div>
            </div>

            {transcript.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Ask anything aloud — for example, &ldquo;Mera business profit aur pending payment kitna hai?&rdquo; or &ldquo;Summarize today&rsquo;s scheduled clients.&rdquo;
              </div>
            ) : (
              <div className="p-4 space-y-3 max-h-72 overflow-y-auto">
                {transcript.map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex flex-col ${
                      entry.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <span className="text-[11px] text-slate-400 mb-0.5 px-1">
                      {entry.role === 'user' ? 'You' : 'Smartest Agent'}
                    </span>
                    <div
                      className={`max-w-[85%] px-3.5 py-2 rounded-xl text-xs leading-relaxed ${
                        entry.role === 'user'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      {entry.text}
                    </div>
                  </div>
                ))}
                <div ref={transcriptEndRef} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
