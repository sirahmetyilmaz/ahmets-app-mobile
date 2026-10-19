import * as Speech from 'expo-speech';
import { useCallback, useEffect, useRef, useState } from 'react';

import { buildSpeechChunks, getWordRangeAt, type SpeechChunk } from './ttsCore';

export type NativeSpeechStatus = 'idle' | 'starting' | 'speaking' | 'paused';

export type NativeVoiceChoice = { identifier: string; language: string } | null;

export type NativeSpeechConfig = {
  getText: () => string;
  getRate: () => number;
  getVoice: () => NativeVoiceChoice;
  getFallbackLang: () => string;
  /** Word-level progress (offset into the original text); the caller throttles persistence. */
  onProgress: (position: number) => void;
  onFinished: () => void;
  onFailed: (message: string) => void;
  /** Speech was stopped from outside (audio focus loss, call…); the position is kept. */
  onInterrupted?: () => void;
};

const maxInput = typeof Speech.maxSpeechInputLength === 'number' && Speech.maxSpeechInputLength > 0
  ? Speech.maxSpeechInputLength
  : 4000;
/** Sentence aligned chunks; small enough to resume precisely even when the engine sends no word events. */
const CHUNK_LENGTH = Math.max(200, Math.min(1000, maxInput - 100));
const START_GUARD_MS = 3500;

/**
 * expo-speech player. Chunks carry exact offsets into the original text, the next chunk is queued as soon as
 * the current one starts (no gap), and every session has an id so callbacks of stopped utterances are ignored.
 * Pause = stop + remembered word position (Speech.pause is iOS-only).
 */
