"use client";

import { useEffect, useRef } from "react";

interface Props {
  stream: MediaStream | null;
  active: boolean;
}

export default function WaveformMeter({ stream, active }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const drawIdle = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const bars = 24;
      const gap = width / bars;
      ctx.fillStyle = "#cbd5e1";
      for (let i = 0; i < bars; i++) {
        const h = 6 + ((i * 5) % 8);
        ctx.fillRect(i * gap + 2, (height - h) / 2, Math.max(3, gap - 4), h);
      }
    };

    if (!active || !stream) {
      drawIdle();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      drawIdle();
      return;
    }

    const audioCtx = new AudioCtx();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    const source = audioCtx.createMediaStreamSource(stream);
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let rafId = 0;

    const render = () => {
      analyser.getByteFrequencyData(data);
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const bars = 24;
      const gap = width / bars;
      ctx.fillStyle = "#b3122b";
      for (let i = 0; i < bars; i++) {
        const value = data[i % data.length] ?? 0;
        const h = Math.max(6, Math.round((value / 255) * (height - 8)));
        ctx.fillRect(i * gap + 2, (height - h) / 2, Math.max(3, gap - 4), h);
      }
      rafId = window.requestAnimationFrame(render);
    };
    render();

    return () => {
      window.cancelAnimationFrame(rafId);
      source.disconnect();
      void audioCtx.close().catch(() => undefined);
    };
  }, [stream, active]);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={44}
      className={`waveform${active ? " live" : ""}`}
      aria-label={active ? "Live microphone audio waveform" : "Microphone audio meter idle"}
    />
  );
}
