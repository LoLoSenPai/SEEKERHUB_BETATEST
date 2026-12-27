import { useId } from "react";
import { ScreenshotRail } from "@/src/features/project-media/screenshot-rail";
import { builds } from "./demo-data";

const screens = [
  ["Explore", "Sunset Ridge trail with a 4.8 km route and elevation profile"],
  ["Map", "Sunset Ridge switchbacks and a location pin on the trail map"],
  ["Compass", "Compass pointing northwest on Sunset Ridge with 2.4 km to go"],
] as const;

function TrailScreen({ screen, alt }: { screen: string; alt: string }) {
  const sky = useId();
  return (
    <svg role="img" aria-label={alt} viewBox="0 0 200 380" width="200" height="380"
      className="h-44 w-auto shrink-0 snap-start rounded-2xl sm:h-64" fill="#fff9ee"
      fontFamily="var(--font-body), sans-serif" fontSize="16" fontWeight="700">
      <defs>
        <linearGradient id={sky} x2="0" y2="1">
          <stop stopColor="#0d27aa" /><stop offset=".48" stopColor="#6374ff" />
          <stop offset=".85" stopColor="#ffa48f" /><stop offset="1" stopColor="#ffdc91" />
        </linearGradient>
      </defs>
      <path fill="#101443" d="M0 0H200V380H0Z" />
      <path fill={`url(#${sky})`} d="M0 0H200V193H0Z" />
      <path d="M17 25h1m63 54h1m87-22h1M33 87h1m109-55h1m-28 29h1" stroke="white" strokeWidth="2" strokeLinecap="round" />
      <text x="16" y="46" fontSize="24">{screen}</text>
      <circle cx="126" cy="113" r="44" fill="#ffca7b" />
      <ellipse cx="126" cy="113" rx="86" ry="10" transform="rotate(-20 126 113)" stroke="#fff4cc" strokeWidth="2" fill="none" />
      <path fill="#7451cc" d="M0 112 32 121 77 161 108 146 136 166 200 120V204H0Z" />
      <path fill="#34259a" d="M0 133 46 149 79 175 123 171 200 139V204H0Z" />
      <path fill="#101443" d="M0 152Q56 162 95 190L200 162V210H0Z" />
      {screen === "Explore" && <>
        <text x="16" y="221" fontSize="21">Sunset Ridge</text>
        <text x="16" y="246" fill="#bfcbff">4.8 km · 320 m up</text>
        <path d="M16 305 40 280 58 287 85 270 113 279 150 260 184 297V313H16Z" fill="#393380" />
        <path d="M16 305 40 280 58 287 85 270 113 279 150 260 184 297" stroke="#ffbb74" strokeWidth="3" fill="none" />
      </>}
      {screen === "Map" && <>
        <path fill="#29246b" d="M0 73Q55 95 101 73T200 73V380H0Z" />
        <g fill="none" stroke="#776bea" strokeWidth="1.5" opacity=".65">
          {[0, 1, 2, 3, 4, 5].map(i => <path key={i} transform={`translate(0 ${i * 34})`}
            d="M0 93Q51 72 74 119T124 135T200 100M0 99Q48 81 70 123T126 141T200 106" />)}
        </g>
        <path d="M48 353Q85 302 76 274T127 231C184 218 55 206 66 179S156 171 143 115"
          fill="none" stroke="#ffb05f" strokeWidth="6" strokeLinecap="round" />
        <circle cx="143" cy="115" r="9" stroke="#fff" strokeWidth="4" fill="#ff7251" />
        <circle cx="76" cy="274" r="24" fill="#7697ff" opacity=".45" />
        <circle cx="76" cy="274" r="10" stroke="#fff" strokeWidth="4" fill="#4862ff" />
      </>}
      {screen === "Compass" && <g transform="translate(100 219)">
        <circle r="88" fill="#171755" stroke="#8489ff" strokeWidth="2" />
        <circle r="79" fill="none" stroke="#abaaff" strokeWidth="7" strokeDasharray="1.6 8.74" />
        <g textAnchor="middle">
          <text y="-54">N</text><text x="61" y="6">E</text><text y="66">S</text><text x="-61" y="6">W</text>
        </g>
        <g transform="rotate(-45)">
          <path fill="#ff985e" d="M0-57 14 0H-14Z" /><path d="M0 57 14 0H-14Z" />
          <circle r="6" fill="#171755" />
        </g>
      </g>}
      <rect x="14" y="328" width="172" height="38" rx="19" fill="#ffbd79" />
      <text x="100" y="353" textAnchor="middle" fill="#101443">
        {screen === "Explore" ? "Start hike" : screen === "Map" ? "Sunset Ridge" : "NW · 2.4 km left"}
      </text>
    </svg>
  );
}

export function AsterInvite({ sgt }: { sgt: boolean }) {
  return (
    <section className="min-w-0" aria-label="Sample beta invitation">
      <div className="h-32 rounded-2xl bg-[url('/images/aster-valley.svg')] bg-cover bg-center" />
      <div className="relative -mt-8 ml-3 grid size-16 place-items-center rounded-2xl border-4 border-card bg-[#171c73] shadow-md">
        <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="18" stroke="#a19fff" strokeWidth="2" fill="none" />
          <path d="M37 6 29 28 19 20Z" fill="#ffad6e" /><path d="M11 42 29 28 19 20Z" fill="#fff6ea" />
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="text-2xl font-extrabold">Aster Trails</h4>By Aster Labs</div>
        <p className="text-right font-semibold">{builds.original}<br />42 MB</p>
      </div>
      <p className="my-3 text-muted-foreground">Explore Sunset Ridge on Android. Open the trail map and check the compass as you turn.</p>
      <p className="mb-3 rounded-xl bg-brand-soft p-3 font-semibold text-brand">
        {sgt ? "Access granted with verified SGT ownership (simulated)." : "Guest access available · No wallet required"}
      </p>
      <ScreenshotRail>
        {screens.map(([screen, alt]) => <TrailScreen key={screen} screen={screen} alt={alt} />)}
      </ScreenshotRail>
    </section>
  );
}
