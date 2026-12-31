import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles, X } from 'lucide-react';
import { parseVoiceCommand } from '../voice/commandParser';
import { interpretCommandWithGemini } from '../voice/geminiClient';
import { isSpeechRecognitionSupported, SpeechController } from '../voice/speechController';
import { executeSafeCommand } from '../interaction/commandExecutor';
import { useSceneStore } from '../scene/sceneStore';

const EXAMPLES = [
  'Create a cube',
  'Set its width to 20 cm',
  'Rotate it 45 degrees',
  'Duplicate the selected object',
  'Measure the distance',
  'Show the volume',
  'Make this symmetrical',
  'Undo that',
];

export function VoiceModal() {
  const voiceOpen = useSceneStore((s) => s.voiceOpen);
  const setVoiceOpen = useSceneStore((s) => s.setVoiceOpen);
  const unit = useSceneStore((s) => s.getActiveWorkspace().unit);

  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState('');
  const [lastReply, setLastReply] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [useGemini, setUseGemini] = useState(false);
  const [busy, setBusy] = useState(false);

  const speechRef = useRef<SpeechController | null>(null);
  const supported = isSpeechRecognitionSupported();

  useEffect(() => {
    speechRef.current = new SpeechController(
      (text, isFinal) => {
        setInput(text);
        if (isFinal) {
          void runCommand(text);
        }
      },
      (isOn, err) => {
        setListening(isOn);
        if (err) setSpeechError(err);
      },
    );
    return () => speechRef.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!voiceOpen) return null;

  const runCommand = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setSpeechError('');
    setBusy(true);
    try {
      let cmd = parseVoiceCommand(text, unit);
      if (!cmd && useGemini && geminiKey.trim()) {
        cmd = await interpretCommandWithGemini(text, geminiKey);
      }
      if (!cmd) {
        setLastReply('Command not recognized. Try one of the examples below or enable optional Gemini parsing.');
        return;
      }
      const res = executeSafeCommand(cmd);
      setLastReply(res.message);
      setInput('');
    } catch (err) {
      setLastReply(err instanceof Error ? err.message : 'Command execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const toggleMic = () => {
    if (listening) {
      speechRef.current?.stop();
    } else {
      setSpeechError('');
      speechRef.current?.start();
    }
  };

  return (
    <div className="command-bar" role="dialog" aria-label="Voice and natural language commands">
      <div className="command-bar__head">
        <span className="command-bar__title">Voice &amp; Command Console</span>
        <button type="button" className="icon-xs" onClick={() => setVoiceOpen(false)} aria-label="Close command console">
          <X size={14} />
        </button>
      </div>

      <form
        className="command-bar__form"
        onSubmit={(e) => {
          e.preventDefault();
          void runCommand(input);
        }}
      >
        <button
          type="button"
          className={`btn btn--icon ${listening ? 'btn--active' : ''}`}
          onClick={toggleMic}
          disabled={!supported}
          title={supported ? 'Toggle microphone' : 'Speech API unavailable in this browser'}
          aria-label={listening ? 'Stop listening' : 'Start voice input'}
        >
          {listening ? <MicOff size={15} /> : <Mic size={15} />}
        </button>
        <label htmlFor="cmd-input" className="sr-only">Command text</label>
        <input
          id="cmd-input"
          className="cmd-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Say or type e.g. "Set its width to 20 cm"'
          autoFocus
        />
        <button type="submit" className="btn btn--primary btn--compact" disabled={busy || !input.trim()}>
          <Send size={13} /> Run
        </button>
      </form>

      {!supported && (
        <div className="hint-text">Browser speech recognition is unavailable here; text commands work identically offline.</div>
      )}
      {speechError && <div className="err-text">{speechError}</div>}
      {lastReply && <div className="reply-text">{lastReply}</div>}

      <div className="chip-row">
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" className="chip-btn" onClick={() => void runCommand(ex)}>
            {ex}
          </button>
        ))}
      </div>

      <div className="gemini-row">
        <label className="check-row">
          <input type="checkbox" checked={useGemini} onChange={(e) => setUseGemini(e.target.checked)} />
          <Sparkles size={12} />
          <span>Optional Gemini fallback (text-only, never sends webcam frames)</span>
        </label>
        {useGemini && (
          <input
            type="password"
            className="input-text"
            placeholder="Paste Gemini API key (memory-only for this session)"
            value={geminiKey}
            onChange={(e) => setGeminiKey(e.target.value)}
            autoComplete="off"
          />
        )}
      </div>
    </div>
  );
}