export function useNativeSpeech(config: NativeSpeechConfig) {
  const configRef = useRef(config);
  configRef.current = config;

  const [status, setStatus] = useState<NativeSpeechStatus>('idle');
  const [currentRange, setCurrentRange] = useState<{ start: number; end: number } | null>(null);

  const statusRef = useRef<NativeSpeechStatus>('idle');
  const sessionRef = useRef(0);
  const chunksRef = useRef<SpeechChunk[]>([]);
  const queuedRef = useRef<Set<number>>(new Set());
  const positionRef = useRef(0);
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const updateStatus = useCallback((next: NativeSpeechStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const clearStartTimer = () => {
    if (startTimerRef.current) clearTimeout(startTimerRef.current);
    startTimerRef.current = null;
  };

  const stopEngine = () => {
    Speech.stop().catch(() => undefined);
  };

  const failSession = useCallback((session: number, message: string) => {
    if (session !== sessionRef.current) return;
    sessionRef.current += 1;
    clearStartTimer();
    stopEngine();
    updateStatus('paused');
    configRef.current.onFailed(message);
  }, [updateStatus]);

  // Declared with a ref so chunk callbacks can schedule the next chunk / a voice-less retry.
  const speakChunkRef = useRef<(session: number, index: number, useVoice: boolean) => void>(() => undefined);
  const restartRef = useRef<(position: number, useVoice: boolean) => Promise<boolean>>(async () => false);

  speakChunkRef.current = (session: number, index: number, useVoice: boolean) => {
    if (session !== sessionRef.current) return;
    const chunk = chunksRef.current[index];
    if (!chunk || queuedRef.current.has(index)) return;
    queuedRef.current.add(index);
    const voice = useVoice ? configRef.current.getVoice() : null;
    const isStale = () => session !== sessionRef.current;
    const options: Speech.SpeechOptions = {
      language: voice?.language || configRef.current.getFallbackLang(),
      pitch: 1,
      rate: configRef.current.getRate(),
      onStart: () => {
        if (isStale()) return;
        clearStartTimer();
        if (statusRef.current !== 'speaking') updateStatus('speaking');
        if (chunk.start > positionRef.current || index === 0) {
          positionRef.current = chunk.start;
          if (mountedRef.current) setCurrentRange(getWordRangeAt(configRef.current.getText(), chunk.start));
          configRef.current.onProgress(chunk.start);
        }
        // Queue the following chunk right away so there is no pause between chunks.
        speakChunkRef.current(session, index + 1, useVoice);
      },
      onBoundary: (event: unknown) => {
        if (isStale()) return;
        const charIndex = typeof (event as { charIndex?: unknown })?.charIndex === 'number' ? (event as { charIndex: number }).charIndex : -1;
        if (charIndex < 0) return;
        const position = Math.min(chunk.end, chunk.start + charIndex);
        const range = getWordRangeAt(configRef.current.getText(), position);
        positionRef.current = range ? range.start : position;
        if (mountedRef.current) setCurrentRange(range);
        configRef.current.onProgress(positionRef.current);
      },
      onDone: () => {
        if (isStale()) return;
        if (index >= chunksRef.current.length - 1) {
          sessionRef.current += 1;
          clearStartTimer();
          positionRef.current = 0;
          if (mountedRef.current) setCurrentRange(null);
          updateStatus('idle');
          configRef.current.onFinished();
          return;
        }
        const next = chunksRef.current[index + 1];
        if (next && next.start > positionRef.current) {
          positionRef.current = next.start;
          configRef.current.onProgress(next.start);
        }
        if (!queuedRef.current.has(index + 1)) speakChunkRef.current(session, index + 1, useVoice);
      },
      onStopped: () => {
        // We bump the session before stopping ourselves, so a current-session stop came from outside.
        if (isStale()) return;
        sessionRef.current += 1;
        clearStartTimer();
        updateStatus('paused');
        configRef.current.onInterrupted?.();
      },
      onError: () => {
        if (isStale()) return;
        if (useVoice && statusRef.current === 'starting') {
          // The chosen voice may be missing on this device: retry once with the system voice.
          void restartRef.current(chunk.start, false);
          return;
        }
        failSession(session, 'Metin okunurken bir sorun oluştu. Ses ayarlarını kontrol edin.');
      },
    };
    if (voice?.identifier) options.voice = voice.identifier;
    try {
      Speech.speak(chunk.text, options);
    } catch {
      failSession(session, 'Metin okuma başlatılamadı.');
    }
  };

  restartRef.current = async (position: number, useVoice: boolean) => {
    const text = configRef.current.getText();
    if (!text.trim()) return false;
    sessionRef.current += 1;
    const session = sessionRef.current;
    clearStartTimer();
    queuedRef.current = new Set();
    const safePosition = position >= 0 && position < text.length ? position : 0;
    const chunks = buildSpeechChunks(text, safePosition, CHUNK_LENGTH);
    if (!chunks.length) {
      updateStatus('idle');
      return false;
    }
    chunksRef.current = chunks;
    positionRef.current = chunks[0].start;
    if (mountedRef.current) setCurrentRange(getWordRangeAt(text, chunks[0].start));
    updateStatus('starting');
    try {
      await Speech.stop();
    } catch {
      // ignore
    }
    if (session !== sessionRef.current) return false;
    speakChunkRef.current(session, 0, useVoice);
    startTimerRef.current = setTimeout(() => {
      startTimerRef.current = null;
      if (session !== sessionRef.current || statusRef.current !== 'starting') return;
      Speech.isSpeakingAsync()
        .then((speaking) => {
          if (session !== sessionRef.current || statusRef.current !== 'starting') return;
          if (speaking) {
            updateStatus('speaking');
            return;
          }
          if (useVoice) {
            void restartRef.current(positionRef.current, false);
            return;
          }
          failSession(session, 'Ses motoru yanıt vermedi. Cihazın metin okuma (TTS) ayarlarını kontrol edin.');
        })
        .catch(() => undefined);
    }, START_GUARD_MS);
    return true;
  };

  /** Starts (or restarts) reading at `position`. */
  const start = useCallback((position: number) => restartRef.current(position, true), []);

  const halt = useCallback((toIdle: boolean) => {
    sessionRef.current += 1;
    clearStartTimer();
    stopEngine();
    updateStatus(toIdle ? 'idle' : 'paused');
    if (toIdle && mountedRef.current) setCurrentRange(null);
    return positionRef.current;
  }, [updateStatus]);

  const pause = useCallback(() => halt(false), [halt]);
  const stop = useCallback(() => halt(true), [halt]);

  const restartIfActive = useCallback(() => {
    if (statusRef.current === 'speaking' || statusRef.current === 'starting') {
      void restartRef.current(positionRef.current, true);
    }
  }, []);

  const preview = useCallback((voice: { identifier: string; language: string }, sample: string, rate: number) => {
    if (statusRef.current === 'speaking' || statusRef.current === 'starting') return;
    Speech.stop()
      .catch(() => undefined)
      .then(() => {
        if (statusRef.current === 'speaking' || statusRef.current === 'starting') return;
        Speech.speak(sample, { voice: voice.identifier, language: voice.language, rate });
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      if (startTimerRef.current) clearTimeout(startTimerRef.current);
      Speech.stop().catch(() => undefined);
    };
  }, []);

  return { status, currentRange, positionRef, start, pause, stop, restartIfActive, preview };
}
