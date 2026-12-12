"use client";

import { useRef, useState } from "react";
import { CONFIRM_SPOKEN_ACK, parseConfirmAnswer, type ConfirmDecision } from "@/lib/confirm";
import { updateTicketStatusInStore } from "@/lib/ticketStore";
import { LANG_META, type Lang, type Ticket } from "@/lib/types";

interface RecAlt { transcript: string }
interface RecResult { 0: RecAlt }
interface RecEvent { results: ArrayLike<RecResult> }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

interface Props {
  ticket: Ticket;
  language: Lang;
  onSpeak: (text: string, lang: Lang) => void;
  onConfirmed?: (ticket: Ticket, decision: ConfirmDecision) => void;
}

export default function ConfirmResolutionBox({ ticket, language, onSpeak, onConfirmed }: Props) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [feedback, setFeedback] = useState("");
  const recRef = useRef<Recognition | null>(null);

  const applyDecision = (decision: ConfirmDecision) => {
    setFeedback("");
    if (decision === "yes") {
      updateTicketStatusInStore(ticket.ticketId, { status: "RESOLVED", disputed: false });
    } else {
      updateTicketStatusInStore(ticket.ticketId, { status: "OPEN", disputed: true });
    }
    onSpeak(CONFIRM_SPOKEN_ACK[decision][language], language);
    onConfirmed?.(ticket, decision);
  };

  const evaluateText = (text: string) => {
    const decision = parseConfirmAnswer(text);
    if (decision) {
      applyDecision(decision);
      return true;
    }
    setFeedback(`Heard "${text}" — please say Yes / No (or haudu / illa / haan / nahi) or tap a button below.`);
    return false;
  };

  const toggleVoiceConfirm = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    setFeedback("");
    const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setFeedback("Voice recognition unavailable in this browser. Use the text box or tap Yes / No below.");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = LANG_META[language].speech;
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (e) => {
        let text = "";
        for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript + " ";
        const trimmed = text.trim();
        setHeard(trimmed);
        setListening(false);
        evaluateText(trimmed);
      };
      rec.onerror = () => {
        setListening(false);
        setFeedback("Could not capture voice. Use the text box or tap Yes / No below.");
      };
      rec.onend = () => setListening(false);
      rec.start();
      recRef.current = rec;
      setListening(true);
    } catch {
      setListening(false);
      setFeedback("Could not start voice recognition. Tap Yes / No below.");
    }
  };

  return (
    <div className="confirm-box" role="region" aria-label={`Confirm resolution for ${ticket.ticketId}`}>
      <div>
        <strong>Is this fixed?</strong>
        <div className="mic-hint">
          Say Yes / No in {LANG_META[language].name} (e.g. haudu / illa, haan / nahi, yes / no) or tap a button.
        </div>
      </div>

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={toggleVoiceConfirm}>
          {listening ? "■ Listening…" : "🎙 Speak Yes / No"}
        </button>
        <input
          type="text"
          className="confirm-input"
          aria-label="Type voice fallback answer"
          placeholder="Or type: haudu / illa / haan / nahi"
          value={heard}
          onChange={(e) => setHeard(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          disabled={!heard.trim()}
          onClick={() => evaluateText(heard)}
        >
          Check
        </button>
      </div>

      {feedback && <div className="mic-hint" style={{ color: "#991b1b" }}>{feedback}</div>}

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn confirm-yes" onClick={() => applyDecision("yes")}>
          ✓ Yes, it&apos;s fixed
        </button>
        <button type="button" className="btn confirm-no" onClick={() => applyDecision("no")}>
          ✕ No, still not fixed
        </button>
      </div>
    </div>
  );
}
