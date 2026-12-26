import { Mug, PipShape } from "./StudyDrawing";

/** Original animated drawing: Milo studies in a corner café on a rainy night, with Pip beside him. */
export function StudyCafe({ mood }: { mood: "focus" | "over" | "pause" }) {
  const writing = mood !== "pause";
  return (
    <svg className={`study-svg cafe ${mood}`} viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <defs>
        <radialGradient id="sc-glow" cx="1130" cy="190" r="560" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffe3a3" stopOpacity=".8" /><stop offset=".45" stopColor="#ffc46b" stopOpacity=".22" /><stop offset="1" stopColor="#ffc46b" stopOpacity="0" />
        </radialGradient>
        <clipPath id="sc-pane"><path d="M620 90H1560V500H620Z" /></clipPath>
      </defs>
      <rect width="1600" height="900" className="wall" />

      {/* wide window: street, lit windows and rain */}
      <path d="M600 70H1580V520H600Z" className="frame-fill" />
      <g clipPath="url(#sc-pane)">
        <path d="M620 90H1560V500H620Z" className="sky" />
        <path d="M620 500V270h130v-60h120v110h110V190h150v130h120V230h140v90h170v180Z" className="hill" />
        <g className="stars">{[[660, 310], [700, 360], [780, 250], [820, 300], [1010, 240], [1070, 300], [1290, 270], [1340, 340], [1440, 370], [1500, 410]].map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="20" height="26" />)}</g>
        <g className="rain">{Array.from({ length: 34 }, (_, i) => <path key={i} d={`M${620 + ((i * 83) % 960)} ${-330 + ((i * 137) % 830)}l-6 44`} />)}</g>
      </g>
      <path d="M930 70v450M1260 70v450" className="frame" />
      <path d="M580 512H1600v26H580Z" className="wood" />

      {/* hanging lamp */}
      <rect width="1600" height="900" fill="url(#sc-glow)" className="light" />
      <g className="lamp"><path d="M1130-10V96" stroke="#141a33" strokeWidth="7" /><path d="M1050 156q6-66 80-66t80 66Z" className="shade" /><path d="M1096 156h68q-6 26-34 26t-34-26Z" fill="#fff6d8" /></g>

      {/* Milo */}
      <g className="body">
        <path d="M944 740q-12-190 74-236 44-22 110-22t110 24q80 48 68 234Z" className="coat" />
        <path d="M1066 500h124l14 240H1052Z" fill="#f4ead8" /><path d="M1066 498 1040 740M1190 498l26 242" className="lapel" />
        <path d="M1088 440h80v62q-40 34-80 0Z" fill="#a96f4a" />
        <path d="M1046 494q84 54 166 0l12 38q-92 58-190 0Z" className="scarf" /><path d="m1172 536 40-10 12 116-44 6Z" className="scarf" /><path d="m1180 622 46-6M1182 636l44-6" className="scarf-line" />
        <path d="M1034 478q-14 46 20 66M1224 478q14 46-20 66" className="phones-band" /><path d="M1030 520h34v50h-34ZM1194 520h34v50h-34Z" className="phones" />
        <g className="head">
          <path d="M1046 346q-22-4-20 24t28 28ZM1210 346q22-4 20 24t-28 28Z" fill="#a96f4a" />
          <path d="M1048 300h160v82q-4 76-80 84-76-8-80-84Z" fill="#c08459" />
          <path d="M1064 340q18-10 36 0M1156 340q18-10 36 0" stroke="#4a2a1c" strokeWidth="8" fill="none" strokeLinecap="round" />
          {writing ? <path d="M1066 370q16 10 32 0M1158 370q16 10 32 0" stroke="#33190f" strokeWidth="7" fill="none" strokeLinecap="round" />
            : <path d="M1066 374q16-16 32 0M1158 374q16-16 32 0" stroke="#33190f" strokeWidth="7" fill="none" strokeLinecap="round" />}
          <path d="M1128 378q-10 18 4 24" stroke="#94593a" strokeWidth="6" fill="none" strokeLinecap="round" />
          <path d={writing ? "M1112 426q16 8 32 0" : "M1106 422q22 20 44 0"} stroke="#33190f" strokeWidth="6" fill="none" strokeLinecap="round" />
          <g fill="#94593a">{[[1070, 396], [1082, 404], [1174, 404], [1186, 396]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="3.5" />)}</g>
          <g className="curls">{[[1044, 318, 28], [1040, 280, 32], [1066, 246, 36], [1106, 226, 38], [1150, 226, 38], [1190, 246, 36], [1214, 280, 32], [1212, 318, 28], [1090, 276, 34], [1130, 268, 36], [1170, 278, 34]].map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}</g>
          <path d="M1060 252q14-18 34-14M1124 226q18-12 34 0M1186 254q18 2 22 20M1096 280q14-14 30-4M1152 284q14-12 28 0" className="curl-line" />
        </g>
      </g>

      {/* round table */}
      <path d="M560 716H1600V900H560Z" className="wood" /><path d="M560 716H1600v16H560Z" className="desk-edge" />

      {/* notebook and loose sheets */}
      <path d="m1296 772 120-16 18 44-124 18Z" fill="#fffaf0" /><path d="m1318 782 80-10M1324 796l80-10" stroke="#b9b3a4" strokeWidth="4" strokeLinecap="round" />
      <path d="m936 766 184-16 12 8 12-8 184 16 18 78H916Z" className="cover" /><path d="m950 764 168-12 14 10v68q-96-12-200 6ZM1314 764l-168-12-14 10v68q96-12 200 6Z" fill="#fffaf0" />
      <g className="ink-lines" strokeWidth="5" strokeLinecap="round" fill="none"><path d="m970 782 132-10" pathLength="1" /><path d="m964 798 136-10" pathLength="1" /><path d="m960 814 112-8" pathLength="1" /></g>
      <path d="m1166 772 122 8M1166 788l128 8M1166 804l98 6" stroke="#b9b3a4" strokeWidth="4" strokeLinecap="round" />

      {writing ? (
        <g>
          <path d="M1280 566q64 90 22 190l-90 8q-6-28 26-48-4-70-22-104Z" className="coat-sleeve" /><path d="M1208 764q0-32 40-34 36 2 42 24-36 20-82 10Z" fill="#c08459" />
          <g className="hand">
            <path d="M976 566q-58 86-26 186l88 12q6-28-24-50 2-62 22-102Z" className="coat-sleeve" />
            <path d="M960 748q10-32 48-26 32 8 34 36-40 16-82-10Z" fill="#c08459" />
            <path d="m1056 684-34 88" stroke="#4fb3a5" strokeWidth="12" strokeLinecap="round" /><path d="m1022 772-6 14" stroke="#141a33" strokeWidth="6" strokeLinecap="round" />
          </g>
        </g>
      ) : (
        <g className="sip">
          <path d="M976 566q-46 130 34 160 60 0 92-92l-32-36q-20 36-34 40ZM1280 566q46 130-34 160-60 0-92-92l32-36q20 36 34 40Z" className="coat-sleeve" />
          <Mug x={1080} y={560} /><path d="M1074 626q-22-30 4-54l24 12v46ZM1182 626q22-30-4-54l-24 12v46Z" fill="#c08459" />
        </g>
      )}
      {writing && <Mug x={790} y={652} />}

      {/* Pip, with a scarf of the same wool */}
      <g className="pip" transform="translate(1432 562)"><PipShape /><path d="M16 98q54 30 108 0l4 16q-58 32-116 0Z" className="scarf" /><path d="m94 112 20-6 8 44-22 4Z" className="scarf" /></g>
    </svg>
  );
}
