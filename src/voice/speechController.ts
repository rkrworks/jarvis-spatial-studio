interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  const w = window as unknown as Record<string, SpeechCtor | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return typeof window !== 'undefined' && getSpeechCtor() !== null;
}

export class SpeechController {
  private recognition: SpeechRecognitionLike | null = null;
  private listening = false;
  private onTranscript: (text: string, isFinal: boolean) => void;
  private onState: (listening: boolean, error?: string) => void;

  constructor(
    onTranscript: (text: string, isFinal: boolean) => void,
    onState: (listening: boolean, error?: string) => void,
  ) {
    this.onTranscript = onTranscript;
    this.onState = onState;
  }

  isListening(): boolean {
    return this.listening;
  }

  start(): boolean {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      this.onState(false, 'Speech recognition is unavailable in this browser. Use the command input box instead.');
      return false;
    }
    this.stop();
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      const idx = ev.results.length - 1;
      if (idx < 0) return;
      const result = ev.results[idx];
      const text = result[0]?.transcript ?? '';
      if (text) this.onTranscript(text, Boolean(result.isFinal));
    };
    rec.onerror = (ev) => {
      this.listening = false;
      this.onState(false, ev.error === 'not-allowed' ? 'Microphone permission denied.' : `Speech error: ${ev.error}`);
    };
    rec.onend = () => {
      this.listening = false;
      this.onState(false);
    };
    this.recognition = rec;
    try {
      rec.start();
      this.listening = true;
      this.onState(true);
      return true;
    } catch {
      this.listening = false;
      this.onState(false, 'Could not start speech recognition.');
      return false;
    }
  }

  stop(): void {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    if (this.listening) {
      this.listening = false;
      this.onState(false);
    }
  }
}
