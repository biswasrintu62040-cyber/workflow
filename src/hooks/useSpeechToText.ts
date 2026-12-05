import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { auth } from '../firebase';

export type SpeechRecognitionLangCode = 'hi-IN' | 'en-IN' | 'en-US';

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export function mapAgentLanguageToSpeechLang(
  preferredLanguage: string
): SpeechRecognitionLangCode {
  if (preferredLanguage === 'hi') return 'hi-IN';
  if (preferredLanguage === 'en') return 'en-US';
  return 'en-IN';
}

function formatSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Allow microphone access in your browser settings to use Voice Typing.';
    case 'no-speech':
      return 'No speech detected. Please speak clearly into your microphone and try again.';
    case 'audio-capture':
      return 'No microphone was found. Please connect a microphone and try again.';
    case 'network':
      return 'Speech recognition network error. Check your internet connection and try again.';
    case 'language-not-supported':
      return 'Selected dictation language is not supported by this browser. Try Hinglish / EN-IN or English (US).';
    case 'aborted':
      return '';
    default:
      return `Voice typing stopped (${code || 'unknown error'}). Please try again.`;
  }
}

function mergeSpeechSegment(accumulated: string, nextRaw: string): string {
  const next = nextRaw.replace(/\s+/g, ' ').trim();
  if (!next) return accumulated;
  if (!accumulated) return next;

  const accLower = accumulated.toLowerCase();
  const nextLower = next.toLowerCase();

  if (nextLower === accLower || accLower.endsWith(nextLower)) {
    return accumulated;
  }
  if (nextLower.startsWith(accLower)) {
    return next;
  }

  const accWords = accumulated.split(/\s+/);
  const nextWords = next.split(/\s+/);
  const maxOverlap = Math.min(accWords.length, nextWords.length, 16);

  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    const accTail = accWords
      .slice(-overlap)
      .join(' ')
      .toLowerCase();
    const nextHead = nextWords
      .slice(0, overlap)
      .join(' ')
      .toLowerCase();
    if (accTail === nextHead) {
      const remaining = nextWords.slice(overlap).join(' ');
      return remaining ? `${accumulated} ${remaining}`.trim() : accumulated;
    }
  }

  return `${accumulated} ${next}`.trim();
}

function collapseSpeechRepetitions(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length <= 1) return words.join(' ');

  const dedupWords: string[] = [];
  for (const w of words) {
    const prev = dedupWords[dedupWords.length - 1];
    if (prev && prev.toLowerCase() === w.toLowerCase()) {
      continue;
    }
    dedupWords.push(w);
  }

  let out = dedupWords;
  for (let n = 6; n >= 2; n--) {
    if (out.length < n * 2) continue;
    const nextOut: string[] = [];
    let i = 0;
    while (i < out.length) {
      if (i + n * 2 <= out.length) {
        const chunkA = out.slice(i, i + n).join(' ').toLowerCase();
        const chunkB = out.slice(i + n, i + n * 2).join(' ').toLowerCase();
        if (chunkA === chunkB) {
          nextOut.push(...out.slice(i, i + n));
          i += n * 2;
          while (
            i + n <= out.length &&
            out.slice(i, i + n).join(' ').toLowerCase() === chunkA
          ) {
            i += n;
          }
          continue;
        }
      }
      nextOut.push(out[i]);
      i += 1;
    }
    out = nextOut;
  }

  return out.join(' ').trim();
}

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore
    }
  }
  return undefined;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

async function requestServerTranscription(
  blob: Blob,
  language: SpeechRecognitionLangCode,
  timeoutMs = 5000
): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required for voice transcription.');
  }
  const [token, base64Audio] = await Promise.all([
    user.getIdToken(false),
    blobToBase64(blob),
  ]);
  if (!base64Audio || base64Audio.length < 16) return '';

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch('/api/agent/transcribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        audioBase64: base64Audio,
        mimeType: blob.type || 'audio/webm',
        language,
      }),
      signal: controller.signal,
    });

    const payload = (await resp.json().catch(() => ({}))) as {
      text?: string;
      error?: string;
    };
    if (!resp.ok) {
      throw new Error(payload.error || 'Voice transcription request failed.');
    }
    return typeof payload.text === 'string' ? payload.text.trim() : '';
  } finally {
    window.clearTimeout(timer);
  }
}

