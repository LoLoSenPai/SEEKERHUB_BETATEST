"use client";

import { useState } from "react";
import { Bug, CircleCheck, RotateCw } from "lucide-react";
import { builds } from "./demo-data";

const groups = [
  { label: "Open bugs", icon: Bug, tone: "danger", version: builds.original,
    reports: ["Compass freezes after opening the map", "Distance resets on pause"] },
  { label: "To retest", icon: RotateCw, tone: "brand", version: builds.target,
    reports: ["Route line disappears when zooming out"] },
  { label: "Confirmed", icon: CircleCheck, tone: "success", version: builds.target,
    reports: ["Trail saves offline", "Elevation matches the route", "Pins stay in place"] },
];

export function BetaProgress() {
  const [selected, select] = useState(1);
  const active = groups[selected];
  return (
    <section className="home-progress home-wrap" aria-labelledby="progress-heading">
      <div>
        <div className="home-kicker">Example beta</div>
        <h2 id="progress-heading">Beta progress</h2>
        <div className="mt-4 flex items-center gap-3 text-sm font-bold">
          <div className="aster-icon size-10 rounded-xl" />
          Aster Trails
        </div>
      </div>
      <div>
        <div className="home-filters" role="group" aria-label="Filter sample reports">
          {groups.map(({ label, icon: Icon, tone, reports }, index) => (
            <button type="button" key={label} aria-pressed={selected === index} aria-controls="sample-reports"
              onClick={() => select(index)} style={{ color: `var(--${tone})` }}>
              <Icon size={18} aria-hidden="true" />
              <strong>{reports.length}</strong><span>{label}</span>
            </button>
          ))}
        </div>
        <div id="sample-reports" aria-live="polite" aria-atomic="true">
          <span className="sr-only">{active.label}</span>
          <ul>{active.reports.map(report => (
            <li key={report}><span>{report}</span><span className="font-mono">{active.version}</span></li>
          ))}</ul>
        </div>
      </div>
    </section>
  );
}
