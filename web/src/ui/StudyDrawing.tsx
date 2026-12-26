/** Original animated drawing: Juno the fox studies in a moonlit attic, with Pip the owl on a pile of books. */
export function StudyDrawing({ mood }: { mood: "focus" | "over" | "pause" }) {
  const writing = mood !== "pause";
  return (
    <svg className={`study-svg ${mood}`} viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <defs>
        <radialGradient id="sd-glow" cx="1370" cy="470" r="520" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffe6a8" stopOpacity=".75" /><stop offset=".5" stopColor="#ffcf7a" stopOpacity=".18" /><stop offset="1" stopColor="#ffcf7a" stopOpacity="0" />
        </radialGradient>
        <clipPath id="sd-window"><circle cx="820" cy="250" r="150" /></clipPath>
      </defs>

      {/* sloping attic wall and beams */}
      <rect width="1600" height="900" className="wall" />
      <path d="M0 0H1600V120L1180 0Z" className="beam" /><path d="M560 0h44v900h-44Z" className="beam" />
      <path d="M560 470H1600v26H560Z" className="beam" opacity=".6" />

      {/* round window, moon and stars */}
      <circle cx="820" cy="250" r="172" className="beam" />
      <g clipPath="url(#sd-window)">
        <circle cx="820" cy="250" r="150" className="sky" />
        <circle cx="872" cy="204" r="46" fill="#fff3cf" /><circle cx="892" cy="194" r="40" className="sky" />
        <g className="stars">{[[730, 190], [770, 140], [742, 290], [812, 230], [900, 310], [850, 360], [780, 340]].map(([x, y]) => <circle key={`${x}`} cx={x} cy={y} r="4" />)}</g>
        <path d="M660 400q60-70 130-30 60-60 190 6v60H660Z" className="hill" />
      </g>
      <path d="M820 100v300M670 250h300" className="frame" />

      {/* plant shelf */}
      <path d="M1290 214h260v16h-260Z" className="wood" />
      <path d="M1330 162h64l-10 52h-44Z" className="pot" /><path d="M1362 164q-44-18-50-66 44 8 50 50 4-50 46-62 0 52-46 78Z" className="leaf" />
      {[0, 1, 2, 3].map((i) => <path key={i} d={`M${1430 + i * 26} ${134 + (i % 2) * 14}h22V214h-22Z`} className={`spine s${i}`} />)}
      <rect width="1600" height="900" fill="url(#sd-glow)" className="light" />

      {/* Juno */}
      <g className="body">
        <path className="tail" d="M1236 700q120-20 118-150-4-60-52-78 10 60-26 96-40 40-60 90Z" fill="#e8813a" />
        <path className="tail" d="M1302 472q46 20 50 78-24-8-34-28-12-22-16-50Z" fill="#fff1dc" />
        <path d="M964 720q-10-190 70-238 40-22 92-22t92 24q74 50 60 236Z" className="hoodie" />
        <path d="M1050 470q74 60 152 0l14 26q-86 74-180 0Z" className="hood" />
        <path d="M1098 520v62M1154 520v62" stroke="#fff1dc" strokeWidth="6" strokeLinecap="round" />
        <g className="head">
          <path d="M1018 330 1000 196l92 62ZM1236 330l16-134-92 62Z" fill="#e8813a" /><path d="m1026 292-8-60 46 34ZM1226 292l8-60-46 34Z" fill="#5a2f45" />
          <path d="M1126 240q92 0 112 86 10 62-40 104-34 34-72 40-38-6-72-40-50-42-40-104 20-86 112-86Z" fill="#e8813a" />
          <path d="M1126 470q-38-6-72-40-34-28-40-66 54-6 82 30 14 16 30 16t30-16q28-36 82-30-6 38-40 66-34 34-72 40Z" fill="#fff1dc" />
          <path d="M1110 408h32l-16 18Z" fill="#40233a" /><path d="M1126 426v10q-10 12-22 6m22-6q10 12 22 6" stroke="#40233a" strokeWidth="5" fill="none" strokeLinecap="round" />
          {writing ? <path d="M1058 352q16 14 34 4M1160 356q18 10 34-4" stroke="#40233a" strokeWidth="8" fill="none" strokeLinecap="round" />
            : <path d="M1058 356q18-20 34 0M1160 356q18-20 34 0" stroke="#40233a" strokeWidth="8" fill="none" strokeLinecap="round" />}
          <path d="M1100 250q10-34 34-40-4 20 12 30 6-14 20-16-2 22-22 34Z" fill="#c9622a" />
        </g>
      </g>

      {/* desk */}
      <path d="M560 706H1600V900H560Z" className="wood" /><path d="M560 706H1600v18H560Z" className="desk-edge" />

      {/* open notebook */}
      <path d="m930 760 170-22 30 10 30-10 170 22 20 74H910Z" className="cover" /><path d="m944 758 156-18 30 12v66q-90-14-206 6ZM1316 758l-156-18-30 12v66q90-14 206 6Z" fill="#fffaf0" />
      <g className="ink-lines" strokeWidth="5" strokeLinecap="round" fill="none">
        <path d="m966 774 128-12" pathLength="1" /><path d="m960 790 134-12" pathLength="1" /><path d="m956 806 112-9" pathLength="1" />
      </g>
      <path d="m1166 764 120 10M1166 780l126 10M1166 796l96 8" stroke="#b9b3a4" strokeWidth="4" strokeLinecap="round" />

      {writing ? (
        <g>
          <path d="M1262 560q60 80 26 176l-86 12q-8-26 22-46-6-60-24-94Z" className="sleeve" /><path d="M1206 744q6-30 40-30 34 4 40 26-34 18-80 4Z" fill="#40233a" />
          <g className="hand">
            <path d="M992 560q-54 76-28 176l88 14q4-30-24-48 2-54 20-90Z" className="sleeve" />
            <path d="M968 740q10-32 46-28 34 6 40 34-42 18-86-6Z" fill="#40233a" />
            <path d="m1052 676-34 92" stroke="#f3b63f" strokeWidth="12" strokeLinecap="round" /><path d="m1021 760-6 18" stroke="#40233a" strokeWidth="7" strokeLinecap="round" />
          </g>
        </g>
      ) : (
        <g className="sip">
          <path d="M986 560q-40 120 28 150 60 6 92-90l-30-40q-20 40-36 44ZM1266 560q40 120-28 150-60 6-92-90l30-40q20 40 36 44Z" className="sleeve" />
          <Mug x={1078} y={540} /><path d="M1070 604q-20-30 6-52l22 10v46ZM1182 604q20-30-6-52l-22 10v46Z" fill="#40233a" />
        </g>
      )}
      {writing && <Mug x={776} y={640} />}

      {/* Pip on the books */}
      <path d="M1390 668h176v38h-176Z" className="spine s1" /><path d="M1404 632h152v36h-152Z" className="spine s2" />
      <g className="pip" transform="translate(1406 470)"><PipShape /></g>

      {/* desk lamp */}
      <path d="M660 706v-14h92v14ZM700 692 676 560l70-86" className="lamp-arm" /><g className="lamp"><path d="m716 430 86 62-22 34-96-66Z" className="shade" /></g>
    </svg>
  );
}

