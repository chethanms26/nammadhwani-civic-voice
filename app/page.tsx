"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ConfirmResolutionBox from "@/components/ConfirmResolutionBox";
import EscalationLadderBox from "@/components/EscalationLadderBox";
import StatusTimeline from "@/components/StatusTimeline";
import TopBar from "@/components/TopBar";
import VoiceAssistantBox from "@/components/VoiceAssistantBox";
import VoiceRefineBox from "@/components/VoiceRefineBox";
import WaveformMeter from "@/components/WaveformMeter";
import { P0_VERIFICATION_ENABLED, P1_WARD_ENABLED, P2_CONFIRM_ENABLED, P3A_VOICE_UX_ENABLED, P3B_REFINE_ENABLED, P4_ESCALATION_ENABLED } from "@/lib/flags";
import {
  fileToDataUrl,
  normalizeTicketStatus,
  readLastCitizenResult,
  saveCitizenSubmission,
  useSyncedTickets,
} from "@/lib/ticketStore";
import { LANG_META, type Lang, type PhotoMismatchError, type ReportResponse } from "@/lib/types";
import {
  buildSpokenTicketSummary,
  checkNeedsClarification,
  detectImmediateSafetyTip,
  getSlaHours,
  resolveFallbackLocationFromText,
  type ImmediateHazardType,
  type MissingType,
} from "@/lib/voiceUx";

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

const LANG_ORDER: Lang[] = ["kn", "hi", "ta", "en"];
const LANG_SHORT: Record<Lang, string> = {
  kn: "ಕನ್ನಡ",
  hi: "हिन्दी",
  ta: "தமிழ்",
  en: "English",
};

function formatShortLocation(address: string): string {
  const parts = address
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^(india|karnataka|bengaluru urban|\d{6})$/i.test(p));
  return parts.slice(0, 2).join(", ") || address;
}

