"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { LANG_META, type Lang, type ReportResponse, type Ticket } from "@/lib/types";

const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => <div className="map-loading">Loading map…</div>,
});

interface Loc {
  lat: number;
  lng: number;
  address: string;
  source: string;
}

const PRESETS: Array<{ label: string; lat: number; lng: number; address: string }> = [
  { label: "Indiranagar 100ft Rd", lat: 12.9784, lng: 77.6408, address: "100 Feet Road, Indiranagar, Bengaluru" },
  { label: "Koramangala 4th Block", lat: 12.9352, lng: 77.6245, address: "4th Block, Koramangala, Bengaluru" },
  { label: "Jayanagar 4th Block", lat: 12.9279, lng: 77.5836, address: "4th Block, Jayanagar, Bengaluru" },
];

// Minimal typings for the (non-standard) Web Speech recognition API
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

async function reverseGeocode(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${lat}&lon=${lng}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok) throw new Error("geocode failed");
    const data = (await res.json()) as { display_name?: string };
    return data.display_name ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

const DEMO_BADGE = "Running in Zero-Key Demo Mode — Add GEMINI_API_KEY in .env for live AI";

export default function Home() {
  const [language, setLanguage] = useState<Lang>("en");
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loc, setLoc] = useState<Loc | null>(null);
  const [locStatus, setLocStatus] = useState("Detecting your location…");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ReportResponse | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);

  const fetchTickets = useCallback(async () => {
    try {
      const res = await fetch("/api/tickets", { cache: "no-store" });
      const data = (await res.json()) as { tickets: Ticket[]; demoMode: boolean };
      setTickets(data.tickets);
      setDemoMode(data.demoMode);
    } catch {
      /* map just stays as is */
    }
  }, []);

  useEffect(() => {
    void fetchTickets();
  }, [fetchTickets]);

  // Auto-detect GPS location once
  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setLocStatus("GPS not available. Pick a test location below.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setLoc({ lat: latitude, lng: longitude, address: "", source: "gps" });
        setLocStatus("Looking up address…");
        const address = await reverseGeocode(latitude, longitude);
        setLoc({ lat: latitude, lng: longitude, address, source: "gps" });
        setLocStatus("Using your GPS location");
      },
      () => setLocStatus("Location blocked. Pick a test location below."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  const speak = useCallback((text: string, lang: Lang) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LANG_META[lang].speech;
    const voice = window.speechSynthesis
      .getVoices()
      .find((v) => v.lang.replace("_", "-").toLowerCase() === u.lang.toLowerCase());
    if (voice) u.voice = voice;
    window.speechSynthesis.speak(u);
  }, []);

  const startRecognition = () => {
    const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = LANG_META[language].speech;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        let text = "";
        for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript + " ";
        setTranscript(text.trim());
      };
      rec.onerror = () => undefined;
      rec.onend = () => undefined;
      rec.start();
      recognitionRef.current = rec;
    } catch {
      /* preview is optional */
    }
  };

  const startRecording = async () => {
    setError("");
    setTranscript("");
    setAudioBlob(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setAudioBlob(new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" }));
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
      startRecognition();
    } catch {
      setError("Microphone unavailable or permission denied. You can still submit with a photo and location.");
    }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
    recognitionRef.current?.stop();
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    setRecording(false);
  };

  const onImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(file);
    setImagePreview(file ? URL.createObjectURL(file) : null);
  };

  const selectPreset = (p: (typeof PRESETS)[number]) => {
    setLoc({ lat: p.lat, lng: p.lng, address: p.address, source: p.label });
    setLocStatus(`Using test location: ${p.label}`);
  };

  const submit = async () => {
    if (!loc) return;
    setLoading(true);
    setError("");
    setResult(null);
    setCopied(false);
    try {
      const fd = new FormData();
      fd.append("lat", String(loc.lat));
      fd.append("lng", String(loc.lng));
      fd.append("address", loc.address);
      fd.append("language", language);
      fd.append("liveTranscript", transcript);
      if (audioBlob) fd.append("audio", audioBlob, "report.webm");
      if (imageFile) fd.append("image", imageFile, imageFile.name);
      const res = await fetch("/api/report", { method: "POST", body: fd });
      const data = (await res.json()) as ReportResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      setResult(data);
      setFocus({ lat: data.ticket.lat, lng: data.ticket.lng });
      setDemoMode(data.mode !== "live");
      void fetchTickets();
      speak(data.regionalConfirmationReply, data.language);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const copyComplaint = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.ticket.formalEnglishComplaint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy. Select the text and copy it manually.");
    }
  };

  const whatsappHref = result
    ? `https://wa.me/?text=${encodeURIComponent(
        `${result.ticket.formalEnglishComplaint}\n\nTicket: ${result.ticket.ticketId}\nWard ${result.ticket.wardInfo.wardNo} ${result.ticket.wardInfo.wardName} (${result.ticket.wardInfo.zone})`,
      )}`
    : "#";

  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  return (
    <>
      <header className="topbar">
        <h1>NammaDhwani</h1>
        <select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
          {(Object.keys(LANG_META) as Lang[]).map((l) => (
            <option key={l} value={l}>
              {LANG_META[l].label}
            </option>
          ))}
        </select>
      </header>

      <main className="wrap">
        {demoMode && <div className="badge-demo">{DEMO_BADGE}</div>}

        <section className="card" aria-label="Report an issue">
          <div className="mic-zone">
            <button
              type="button"
              className={`mic${recording ? " rec" : ""}`}
              onClick={recording ? stopRecording : startRecording}
              aria-label={recording ? "Stop recording" : "Tap to speak"}
            >
              {recording ? "■" : "🎙"}
            </button>
            {recording ? (
              <div className="timer" aria-live="polite">Recording {mm}:{ss}</div>
            ) : (
              <div className="mic-hint">{audioBlob ? "Recorded. Tap to record again." : "Tap and describe the problem"}</div>
            )}
            {audioBlob && !recording && <div className="audio-ok">Voice note ready ({Math.round(audioBlob.size / 1024)} KB)</div>}
            <div className={`transcript${transcript ? "" : " empty"}`} aria-live="polite">
              {transcript || "Live transcript appears here (if your browser supports it)"}
            </div>
          </div>

          <div className="row" style={{ marginBottom: 14 }}>
            <label className="btn">
              📷 {imageFile ? "Change photo" : "Snap or upload photo"}
              <input className="file-input" type="file" accept="image/*" capture="environment" onChange={onImage} />
            </label>
            {imagePreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="thumb" src={imagePreview} alt="Issue preview" />
            )}
          </div>

          <p className="loc">
            📍 {locStatus}
            {loc?.address ? ` — ${loc.address}` : loc ? ` — ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}` : ""}
          </p>
          <div className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`chip${loc?.source === p.label ? " on" : ""}`}
                onClick={() => selectPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>

          {error && <div className="error" role="alert" style={{ marginTop: 12 }}>{error}</div>}

          <div style={{ marginTop: 14 }}>
            <button type="button" className="btn primary" onClick={submit} disabled={!loc || loading || recording}>
              {loading ? "Creating ticket…" : "Create complaint ticket"}
            </button>
            {!loc && <div className="mic-hint" style={{ marginTop: 6 }}>Waiting for a location. Allow GPS or pick a test location.</div>}
          </div>
        </section>

        {result && (
          <section className="card" aria-label="Complaint ticket">
            <div className="ticket-head">
              <div>
                <div className="ticket-id">{result.ticket.ticketId}</div>
                <div className="mic-hint">{result.ticket.category}</div>
              </div>
              <span className={`sev ${result.ticket.severity}`}>{result.ticket.severity} severity</span>
            </div>

            {result.isDuplicateMerged && (
              <div className="dup" role="status">
                Already reported nearby. Your report was merged into this ticket. {result.ticket.reportCount} citizens have now reported it.
              </div>
            )}

            <p className="meta"><b>Landmark:</b> {result.ticket.landmark}</p>

            <div className="ward">
              <div><b>Ward {result.ticket.wardInfo.wardNo} · {result.ticket.wardInfo.wardName}</b> ({result.ticket.wardInfo.zone})</div>
              <div>{result.ticket.wardInfo.officer}</div>
              <div>
                <a href={`tel:${result.ticket.wardInfo.contact.replace(/\s+/g, "")}`}>{result.ticket.wardInfo.contact}</a>
              </div>
            </div>

            <div className="complaint">{result.ticket.formalEnglishComplaint}</div>
            <p className="reply">🔊 {result.regionalConfirmationReply}</p>

            <div className="actions">
              <button type="button" className="btn" onClick={copyComplaint}>{copied ? "Copied" : "Copy formal complaint"}</button>
              <a className="btn wa" href={whatsappHref} target="_blank" rel="noopener noreferrer">Share via WhatsApp</a>
              <button type="button" className="btn" onClick={() => speak(result.regionalConfirmationReply, result.language)}>Replay voice</button>
            </div>
          </section>
        )}

        <section className="card" aria-label="Neighbourhood map">
          <h2>Live neighbourhood map</h2>
          <MapView tickets={tickets} focus={focus} />
          <div className="legend">
            <span><i className="dot" style={{ background: "var(--high)" }} />High</span>
            <span><i className="dot" style={{ background: "var(--medium)" }} />Medium</span>
            <span><i className="dot" style={{ background: "var(--low)" }} />Low</span>
            <span>Number = reports</span>
          </div>
        </section>
      </main>
    </>
  );
}
