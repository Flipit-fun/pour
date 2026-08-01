"use client";

import { useEffect, useRef, useState } from "react";
import {
  createChart,
  ColorType,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";

type Point = { time: number; value: number };

/**
 * Live TradingView-style price chart (lightweight-charts) fed by the pool's on-chain Swap
 * events via /api/swaps. Polls every 15s to stay live. No cron/KV needed.
 */
export default function PriceChart({ token }: { token: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);
  const [status, setStatus] = useState<"loading" | "empty" | "ready">("loading");
  const [unit, setUnit] = useState("");

  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "rgba(36,20,7,0.5)",
        fontFamily: "var(--sans), sans-serif",
      },
      grid: {
        vertLines: { color: "rgba(36,20,7,0.06)" },
        horzLines: { color: "rgba(36,20,7,0.06)" },
      },
      rightPriceScale: { borderColor: "rgba(36,20,7,0.12)" },
      timeScale: { borderColor: "rgba(36,20,7,0.12)", timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
      handleScale: true,
      handleScroll: true,
    });
    const series = chart.addAreaSeries({
      lineColor: "#C17A2E",
      topColor: "rgba(193,122,46,0.28)",
      bottomColor: "rgba(193,122,46,0.02)",
      lineWidth: 2,
      priceLineVisible: false,
    });
    chartRef.current = chart;
    seriesRef.current = series;

    let stopped = false;
    async function load() {
      try {
        const res = await fetch(`/api/swaps?token=${token}`, { cache: "no-store" });
        const data = (await res.json()) as { unit: string; points: Point[] };
        if (stopped) return;
        setUnit(data.unit || "");
        if (!data.points || data.points.length === 0) {
          setStatus("empty");
          return;
        }
        setStatus("ready");
        series.setData(
          data.points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
        );
        chart.timeScale().fitContent();
      } catch {
        if (!stopped) setStatus((s) => (s === "ready" ? s : "empty"));
      }
    }
    load();
    const iv = setInterval(load, 15_000);

    return () => {
      stopped = true;
      clearInterval(iv);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [token]);

  return (
    <div className="coin-chart">
      <div className="coin-chart-top">
        <span className="coin-chart-cap">Price{unit ? ` · ${unit}` : ""}</span>
        {status === "ready" && <span className="coin-chart-live">● live</span>}
      </div>
      <div className="coin-chart-tv" ref={containerRef}>
        {status !== "ready" && (
          <div className="coin-chart-overlay">
            {status === "loading" ? "Loading price…" : "No trades yet — be the first to buy."}
          </div>
        )}
      </div>
    </div>
  );
}