export default function Home() {
  const [language, setLanguage] = useState<Lang>("en");
  const [recording, setRecording] = useState(false);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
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
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null);
  const [clarifiedOnce, setClarifiedOnce] = useState(false);
  const [clarification, setClarification] = useState<{ missingType: MissingType; question: string } | null>(null);
  const [clarificationReply, setClarificationReply] = useState("");
  const [clarifyListening, setClarifyListening] = useState(false);
  const [sarvamConfigured, setSarvamConfigured] = useState(false);
  const [voiceEngine, setVoiceEngine] = useState<"sarvam" | "browser">("browser");

  const { tickets, demoMode, refresh: refreshTickets } = useSyncedTickets();

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const clarifyRecRef = useRef<Recognition | null>(null);
  const pttPressedAtRef = useRef<number>(0);
  const lastSpokenHazardRef = useRef<ImmediateHazardType | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const saved = readLastCitizenResult();
    if (saved) setResult(saved);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/config", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { sarvamConfigured?: boolean } | null) => {
        if (cancelled || !data?.sarvamConfigured) return;
        setSarvamConfigured(true);
        setVoiceEngine("sarvam");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const syncedResultTicket = useMemo(() => {
    if (!result) return null;
    return tickets.find((t) => t.ticketId === result.ticket.ticketId) ?? result.ticket;
  }, [result, tickets]);

  const otherAwaitingTickets = useMemo(() => {
    if (!P2_CONFIRM_ENABLED) return [];
    return tickets.filter(
      (t) =>
        normalizeTicketStatus(t.status) === "AWAITING_CONFIRMATION" &&
        t.ticketId !== syncedResultTicket?.ticketId,
    );
  }, [tickets, syncedResultTicket]);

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
      clarifyRecRef.current?.stop();
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (ttsUrlRef.current) {
        URL.revokeObjectURL(ttsUrlRef.current);
        ttsUrlRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  const speakWithBrowser = useCallback((text: string, lang: Lang) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const target = LANG_META[lang].speech.toLowerCase();
    u.lang = LANG_META[lang].speech;
    const voices = window.speechSynthesis.getVoices();
    const voice =
      voices.find((v) => v.lang.replace("_", "-").toLowerCase() === target) ??
      voices.find((v) => v.lang.replace("_", "-").toLowerCase().startsWith(lang));
    if (voice) u.voice = voice;
    window.speechSynthesis.speak(u);
  }, []);

  const speak = useCallback(
    (text: string, lang: Lang) => {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (ttsUrlRef.current) {
        URL.revokeObjectURL(ttsUrlRef.current);
        ttsUrlRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      if (!sarvamConfigured) {
        speakWithBrowser(text, lang);
        return;
      }

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 5000);

      void fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, languageCode: LANG_META[lang].speech }),
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) throw new Error("Sarvam TTS failed");
          const blob = await res.blob();
          if (blob.size === 0) throw new Error("Empty audio");
          const url = URL.createObjectURL(blob);
          ttsUrlRef.current = url;
          const audio = new Audio(url);
          ttsAudioRef.current = audio;
          audio.onended = () => {
            if (ttsUrlRef.current === url) {
              URL.revokeObjectURL(url);
              ttsUrlRef.current = null;
            }
            if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
          };
          audio.onerror = () => {
            if (ttsUrlRef.current === url) {
              URL.revokeObjectURL(url);
              ttsUrlRef.current = null;
            }
            setVoiceEngine("browser");
            speakWithBrowser(text, lang);
          };
          await audio.play();
          setVoiceEngine("sarvam");
        })
        .catch(() => {
          setVoiceEngine("browser");
          speakWithBrowser(text, lang);
        })
        .finally(() => {
          window.clearTimeout(timeoutId);
        });
    },
    [sarvamConfigured, speakWithBrowser],
  );

  const immediateSafety = useMemo(
    () => (P3A_VOICE_UX_ENABLED ? detectImmediateSafetyTip(transcript, language) : null),
    [transcript, language],
  );

  useEffect(() => {
    if (!P3A_VOICE_UX_ENABLED) return;
    if (!immediateSafety) {
      if (!transcript.trim()) lastSpokenHazardRef.current = null;
      return;
    }
    if (lastSpokenHazardRef.current !== immediateSafety.hazardType) {
      lastSpokenHazardRef.current = immediateSafety.hazardType;
      speak(immediateSafety.tip, language);
    }
  }, [immediateSafety, transcript, language, speak]);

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
      setMediaStream(stream);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setMediaStream(null);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        setAudioBlob(blob);

        if (sarvamConfigured && blob.size > 0) {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 5000);
          const fd = new FormData();
          fd.append("file", blob, "report.webm");
          fd.append("languageCode", LANG_META[language].speech);
          void fetch("/api/stt", { method: "POST", body: fd, signal: controller.signal })
            .then(async (res) => {
              if (!res.ok) throw new Error("Sarvam STT failed");
              const data = (await res.json()) as { transcript?: string };
              if (typeof data.transcript === "string" && data.transcript.trim()) {
                setTranscript(data.transcript.trim());
              }
              setVoiceEngine("sarvam");
            })
            .catch(() => {
              setVoiceEngine("browser");
            })
            .finally(() => {
              window.clearTimeout(timeoutId);
            });
        }
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
      startRecognition();
    } catch {
      setMediaStream(null);
      setError("Microphone unavailable or permission denied. You can still type below or submit with a photo.");
    }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
    recognitionRef.current?.stop();
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    setRecording(false);
    setMediaStream(null);
  };

  const handlePttDown = () => {
    if (recording) return;
    pttPressedAtRef.current = Date.now();
    void startRecording();
  };

  const handlePttUp = () => {
    if (!recording) return;
    if (Date.now() - pttPressedAtRef.current >= 300) {
      stopRecording();
    }
  };

  const startClarifyVoice = () => {
    if (clarifyListening) {
      clarifyRecRef.current?.stop();
      setClarifyListening(false);
      return;
    }
    const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = LANG_META[language].speech;
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (e) => {
        let text = "";
        for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript + " ";
        setClarificationReply(text.trim());
        setClarifyListening(false);
      };
      rec.onerror = () => setClarifyListening(false);
      rec.onend = () => setClarifyListening(false);
      rec.start();
      clarifyRecRef.current = rec;
      setClarifyListening(true);
    } catch {
      setClarifyListening(false);
    }
  };

  const onImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setError("");
    setImageFile(file);
    setImagePreview(file ? URL.createObjectURL(file) : null);
  };

  const loadMismatchTestPhoto = async () => {
    try {
      setError("");
      const res = await fetch("/demo/blank-wall-mismatch.png");
      if (!res.ok) throw new Error("Failed to load test photo");
      const blob = await res.blob();
      const file = new File([blob], "blank-wall-mismatch.png", { type: "image/png" });
      if (imagePreview) URL.revokeObjectURL(imagePreview);
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    } catch {
      setError("Could not load the bundled mismatch test photo.");
    }
  };

  const selectPreset = (p: (typeof PRESETS)[number]) => {
    setLoc({ lat: p.lat, lng: p.lng, address: p.address, source: p.label });
    setLocStatus(`Using test location: ${p.label}`);
  };

  const executeSubmit = async (overrides?: { locOverride?: Loc; transcriptOverride?: string }) => {
    const activeLoc = overrides?.locOverride ?? loc;
    const activeTranscript = overrides?.transcriptOverride ?? transcript;
    if (!activeLoc) return;
    setLoading(true);
    setError("");
    setResult(null);
    setCopied(false);
    try {
      const fd = new FormData();
      fd.append("lat", String(activeLoc.lat));
      fd.append("lng", String(activeLoc.lng));
      fd.append("address", activeLoc.address);
      fd.append("language", language);
      fd.append("liveTranscript", activeTranscript);
      if (audioBlob) fd.append("audio", audioBlob, "report.webm");
      if (imageFile) fd.append("image", imageFile, imageFile.name);
      const res = await fetch("/api/report", { method: "POST", body: fd });
      const data = (await res.json()) as (ReportResponse & Partial<PhotoMismatchError> & { error?: string });
      if (!res.ok) {
        if (P0_VERIFICATION_ENABLED && data.code === "PHOTO_MISMATCH") {
          const prompt = data.spokenPrompt || "Please retake a clear photo of the issue.";
          setError(`Photo mismatch: ${data.verificationNote || data.error} ${prompt}`);
          speak(prompt, "en");
          return;
        }
        throw new Error(data.error ?? "Request failed");
      }
      const originalPhotoUrl = imageFile ? await fileToDataUrl(imageFile).catch(() => undefined) : undefined;
      saveCitizenSubmission(data, {
        originalPhotoUrl,
        citizenTranscript: activeTranscript.trim() || undefined,
      });
      setResult(data);
      setFocus({ lat: data.ticket.lat, lng: data.ticket.lng });
      setClarifiedOnce(false);
      setClarification(null);
      setClarificationReply("");
      lastSpokenHazardRef.current = null;
      void refreshTickets();
      const spokenSummary = P3A_VOICE_UX_ENABLED
        ? buildSpokenTicketSummary(data.ticket, data.regionalConfirmationReply, data.language)
        : data.regionalConfirmationReply;
      speak(spokenSummary, data.language);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const submit = async () => {
    if (P3A_VOICE_UX_ENABLED) {
      const check = checkNeedsClarification({
        hasLocation: Boolean(loc),
        transcript,
        hasAudio: Boolean(audioBlob),
        hasImage: Boolean(imageFile),
        clarifiedOnce,
        language,
      });
      if (check.needsClarification && check.missingType) {
        setClarification({ missingType: check.missingType, question: check.question });
        speak(check.question, language);
        return;
      }
    }
    await executeSubmit();
  };

  const submitWithClarification = async () => {
    const reply = clarificationReply.trim();
    const mergedTranscript = [transcript.trim(), reply].filter(Boolean).join(" — ");
    if (reply) setTranscript(mergedTranscript);

    let activeLoc = loc;
    if (!activeLoc && clarification?.missingType === "location") {
      const resolved = resolveFallbackLocationFromText(reply);
      activeLoc = { ...resolved, source: "clarified" };
      setLoc(activeLoc);
      setLocStatus(`Using clarified location: ${resolved.address}`);
    }

    setClarifiedOnce(true);
    setClarification(null);
    setClarificationReply("");
    await executeSubmit({
      locOverride: activeLoc ?? undefined,
      transcriptOverride: mergedTranscript,
    });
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
      <TopBar active="citizen" />

      <main className="wrap">
        <div className="lang-row" role="radiogroup" aria-label="Language">
          {LANG_ORDER.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={language === l}
              className={`lang-chip${language === l ? " on" : ""}`}
              onClick={() => setLanguage(l)}
            >
              {LANG_SHORT[l]}
            </button>
          ))}
        </div>

        <div className="status-badges">
          <span className="voice-badge">{voiceEngine === "sarvam" ? "Voice: Sarvam" : "Voice: Browser"}</span>
          {demoMode && <div className="badge-demo">{DEMO_BADGE}</div>}
        </div>

        <section className="card hero-card" aria-label="Report an issue">
          <p className="hero-tagline">Speak up in your language. We route it to your ward.</p>
          <div className="mic-zone">
            <button
              type="button"
              className={`mic${recording ? " rec" : ""}`}
              onClick={recording ? stopRecording : startRecording}
              aria-label={recording ? "Stop recording" : "Tap to speak"}
            >
              {recording ? "■" : "🎙"}
            </button>
            {P3A_VOICE_UX_ENABLED && (
              <>
                <WaveformMeter stream={mediaStream} active={recording} />
                <div className="row" style={{ gap: 8, justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn ptt-btn"
                    onPointerDown={handlePttDown}
                    onPointerUp={handlePttUp}
                    onPointerCancel={handlePttUp}
                    disabled={recording}
                  >
                    🎙 Push-to-Talk
                  </button>
                  <button
                    type="button"
                    className="btn stop-btn"
                    onClick={stopRecording}
                    disabled={!recording}
                  >
                    ■ Stop
                  </button>
                </div>
              </>
            )}
            {recording ? (
              <div className="timer" aria-live="polite">Recording {mm}:{ss}</div>
            ) : (
              <div className="mic-hint">{audioBlob ? "Recorded. Tap to record again." : "Tap or hold Push-to-Talk to describe the problem"}</div>
            )}
            {audioBlob && !recording && <div className="audio-ok">Voice note ready ({Math.round(audioBlob.size / 1024)} KB)</div>}
            <div className={`transcript${transcript ? "" : " empty"}`} aria-live="polite">
              {transcript || "Live transcript appears here (if your browser supports it)"}
            </div>
            {P3A_VOICE_UX_ENABLED && (
              <div className="typed-wrap">
                <label htmlFor="typed-complaint" className="typed-label">
                  Noisy hall? Type or edit complaint (works offline)
                </label>
                <textarea
                  id="typed-complaint"
                  className="typed-fallback"
                  rows={2}
                  placeholder="e.g. live wire sparking near Indiranagar metro, or open manhole..."
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                />
              </div>
            )}
          </div>

          {P3A_VOICE_UX_ENABLED && immediateSafety && (
            <div className="advisory CRITICAL" role="alert" style={{ marginBottom: 12 }}>
              <b>Immediate Safety Tip:</b> {immediateSafety.tip}
            </div>
          )}

          <div className="row" style={{ marginBottom: 14 }}>
            <label className="btn">
              📷 {imageFile ? "Change photo" : "Snap or upload photo"}
              <input className="file-input" type="file" accept="image/*" capture="environment" onChange={onImage} />
            </label>
            {P0_VERIFICATION_ENABLED && (
              <button type="button" className="chip" onClick={loadMismatchTestPhoto}>
                🧪 Test mismatch photo
              </button>
            )}
            {imagePreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="thumb" src={imagePreview} alt="Issue preview" />
            )}
          </div>

          <div className="loc-card">
            <p className="loc">
              📍 {locStatus}
              {loc?.address
                ? ` — ${formatShortLocation(loc.address)}`
                : loc
                  ? ` — ${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`
                  : ""}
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
          </div>

          {P3A_VOICE_UX_ENABLED && clarification && (
            <div className="clarify-box" role="region" aria-label="Quick follow-up clarification">
              <div>
                <strong>Quick clarification (1 question):</strong>
                <div style={{ marginTop: 4 }}>{clarification.question}</div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn" onClick={startClarifyVoice}>
                  {clarifyListening ? "■ Listening…" : "🎙 Speak reply"}
                </button>
                <input
                  type="text"
                  className="confirm-input"
                  aria-label="Clarification reply"
                  placeholder={
                    clarification.missingType === "location"
                      ? "e.g. Indiranagar 100ft Rd"
                      : "e.g. Deep pothole near bus stop"
                  }
                  value={clarificationReply}
                  onChange={(e) => setClarificationReply(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn primary"
                onClick={() => void submitWithClarification()}
                disabled={loading}
              >
                {loading ? "Creating ticket…" : "Merge reply & Create ticket"}
              </button>
            </div>
          )}

          {error && <div className="error" role="alert" style={{ marginTop: 12 }}>{error}</div>}

          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              className="btn primary"
              onClick={submit}
              disabled={loading || recording || Boolean(clarification) || (P3A_VOICE_UX_ENABLED ? !loc && clarifiedOnce : !loc)}
            >
              {loading ? "Creating ticket…" : "Create complaint ticket"}
            </button>
            {!loc && !clarification && (
              <div className="mic-hint" style={{ marginTop: 6 }}>
                {P3A_VOICE_UX_ENABLED
                  ? "Pick a test location or tap Create complaint ticket to enter a landmark."
                  : "Waiting for a location. Allow GPS or pick a test location."}
              </div>
            )}
          </div>
        </section>

        {result && syncedResultTicket && (
          <section className="card" aria-label="Complaint ticket">
            <div className="ticket-head">
              <div>
                <div className="ticket-id">{syncedResultTicket.ticketId}</div>
                <div className="mic-hint">{syncedResultTicket.category}</div>
              </div>
              <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                {P1_WARD_ENABLED && (
                  <span className={`status-pill ${normalizeTicketStatus(syncedResultTicket.status)}`}>
                    {normalizeTicketStatus(syncedResultTicket.status).replace(/_/g, " ")}
                  </span>
                )}
                {P2_CONFIRM_ENABLED && syncedResultTicket.disputed && (
                  <span className="status-pill DISPUTED">DISPUTED</span>
                )}
                {P0_VERIFICATION_ENABLED ? (
                  <>
                    <span className={`sev ${syncedResultTicket.hazardLevel}`}>{syncedResultTicket.hazardLevel}</span>
                    {syncedResultTicket.slaHours && (
                      <span className="sla-pill">{syncedResultTicket.slaHours}h SLA</span>
                    )}
                  </>
                ) : (
                  <span className={`sev ${syncedResultTicket.severity}`}>{syncedResultTicket.severity} severity</span>
                )}
              </div>
            </div>

            {P2_CONFIRM_ENABLED && syncedResultTicket.disputed && (
              <div className="error" role="alert" style={{ marginTop: 10 }}>
                Ticket reopened and flagged as <b>DISPUTED</b> on the Ward Officer dashboard.
              </div>
            )}

            <StatusTimeline status={normalizeTicketStatus(syncedResultTicket.status)} />

            {P2_CONFIRM_ENABLED &&
              normalizeTicketStatus(syncedResultTicket.status) === "AWAITING_CONFIRMATION" && (
                <ConfirmResolutionBox
                  ticket={syncedResultTicket}
                  language={language}
                  onSpeak={speak}
                  onConfirmed={(t) => setFocus({ lat: t.lat, lng: t.lng })}
                />
              )}

            {result.isDuplicateMerged && (
              <div className="dup" role="status">
                Already reported nearby. Your report was merged into this ticket ({syncedResultTicket.reportCount} report
                {syncedResultTicket.reportCount === 1 ? "" : "s"} on ticket
                {P0_VERIFICATION_ENABLED &&
                syncedResultTicket.clusterReportCount &&
                syncedResultTicket.clusterReportCount >= 3
                  ? `; ${syncedResultTicket.clusterReportCount} within 100m — escalated to CRITICAL 24h SLA`
                  : ""}
                ).
              </div>
            )}

            {P0_VERIFICATION_ENABLED &&
              !result.isDuplicateMerged &&
              syncedResultTicket.hazardLevel === "CRITICAL" &&
              syncedResultTicket.clusterReportCount &&
              syncedResultTicket.clusterReportCount >= 3 && (
                <div className="dup" role="status">
                  Cluster escalated to CRITICAL (24h SLA): {syncedResultTicket.clusterReportCount} reports within 100m.
                </div>
              )}

            {P0_VERIFICATION_ENABLED && syncedResultTicket.safetyAdvisory && (
              <div className={`advisory ${syncedResultTicket.hazardLevel}`} role="alert">
                <b>Safety Advisory:</b> {syncedResultTicket.safetyAdvisory}
              </div>
            )}

            {P1_WARD_ENABLED &&
              syncedResultTicket.proofPhotoUrl &&
              !(P2_CONFIRM_ENABLED && normalizeTicketStatus(syncedResultTicket.status) === "RESOLVED") && (
                <div className="photo-box" style={{ marginTop: 10 }}>
                  <div className="transcript-label">Proof of Resolution (After)</div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={syncedResultTicket.proofPhotoUrl}
                    alt={`Resolution proof for ${syncedResultTicket.ticketId}`}
                    className="ward-photo"
                  />
                </div>
              )}

            {P2_CONFIRM_ENABLED && normalizeTicketStatus(syncedResultTicket.status) === "RESOLVED" && (
              <div style={{ marginTop: 10 }}>
                <div className="audio-ok" style={{ fontWeight: 700, marginBottom: 6 }}>
                  ✓ Confirmed fixed — map marker is now green
                </div>
                <div className="photo-grid">
                  <div className="photo-box">
                    <div className="transcript-label">Before (Original)</div>
                    {syncedResultTicket.originalPhotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={syncedResultTicket.originalPhotoUrl}
                        alt={`Before photo for ${syncedResultTicket.ticketId}`}
                        className="ward-photo"
                      />
                    ) : (
                      <div className="photo-empty">No original photo attached</div>
                    )}
                  </div>
                  <div className="photo-box">
                    <div className="transcript-label">After (Proof of Fix)</div>
                    {syncedResultTicket.proofPhotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={syncedResultTicket.proofPhotoUrl}
                        alt={`After photo for ${syncedResultTicket.ticketId}`}
                        className="ward-photo"
                      />
                    ) : (
                      <div className="photo-empty">No after photo attached</div>
                    )}
                  </div>
                </div>
              </div>
            )}

            <p className="meta"><b>Landmark:</b> {formatShortLocation(syncedResultTicket.landmark)}</p>
            {P0_VERIFICATION_ENABLED && syncedResultTicket.verificationNote && (
              <p className="verify-note">
                <b>Verification:</b> {syncedResultTicket.verificationNote}
              </p>
            )}

            <div className="ward">
              <div><b>Ward {syncedResultTicket.wardInfo.wardNo} · {syncedResultTicket.wardInfo.wardName}</b> ({syncedResultTicket.wardInfo.zone})</div>
              <div>{syncedResultTicket.wardInfo.officer}</div>
              <div>
                <a href={`tel:${syncedResultTicket.wardInfo.contact.replace(/\s+/g, "")}`}>{syncedResultTicket.wardInfo.contact}</a>
              </div>
            </div>

            <div className="complaint">{syncedResultTicket.formalEnglishComplaint}</div>
            <p className="reply">
              🔊{" "}
              {P3A_VOICE_UX_ENABLED
                ? buildSpokenTicketSummary(syncedResultTicket, result.regionalConfirmationReply, result.language)
                : result.regionalConfirmationReply}
            </p>
            {P3A_VOICE_UX_ENABLED && (
              <div className="mic-hint" style={{ marginBottom: 8 }}>
                SLA target: {getSlaHours(syncedResultTicket)}h
              </div>
            )}

            <div className="actions">
              <button type="button" className="btn" onClick={copyComplaint}>{copied ? "Copied" : "Copy formal complaint"}</button>
              <a className="btn wa" href={whatsappHref} target="_blank" rel="noopener noreferrer">Share via WhatsApp</a>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  speak(
                    P3A_VOICE_UX_ENABLED
                      ? buildSpokenTicketSummary(syncedResultTicket, result.regionalConfirmationReply, result.language)
                      : result.regionalConfirmationReply,
                    result.language,
                  )
                }
              >
                Replay voice
              </button>
            </div>

            {P3B_REFINE_ENABLED && (
              <VoiceRefineBox
                ticket={syncedResultTicket}
                language={language}
                onSpeak={speak}
                onRefined={(refined) => {
                  setResult((prev) => (prev ? { ...prev, ticket: refined } : prev));
                  void refreshTickets();
                }}
              />
            )}

            {P4_ESCALATION_ENABLED && <EscalationLadderBox ticket={syncedResultTicket} />}
          </section>
        )}

        {otherAwaitingTickets.length > 0 && (
          <section className="card" aria-label="Pending citizen confirmations">
            <h2>Pending your confirmation</h2>
            {otherAwaitingTickets.map((t) => (
              <div key={t.ticketId} style={{ marginTop: 10 }}>
                <div className="ticket-head">
                  <div>
                    <div className="ticket-id">{t.ticketId}</div>
                    <div className="mic-hint">{t.category} — {formatShortLocation(t.landmark)}</div>
                  </div>
                  <span className="status-pill AWAITING_CONFIRMATION">AWAITING CONFIRMATION</span>
                </div>
                {t.proofPhotoUrl && (
                  <div className="photo-grid" style={{ marginTop: 8 }}>
                    <div className="photo-box">
                      <div className="transcript-label">Before (Original)</div>
                      {t.originalPhotoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={t.originalPhotoUrl} alt={`Before ${t.ticketId}`} className="ward-photo" />
                      ) : (
                        <div className="photo-empty">No original photo attached</div>
                      )}
                    </div>
                    <div className="photo-box">
                      <div className="transcript-label">After (Proof of Fix)</div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={t.proofPhotoUrl} alt={`After ${t.ticketId}`} className="ward-photo" />
                    </div>
                  </div>
                )}
                <ConfirmResolutionBox
                  ticket={t}
                  language={language}
                  onSpeak={speak}
                  onConfirmed={(confirmedTicket) => setFocus({ lat: confirmedTicket.lat, lng: confirmedTicket.lng })}
                />
              </div>
            ))}
          </section>
        )}

        {P3B_REFINE_ENABLED && (
          <VoiceAssistantBox
            tickets={tickets}
            language={language}
            activeTicketId={syncedResultTicket?.ticketId}
            onSpeak={speak}
          />
        )}

        <section className="card" aria-label="Neighbourhood map">
          <h2>Live neighbourhood map</h2>
          <MapView tickets={tickets} focus={focus} />
          <div className="legend">
            {P0_VERIFICATION_ENABLED && (
              <span><i className="dot" style={{ background: "#991b1b" }} />Critical (pulsing)</span>
            )}
            <span><i className="dot" style={{ background: "var(--high)" }} />High</span>
            <span><i className="dot" style={{ background: "var(--medium)" }} />Medium</span>
            <span><i className="dot" style={{ background: "var(--low)" }} />Low</span>
            {P1_WARD_ENABLED && (
              <span><i className="dot" style={{ background: "#0f766e" }} />Awaiting Confirm</span>
            )}
            {P2_CONFIRM_ENABLED && (
              <span><i className="dot" style={{ background: "#16a34a" }} />Resolved</span>
            )}
            <span>Number = reports</span>
          </div>
        </section>
      </main>
    </>
  );
}