export interface UseSpeechToTextOptions {
  initialLang: SpeechRecognitionLangCode;
  getBaseText: () => string;
  onTextChange: (nextText: string) => void;
  deferCommitUntilStop?: boolean;
}

export interface UseSpeechToTextReturn {
  isSupported: boolean;
  isListening: boolean;
  isTranscribing: boolean;
  speechLang: SpeechRecognitionLangCode;
  interimTranscript: string;
  speechPulse: number;
  micLevelRef: MutableRefObject<number>;
  error: string | null;
  clearError: () => void;
  start: (
    overrideLang?: SpeechRecognitionLangCode,
    keepCommitted?: boolean
  ) => Promise<void>;
  stop: (consumeDirectly?: boolean) => Promise<string>;
  cancel: () => void;
  changeLanguage: (nextLang: SpeechRecognitionLangCode) => void;
}

export function useSpeechToText({
  initialLang,
  getBaseText,
  onTextChange,
  deferCommitUntilStop = true,
}: UseSpeechToTextOptions): UseSpeechToTextReturn {
  const [isSupported, setIsSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [speechLang, setSpeechLang] =
    useState<SpeechRecognitionLangCode>(initialLang);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [speechPulse, setSpeechPulse] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const micLevelRef = useRef(0);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recorderMimeRef = useRef<string>('audio/webm');
  const meterCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number>(0);

  const baseTextRef = useRef('');
  const committedFinalRef = useRef('');
  const sessionFinalRef = useRef('');
  const sessionInterimRef = useRef('');
  const cancelledRef = useRef(false);
  const consumedForSendRef = useRef(false);
  const lastCommittedOutputRef = useRef('');
  const stoppingRef = useRef(false);
  const deferCommitRef = useRef(deferCommitUntilStop);
  const getBaseTextRef = useRef(getBaseText);
  const onTextChangeRef = useRef(onTextChange);

  useEffect(() => {
    getBaseTextRef.current = getBaseText;
    onTextChangeRef.current = onTextChange;
    deferCommitRef.current = deferCommitUntilStop;
  }, [getBaseText, onTextChange, deferCommitUntilStop]);

  useEffect(() => {
    setSpeechLang(initialLang);
  }, [initialLang]);

  useEffect(() => {
    const hasMicRecorder =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';
    const hasWebSpeech =
      typeof window !== 'undefined' &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    setIsSupported(hasMicRecorder || hasWebSpeech);
  }, []);

  const composeText = useCallback((base: string, spoken: string) => {
    const cleanBase = base.trimEnd();
    const cleanSpoken = collapseSpeechRepetitions(spoken);
    if (!cleanSpoken) return cleanBase;
    if (!cleanBase) return cleanSpoken;
    return `${cleanBase} ${cleanSpoken}`;
  }, []);

  const getCombinedSpoken = useCallback(() => {
    let combined = committedFinalRef.current;
    combined = mergeSpeechSegment(combined, sessionFinalRef.current);
    combined = mergeSpeechSegment(combined, sessionInterimRef.current);
    return collapseSpeechRepetitions(combined);
  }, []);

  const cleanupMediaCapture = useCallback(() => {
    if (meterRafRef.current) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = 0;
    }
    micLevelRef.current = 0;
    if (meterCtxRef.current) {
      void meterCtxRef.current.close().catch(() => {});
      meterCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  const stopRecorderAndGetBlob = useCallback(async (): Promise<Blob | null> => {
    const recorder = recorderRef.current;
    recorderRef.current = null;

    if (!recorder) {
      const chunks = recordedChunksRef.current;
      if (chunks.length === 0) return null;
      return new Blob(chunks, { type: recorderMimeRef.current || 'audio/webm' });
    }

    if (recorder.state === 'inactive') {
      const chunks = recordedChunksRef.current;
      return chunks.length > 0
        ? new Blob(chunks, { type: recorder.mimeType || recorderMimeRef.current || 'audio/webm' })
        : null;
    }

    return new Promise<Blob | null>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        const chunks = recordedChunksRef.current;
        const type =
          recorder.mimeType || recorderMimeRef.current || 'audio/webm';
        resolve(chunks.length > 0 ? new Blob(chunks, { type }) : null);
      };

      const timeout = window.setTimeout(done, 350);
      const prevOnStop = recorder.onstop;
      recorder.onstop = (ev) => {
        window.clearTimeout(timeout);
        if (typeof prevOnStop === 'function') {
          prevOnStop.call(recorder, ev);
        }
        done();
      };

      try {
        if (typeof recorder.requestData === 'function') {
          recorder.requestData();
        }
        recorder.stop();
      } catch {
        window.clearTimeout(timeout);
        done();
      }
    });
  }, []);

  const stop = useCallback(
    async (consumeDirectly = false): Promise<string> => {
      if (stoppingRef.current) {
        return composeText(baseTextRef.current, getCombinedSpoken());
      }
      stoppingRef.current = true;
      if (consumeDirectly) {
        consumedForSendRef.current = true;
      }

      const browserSpokenBeforeStop = getCombinedSpoken();

      // Stop Web Speech helper cleanly
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.stop();
        } catch {
          // Ignore
        }
      }

      setIsListening(false);
      setInterimTranscript('');

      let audioBlob: Blob | null = null;
      try {
        audioBlob = await stopRecorderAndGetBlob();
      } finally {
        cleanupMediaCapture();
      }

      if (cancelledRef.current) {
        stoppingRef.current = false;
        return baseTextRef.current;
      }

      let finalSpoken = browserSpokenBeforeStop;

      // Race fast server transcription (max 1.45s if Web Speech already captured text, else 5.5s)
      if (audioBlob && audioBlob.size > 600) {
        setIsTranscribing(true);
        const maxWaitMs = browserSpokenBeforeStop ? 1450 : 5500;
        try {
          const serverText = await requestServerTranscription(
            audioBlob,
            speechLang,
            maxWaitMs
          );
          if (serverText) {
            finalSpoken = collapseSpeechRepetitions(serverText);
          }
        } catch (err) {
          // Keep instant Web Speech result if captured; only surface error when no speech text exists
          if (!finalSpoken) {
            const rawMsg =
              err instanceof Error
                ? err.message
                : 'Could not convert recorded voice to text.';
            setError(
              err instanceof Error && err.name === 'AbortError'
                ? 'Voice transcription timed out. Please try speaking again.'
                : rawMsg
            );
          }
        } finally {
          setIsTranscribing(false);
        }
      }

      const composed = composeText(baseTextRef.current, finalSpoken);

      if (finalSpoken && !cancelledRef.current && !consumeDirectly) {
        if (composed !== lastCommittedOutputRef.current) {
          lastCommittedOutputRef.current = composed;
          onTextChangeRef.current(composed);
        }
      } else if (!finalSpoken && !cancelledRef.current && !consumeDirectly) {
        setError((prev) =>
          prev ||
          'No speech detected. Please speak clearly into your microphone and try again.'
        );
      }

      committedFinalRef.current = finalSpoken;
      sessionFinalRef.current = '';
      sessionInterimRef.current = '';
      recordedChunksRef.current = [];
      stoppingRef.current = false;
      return composed;
    },
    [
      cleanupMediaCapture,
      composeText,
      getCombinedSpoken,
      speechLang,
      stopRecorderAndGetBlob,
    ]
  );

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    consumedForSendRef.current = false;
    stoppingRef.current = false;

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.abort();
      } catch {
        // Ignore
      }
    }

    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    recordedChunksRef.current = [];
    cleanupMediaCapture();

    onTextChangeRef.current(baseTextRef.current);
    committedFinalRef.current = '';
    sessionFinalRef.current = '';
    sessionInterimRef.current = '';
    lastCommittedOutputRef.current = '';
    setInterimTranscript('');
    setIsListening(false);
    setIsTranscribing(false);
    setError(null);
  }, [cleanupMediaCapture]);

  const startWebSpeechPreview = useCallback(
    (activeLang: SpeechRecognitionLangCode, hasAudioRecorder: boolean) => {
      if (typeof window === 'undefined') return;
      const SpeechCtor =
        window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechCtor) return;

      const prevRec = recognitionRef.current;
      recognitionRef.current = null;
      if (prevRec) {
        try {
          prevRec.abort();
        } catch {
          // Ignore
        }
      }

      try {
        const rec = new SpeechCtor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = activeLang;
        rec.maxAlternatives = 1;

        rec.onstart = () => {
          if (recognitionRef.current !== rec) return;
          if (!hasAudioRecorder) {
            setIsListening(true);
            setError(null);
          }
        };

        rec.onresult = (event: BrowserSpeechRecognitionEvent) => {
          if (
            recognitionRef.current !== rec ||
            cancelledRef.current ||
            consumedForSendRef.current
          ) {
            return;
          }
          let mergedFinal = '';
          let mergedInterim = '';

          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const transcript = (res?.[0]?.transcript ?? '').trim();
            if (!transcript) continue;
            if (res?.isFinal) {
              mergedFinal = mergeSpeechSegment(mergedFinal, transcript);
            } else {
              mergedInterim = mergeSpeechSegment(mergedInterim, transcript);
            }
          }

          sessionFinalRef.current = collapseSpeechRepetitions(mergedFinal);
          sessionInterimRef.current = collapseSpeechRepetitions(mergedInterim);
          const preview = getCombinedSpoken();
          setInterimTranscript(preview);
          setSpeechPulse((p) => p + 1);

          if (!deferCommitRef.current) {
            const composed = composeText(baseTextRef.current, preview);
            lastCommittedOutputRef.current = composed;
            onTextChangeRef.current(composed);
          }
        };

        rec.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
          if (recognitionRef.current !== rec) return;
          // When MediaRecorder is capturing audio cleanly, ignore non-fatal browser speech glitches
          if (hasAudioRecorder) {
            return;
          }
          const msg = formatSpeechError(event.error);
          if (msg && !cancelledRef.current) {
            setError(msg);
          }
          setIsListening(false);
          setInterimTranscript('');
        };

        rec.onend = () => {
          if (recognitionRef.current !== rec) return;
          recognitionRef.current = null;
          // Preserve partial browser transcript if MediaRecorder is still going
          const spokenSoFar = getCombinedSpoken();
          if (spokenSoFar) {
            committedFinalRef.current = spokenSoFar;
            sessionFinalRef.current = '';
            sessionInterimRef.current = '';
          }
          if (!hasAudioRecorder) {
            setIsListening(false);
            setInterimTranscript('');
            if (
              spokenSoFar &&
              !cancelledRef.current &&
              !consumedForSendRef.current
            ) {
              const composed = composeText(baseTextRef.current, spokenSoFar);
              if (composed !== lastCommittedOutputRef.current) {
                lastCommittedOutputRef.current = composed;
                onTextChangeRef.current(composed);
              }
            }
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        // Non-fatal when MediaRecorder is active
      }
    },
    [composeText, getCombinedSpoken]
  );

  const start = useCallback(
    async (overrideLang?: SpeechRecognitionLangCode, keepCommitted = false) => {
      if (isTranscribing || stoppingRef.current) return;
      setError(null);
      if (typeof window === 'undefined') return;

      const activeLang = overrideLang ?? speechLang;
      cancelledRef.current = false;
      consumedForSendRef.current = false;
      if (!keepCommitted) {
        baseTextRef.current = getBaseTextRef.current();
        committedFinalRef.current = '';
        lastCommittedOutputRef.current = '';
      }
      sessionFinalRef.current = '';
      sessionInterimRef.current = '';
      recordedChunksRef.current = [];
      setInterimTranscript('');

      // Clean up any leftover capture before starting
      cleanupMediaCapture();

      let startedRecorder = false;

      if (
        navigator.mediaDevices?.getUserMedia &&
        typeof MediaRecorder !== 'undefined'
      ) {
        try {
          let stream: MediaStream;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                channelCount: 1,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          }

          if (cancelledRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          mediaStreamRef.current = stream;

          // Live microphone energy meter for smooth real-time waveform animation
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext })
                .webkitAudioContext;
            if (AudioCtx) {
              const ctx = new AudioCtx();
              meterCtxRef.current = ctx;
              void ctx.resume().catch(() => {});
              const src = ctx.createMediaStreamSource(stream);
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              src.connect(analyser);
              const buf = new Uint8Array(analyser.fftSize);
              const tick = () => {
                analyser.getByteTimeDomainData(buf);
                let sumSq = 0;
                for (let i = 0; i < buf.length; i++) {
                  const v = (buf[i] - 128) / 128;
                  sumSq += v * v;
                }
                const rms = Math.sqrt(sumSq / buf.length);
                micLevelRef.current = Math.min(1, rms * 5.2);
                meterRafRef.current = window.requestAnimationFrame(tick);
              };
              meterRafRef.current = window.requestAnimationFrame(tick);
            }
          } catch {
            // Non-fatal: waveform falls back to gentle pulse
          }

          const mimeType = pickRecorderMimeType();
          let recorder: MediaRecorder;
          try {
            recorder = mimeType
              ? new MediaRecorder(stream, {
                  mimeType,
                  audioBitsPerSecond: 16000,
                })
              : new MediaRecorder(stream, { audioBitsPerSecond: 16000 });
          } catch {
            recorder = mimeType
              ? new MediaRecorder(stream, { mimeType })
              : new MediaRecorder(stream);
          }
          recorderMimeRef.current = recorder.mimeType || mimeType || 'audio/webm';
          recorderRef.current = recorder;

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              recordedChunksRef.current.push(ev.data);
            }
          };

          recorder.start(200);
          startedRecorder = true;
          setIsListening(true);
        } catch (err) {
          cleanupMediaCapture();
          const msg = err instanceof Error ? err.message : '';
          const lower = msg.toLowerCase();
          if (
            lower.includes('permission') ||
            lower.includes('denied') ||
            lower.includes('notallowed')
          ) {
            setError(
              'Microphone permission denied. Please allow microphone access in your browser settings.'
            );
            return;
          }
          if (lower.includes('notfound') || lower.includes('device not found')) {
            setError('No microphone device found. Connect a microphone and try again.');
            return;
          }
        }
      }

      // Run browser Web Speech in parallel for instant live preview (and fallback)
      const hasWebSpeech = Boolean(
        window.SpeechRecognition || window.webkitSpeechRecognition
      );
      if (hasWebSpeech) {
        startWebSpeechPreview(activeLang, startedRecorder);
      } else if (!startedRecorder) {
        setError(
          'Voice typing is not supported in this browser. Please allow microphone access in Chrome, Edge, or Safari.'
        );
      }
    },
    [
      cleanupMediaCapture,
      isTranscribing,
      speechLang,
      startWebSpeechPreview,
    ]
  );

  const changeLanguage = useCallback(
    (nextLang: SpeechRecognitionLangCode) => {
      setSpeechLang(nextLang);
      if (isListening) {
        committedFinalRef.current = getCombinedSpoken();
        sessionFinalRef.current = '';
        sessionInterimRef.current = '';
        const hasAudioRecorder = Boolean(recorderRef.current);
        setTimeout(() => {
          startWebSpeechPreview(nextLang, hasAudioRecorder);
        }, 140);
      }
    },
    [getCombinedSpoken, isListening, startWebSpeechPreview]
  );

  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.abort();
        } catch {
          // Ignore
        }
      }
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore
        }
      }
      cleanupMediaCapture();
    };
  }, [cleanupMediaCapture]);

  return {
    isSupported,
    isListening,
    isTranscribing,
    speechLang,
    interimTranscript,
    speechPulse,
    micLevelRef,
    error,
    clearError: () => setError(null),
    start,
    stop,
    cancel,
    changeLanguage,
  };
}
