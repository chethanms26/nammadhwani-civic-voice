"use client";

import { useRef, useState } from "react";
import { applyRefinedTicketInStore } from "@/lib/ticketStore";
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
  onRefined?: (ticket: Ticket) => void;
}

export default function VoiceRefineBox({ ticket, language, onSpeak, onRefined }: Props) {
  const [instruction, setInstruction] = useState("");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const recRef = useRef<Recognition | null>(null);

  const runRefine = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await fetch("/api/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticketId: ticket.ticketId,
          instruction: clean,
          language,
          ticketSnapshot: ticket,
        }),
      });
      const data = (await res.json()) as {
        ticket?: Ticket;
        patchedFields?: string[];
        reply?: string;
        error?: string;
      };
      if (!res.ok || !data.ticket) {
        throw new Error(data.error ?? "Could not refine ticket.");
      }
      applyRefinedTicketInStore(data.ticket);
      onRefined?.(data.ticket);
      const patched = data.patchedFields?.length ? ` (${data.patchedFields.join(", ")})` : "";
      setStatusMsg(`Refined${patched}: ${data.reply ?? "Ticket updated."}`);
      setInstruction("");
      if (data.reply) onSpeak(data.reply, language);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Could not refine ticket.");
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
      setStatusMsg("Voice input unavailable in this browser. Type your refinement below.");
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
        setInstruction(trimmed);
        setListening(false);
        void runRefine(trimmed);
      };
      rec.onerror = () => {
        setListening(false);
        setStatusMsg("Could not capture voice. Type your refinement below.");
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
    <div className="refine-box" role="region" aria-label="Refine ticket by voice">
      <div>
        <strong>Refine by voice</strong>
        <div className="mic-hint">
          Say or type a patch (e.g. &quot;change landmark to Electronic City Metro Gate 2 and mark it urgent&quot;).
        </div>
      </div>

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={toggleVoice} disabled={busy}>
          {listening ? "■ Listening…" : "🎙 Speak refinement"}
        </button>
        <input
          type="text"
          className="confirm-input"
          aria-label="Refinement instruction"
          placeholder="change landmark to ... and mark it urgent"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
        />
        <button
          type="button"
          className="btn primary-sm"
          disabled={busy || !instruction.trim()}
          onClick={() => void runRefine(instruction)}
        >
          {busy ? "Updating…" : "Apply"}
        </button>
      </div>

      {statusMsg && <div className="mic-hint" style={{ color: "var(--ink)" }}>{statusMsg}</div>}
    </div>
  );
}
