"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { P1_WARD_ENABLED } from "@/lib/flags";

interface TopBarProps {
  active: "citizen" | "ward";
  right?: ReactNode;
}

export default function TopBar({ active, right }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <h1>NammaDhwani</h1>
        {P1_WARD_ENABLED && (
          <nav className="view-toggle" aria-label="View mode">
            <Link href="/" className={`view-tab${active === "citizen" ? " active" : ""}`}>
              Citizen
            </Link>
            <Link href="/ward" className={`view-tab${active === "ward" ? " active" : ""}`}>
              Ward
            </Link>
          </nav>
        )}
        {right}
      </div>
    </header>
  );
}