export function Mug({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="steam" fill="none" stroke="#fff8e6" strokeWidth="7" strokeLinecap="round"><path d="M32-12q-14-18 0-36t0-34" /><path d="M62-12q-14-18 0-36t0-34" /></g>
      <path d="M92 14q32-2 28 20-6 20-32 18" fill="none" stroke="#f3b63f" strokeWidth="10" /><path d="M2 0h92v52q0 16-16 16H18Q2 68 2 52Z" fill="#f3b63f" /><path d="M2 20h92v12H2Z" fill="#fff8e6" />
    </g>
  );
}

export function PipShape() {
  return (
    <>
      <path d="M12 60 6 6l36 24q28-10 56 0L134 6l-6 54q14 104-58 104T12 60Z" fill="#8f7bd8" />
      <path d="M34 98q36 26 72 0 0 58-36 60-36-2-36-60Z" fill="#e9e2ff" /><path d="M12 80q-20 34 4 66 14-20 14-60ZM128 80q20 34-4 66-14-20-14-60Z" fill="#6a56b5" />
      <circle cx="46" cy="62" r="27" fill="#e9e2ff" /><circle cx="94" cy="62" r="27" fill="#e9e2ff" />
      <g className="pip-eyes" fill="#2a2145"><circle cx="48" cy="62" r="12" /><circle cx="92" cy="62" r="12" /></g>
      <path className="pip-shut" d="M34 62q12 12 26 0M80 62q12 12 26 0" stroke="#2a2145" strokeWidth="6" fill="none" strokeLinecap="round" />
      <path d="M62 74h16l-8 16Z" fill="#f3b63f" />
    </>
  );
}

/** Pip alone, shown when theme/ has no portrait. */
export const Pip = () => <svg viewBox="-18 -22 176 206" aria-hidden className="pip-alone"><PipShape /></svg>;
