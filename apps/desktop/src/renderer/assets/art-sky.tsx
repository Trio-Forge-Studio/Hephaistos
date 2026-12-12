import { useId } from "react";

export function SkyCastle({ className }: { className: string }) {
  const prefix = useId();
  return (
    <svg
      className={"art-castle " + className}
      aria-hidden="true"
      viewBox="0 0 240 184"
      preserveAspectRatio="xMidYMax slice"
    >
      <defs>
        <linearGradient id={`${prefix}-twilight`} x2="0" y2="1">
          <stop stopColor="var(--violet)" stopOpacity="0" />
          <stop offset=".29" stopColor="var(--violet)" stopOpacity=".58" />
          <stop offset=".55" stopColor="var(--rose)" />
          <stop offset=".7" stopColor="#ffab70" />
          <stop offset=".87" stopColor="var(--rose)" />
          <stop offset="1" stopColor="var(--color-sidebar)" />
        </linearGradient>
        <radialGradient id={`${prefix}-halo`}>
          <stop stopColor="#ffd583" stopOpacity=".7" />
          <stop offset="1" stopColor="#ff9764" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${prefix}-sundisk`} x2="0" y2="1">
          <stop stopColor="#fff5be" />
          <stop offset="1" stopColor="#ffac68" />
        </linearGradient>
        <linearGradient id={`${prefix}-river`} x2=".05" y2="1">
          <stop stopColor="#acf1ff" />
          <stop offset=".34" stopColor="#89bcff" />
          <stop offset="1" stopColor="#6261c3" stopOpacity=".1" />
        </linearGradient>
        <linearGradient id={`${prefix}-cliff`} x2=".2" y2="1">
          <stop stopColor="var(--rock)" />
          <stop offset="1" stopColor="var(--shadow)" />
        </linearGradient>
        <g id={`${prefix}-fir`}>
          <path fill="currentColor" d="M-1 0v-4h-7l5-8h-3l5-8h-3l4-9 5 10H2l5 8H4l5 7H1v4z" />
          <path fill="#f3a5bb" opacity=".29" d="m0-29-4 9h3l-5 8h3l-5 8 7-3 2-11z" />
        </g>
        <path id={`${prefix}-glint`} fill="#ffead2" d="m0-3 .6 2.4L3 0 .6.6 0 3-.6.6-3 0l2.4-.6Z" />
        <g id={`${prefix}-stone`}>
          <path fill="var(--shadow)" d="m-9 0 10 3 8-3-3 6-5 2-7-2Z" />
          <path fill="var(--rock)" d="M-9 0 1 3v5l-7-2Z" />
          <path fill="#ffc693" d="M-9 0 0-3 9 0 1 3Z" />
        </g>
      </defs>
      <path fill={`url(#${prefix}-twilight)`} d="M0 0h240v184H0z" />
      <g opacity=".85">
        <use href={`#${prefix}-glint`} x="30" y="46" />
        <use href={`#${prefix}-glint`} x="195" y="25" />
        <use href={`#${prefix}-glint`} x="87" y="23" />
        <use href={`#${prefix}-glint`} transform="translate(217,70) scale(.65)" />
        <path
          stroke="#fff1df"
          strokeWidth="1.55"
          strokeLinecap="round"
          d="M10 60h.05m48-32h.05m17 20h.05m67-34h.05m15 17h.05m-49 14h.05m71 26h.05m39-34h.05m-134-18h.05m-63 2h.05m162 21h.05M92 65h.05m-48-7h.05m-2-45h.05M118 33h.05"
        />
      </g>
      <circle fill={`url(#${prefix}-halo)`} cx="65" cy="107" r="77" />
      <circle fill={`url(#${prefix}-sundisk)`} cx="65" cy="104" r="25" />
      <g fill="#ffe1c1" opacity=".8">
        <path d="M0 94h22l6-3h15l5 3h7v2H0zm4-20h16l4-2h10l4 2h4v1H4zM72 85h13l6-4h19l4 4h16v1H72zm120-22h13l3-3h10l3 2h19v1zM186 96h25l4-4h16l9-4v9h-54z" />
        <path opacity=".6" d="M44 109h61v2H44zm-35-9h27v1H9zm77-6h23v1H86z" />
      </g>
      <g fill="var(--violet)">
        <path
          opacity=".42"
          d="M0 101 14 90l23 32 19-9 23 14 17-11 20 4 22-18 15 7 11 8 20-23 13 13 13-7 11 4 19-13v93H0Z"
        />
        <path
          opacity=".67"
          d="M0 109 10 105l17 15 14-7 12 13 15 4 39 5 28 9 54-23 6-15 17 10 14-6 14 4v70H0Z"
        />
      </g>
      <g opacity=".76" fill="var(--rock)">
        <path d="M0 119h26l14 5-4 12-6 2-4 13-9 6-1-18-9 7-7-8zm240-13-29 1-13 6 13 10 2 15 12 2 7-13h8Z" />
        <g color="var(--rock)">
          <use href={`#${prefix}-fir`} transform="translate(9,120) scale(.65)" />
          <use href={`#${prefix}-fir`} transform="translate(20,120) scale(.43)" />
          <use href={`#${prefix}-fir`} transform="translate(220,108) scale(.5)" />
          <use href={`#${prefix}-fir`} transform="translate(227,108) scale(.32)" />
        </g>
      </g>
      <path
        fill="var(--rock)"
        d="M72 111 135 97l59 10-10 15-6 1-2 16-8-3-4 15-14 3-10 17-12-10-6-4-12 5-8-20-17-2-4-15-6-1Z"
      />
      <path
        fill={`url(#${prefix}-cliff)`}
        d="m72 111 39 9 17-7 17 6 49-12-3 10-12 5-2 17-9-3-4 15-14 3-10 17-12-10-6-4-12 5-7-23-8 1-3-10-10-1Z"
      />
      <path
        fill="var(--shadow)"
        d="m117 119 11-2 17 2 49-12-3 10-12 5-2 17-9-3-4 15-14 3-10 17-7-29-12-2Z"
      />
      <path fill="var(--rock)" d="m145 119 10-2-4 24-6 12zm24-6 8-2-3 17-7 3z" />
      <path fill="#f49479" opacity=".8" d="m72 111 19 5-1 13-6-4-1-4-8-3zm29 7 8 2-2 19-4-9-3-4z" />
      <path fill="#feac76" d="m72 111 46-17 39 1 37 12-48 14-36-2Z" />
      <path fill="#8d618d" d="m84 108 33-11 32 1 31 8-36 11-35-2Z" />
      <path fill="#66bccc" d="m102 117 18-7 17-1 10-7 11 3-18 6-14 1-13 7Z" />
      <path fill={`url(#${prefix}-river)`} d="m102 117 12 2 2 65H97z" />
      <path stroke="#d3faff" opacity=".63" d="M103 118v29m4-25-1 39m6-41v17m-3 12v6" />
      <path fill="var(--shadow)" d="m119 108 4-9 28-4 15 3 7 8-18 6-18-4Z" />
      <g strokeLinejoin="round">
        <path
          fill="#ffbc86"
          d="M128 99V76l9-4 8 2v25l-11 4Zm19 2V68l11-3 9 3v32l-8 4Zm-31 6V89l6-4 8 3v17l-7 4Z"
        />
        <path fill="var(--rock)" d="m137 77 9-4v30l-9-2zm21-5 9-4v32l-9 3zm-35 18 7-3v18l-7 4Z" />
        <path
          fill="var(--shadow)"
          d="m125 75 11-18 12 16-11 5zm18-8 14-24 13 24-12 5zm-30 20 9-13 10 13-9 4z"
        />
        <path fill="#e47763" d="m125 75 11-18 1 21zm18-8 14-24 1 29zm-30 20 9-13 1 17z" />
        <path stroke="#ffc28e" d="m157 44V28m-21 29V46" />
        <path fill="#ff9145" d="m157 28 16 4-16 4zm-21 18 10 3-10 2Z" />
        <path fill="var(--rock)" d="m126 91 8 1v-5l4 1v3l5 1v-4l4 1v4l6 1v-4l4 1v16l-11 3-20-3z" />
        <path fill="#eb8a6c" d="m126 92 19 4v14l-19-3Z" />
        <path
          fill="#ffcf80"
          d="M132 108v-6a4 4 0 0 1 8 0v7zm9-27h2v4h-2zm20-6h3v6h-3zm-12 23h3v6h-3zm-23-5h2v4h-2z"
        />
      </g>
      <g color="var(--shadow)">
        <use href={`#${prefix}-fir`} transform="translate(166 107) scale(.95)" />
        <use href={`#${prefix}-fir`} transform="translate(175 106) scale(.68)" />
        <use href={`#${prefix}-fir`} transform="translate(181 109) scale(.33)" />
        <use href={`#${prefix}-fir`} transform="translate(101 109) scale(.7)" />
        <use href={`#${prefix}-fir`} transform="translate(110 111) scale(1.05)" />
        <use href={`#${prefix}-fir`} transform="translate(95 112) scale(.42)" />
      </g>
      <use href={`#${prefix}-stone`} transform="translate(61,118) scale(.48)" />
      <use href={`#${prefix}-stone`} transform="translate(53,127) scale(.61)" />
      <use href={`#${prefix}-stone`} transform="translate(59,139) scale(.78)" />
      <use href={`#${prefix}-stone`} transform="translate(73,154) scale(.97)" />
      <path
        fill="var(--shadow)"
        opacity=".48"
        d="m0 142 30 8 16-2 18 16 13 3 12 13 50-2 19-12 11 1 26-18 17 1 11-9 17-5v48H0Z"
      />
      <g color="var(--shadow)">
        <use href={`#${prefix}-fir`} transform="translate(2 158) scale(1.82)" />
        <use href={`#${prefix}-fir`} transform="translate(13 163) scale(1.34)" />
        <use href={`#${prefix}-fir`} transform="translate(26 164) scale(.87)" />
        <use href={`#${prefix}-fir`} transform="translate(39 172) scale(1.18)" />
        <use href={`#${prefix}-fir`} transform="translate(62 183) scale(.9)" />
        <use href={`#${prefix}-fir`} transform="translate(181 182) scale(.82)" />
        <use href={`#${prefix}-fir`} transform="translate(195 175) scale(1.18)" />
        <use href={`#${prefix}-fir`} transform="translate(205 175) scale(.85)" />
        <use href={`#${prefix}-fir`} transform="translate(219 168) scale(1.63)" />
        <use href={`#${prefix}-fir`} transform="translate(234 178) scale(2.18)" />
      </g>
      <path
        fill="var(--shadow)"
        d="m0 148 24 10 17 2 15 13 16-4 19 8 41 6 31-4 18-8 12-6 30-7 17-19v45H0Z"
      />
    </svg>
  );
}
