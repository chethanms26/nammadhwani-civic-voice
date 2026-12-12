"use client";

import { useRef, useState } from "react";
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
  tickets: Ticket[];
  language: Lang;
  activeTicketId?: string;
  onSpeak: (text: string, lang: Lang) => void;
}

const SAMPLE_QUESTIONS = [
  "Check my ticket status",
  "Which department handles streetlights?",
  "Who is the officer for Indiranagar?",
];

export default function VoiceAssistantBox({ tickets, language, activeTicketId, onSpeak }: Props) {
  const [question, setQuestion] = useState("");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState("");
  const recRef = useRef<Recognition | null>(null);

  const askQuestion = async (qText: string) => {
    const clean = qText.trim();
    if (!clean) return;
    setQuestion(clean);
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: clean,
          language,
          activeTicketId,
          clientTickets: tickets,
        }),
      });
      const data = (await res.json()) as { answer?: string; error?: string };
      if (!res.ok || !data.answer) {
        throw new Error(data.error ?? "Could not answer question.");
      }
      setAnswer(data.answer);
      onSpeak(data.answer, language);
    } catch (err) {
      setAnswer(err instanceof Error ? err.message : "Could not answer question.");
    } finally {
      setBusy(false);
    }
  };

  const toggleVoice = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setAnswer("Voice input unavailable in this browser. Type your question or tap a chip below.");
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
        setListening(false);
        void askQuestion(trimmed);
      };
      rec.onerror = () => {
        setListening(false);
        setAnswer("Could not capture voice. Type your question or tap a chip below.");
      };
      rec.onend = () => setListening(false);
      rec.start();
      recRef.current = rec;
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  return (
    <section className="card" aria-label="Voice status check and civic Q&A">
      <h2>Ask NammaDhwani (Status &amp; Civic Q&amp;A)</h2>
      <p className="mic-hint" style={{ margin: "0 0 10px" }}>
        Check ticket status by voice or ask about departments and ward contacts (illustrative civic routing).
      </p>

      <div className="presets" style={{ marginBottom: 10 }}>
        {SAMPLE_QUESTIONS.map((q) => (
          <button key={q} type="button" className="chip" onClick={() => void askQuestion(q)} disabled={busy}>
            {q}
          </button>
        ))}
      </div>

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={toggleVoice} disabled={busy}>
          {listening ? "■ Listening…" : "🎙 Ask by voice"}
        </button>
        <input
          type="text"
          className="confirm-input"
          aria-label="Civic question or status check"
          placeholder="Ask status of BBMP-2026-1042 or which department handles streetlights..."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button
          type="button"
          className="btn primary-sm"
          disabled={busy || !question.trim()}
          onClick={() => void askQuestion(question)}
        >
          {busy ? "Checking…" : "Ask"}
        </button>
      </div>

      {answer && (
        <div className="dup" role="status" style={{ marginTop: 10, marginBottom: 0 }}>
          🔊 {answer}
        </div>
      )}
    </section>
  );
}
