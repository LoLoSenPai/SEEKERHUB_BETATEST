import { useId } from "react";

type Scene = "mail" | "trash" | "package";

// Keep the same little Seeker silhouette across the three empty workspaces.
export function WorkspaceArt({ scene }: { scene: Scene }) {
  const fill = useId();
  return <svg viewBox="0 0 260 124" width="216" height="103" aria-hidden="true"
    className="mx-auto max-w-full" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <linearGradient id={fill} x2=".8" y2="1">
        <stop stopColor="#b2fff7" /><stop offset="1" stopColor="#17c6d8" />
      </linearGradient>
    </defs>
    <ellipse cx="130" cy="111" rx="86" ry="7" fill="var(--brand-soft)" />
    <g strokeWidth="3" fill="none">
      <path d="M5 72Q47 39 116 69T255 45" stroke="#12dac5" />
      <path d="M5 80Q47 47 116 77T255 53" stroke="#08a5df" />
    </g>
    <path d="M44 21q0 11 11 12-11 0-11 12 0-12-11-12 11 0 11-12M217 72q0 8 8 9-8 0-8 9 0-9-8-9 8 0 8-9"
      fill="var(--brand)" />
    <g stroke="#052333" strokeWidth="3">
      <path d="M61 87C54 70 48 59 59 55Q89 46 106 12Q112 1 121 13Q140 41 166 48Q182 51 174 64L154 106L70 108Z"
        fill="#07101e" stroke="#19ccd2" strokeWidth="2" />
      <g transform="rotate(-12 105 53)" fill="#efffff" stroke="none">
        <ellipse cx="101" cy="48" rx="4" ry="9" /><ellipse cx="121" cy="48" rx="4" ry="9" />
        <path d="M92 59q15 20 38 1" stroke="#efffff" fill="none" strokeWidth="4" />
      </g>
      <g transform="rotate(6 159 88)" fill={`url(#${fill})`}>
        {scene === "mail" ? <>
          <rect x="114" y="67" width="84" height="48" rx="7" />
          <path d="m117 70 34 24q5 4 10 0l34-24m-77 41 22-20m54 20-22-20" fill="none" />
        </> : scene === "trash" ? <>
          <path d="M134 63h53l-5 47q0 5-6 5h-31q-6 0-6-5Z" />
          <path d="M151 79v23m17-23v23" />
          <path transform="rotate(-14 159 56)" d="M130 53h18v-6h21v6h21v9h-60Z" />
        </> : <>
          <path d="M118 66l38-14 40 14v39l-40 12-38-12Z" />
          <path d="m118 66 38 13 40-13m-40 13v37m-17-57 37 13v13" fill="none" />
        </>}
      </g>
      <g fill="#f3fffe">
        <path d="M73 87c-20-4-25 16-10 19 6 9 24 6 26-2 8-6-1-15-16-17Z" />
        <path d="m63 106 1-7m8 10 1-8m8 8 1-7" />
      </g>
    </g>
  </svg>;
}
