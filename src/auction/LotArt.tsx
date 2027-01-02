import { memo } from "react";
import type { ArtName } from "@/modules/auction/engine";

// Drawn stand-ins for product photos, all lit from the top left.
const ART: Record<ArtName, React.ReactNode> = {
  car: (
    <>
      <ellipse cx="200" cy="206" rx="172" ry="11" fill="#0D143C" opacity=".16" />
      <path d="M30 168c-4-26 4-42 30-48l52-9c24-26 50-46 92-47 48-1 78 16 104 46l44 9c20 5 26 20 24 46-1 14-8 20-20 20H50c-12 0-18-6-20-17Z" fill="#D9382B" />
      <path d="M30 160h346c0 16-7 25-20 25H50c-12 0-20-8-20-25Z" fill="#A9241B" />
      <path d="M60 120l52-9c24-26 50-46 92-47 48-1 78 16 104 46-60-6-150-8-248 10Z" fill="#E85A4C" />
      <path d="M134 110c18-20 38-33 66-34v36l-66 2Z" fill="#15245C" />
      <path d="M210 76c32 0 56 10 78 35l-78 1Z" fill="#15245C" />
      <path d="M150 108c12-14 26-24 44-28l-18 30ZM222 78c12 0 20 2 28 5l-16 28h-12Z" fill="#7FB4E6" opacity=".55" />
      <path d="M206 114v66M126 122c-6 20-4 40 4 58M296 116c6 20 2 44-6 64" stroke="#8E1B14" strokeWidth="2" fill="none" />
      <path d="M218 128h20M142 129h20" stroke="#8E1B14" strokeWidth="4" strokeLinecap="round" />
      <path d="M34 138c8-9 20-12 34-12-2 10-14 16-35 17Z" fill="#FFF1CF" />
      <path d="M374 132c-10-6-18-7-28-6 2 9 12 13 29 14Z" fill="#7A120C" />
      <path d="M62 133c80-14 180-16 284-8" stroke="#F58B7F" strokeWidth="3" fill="none" strokeLinecap="round" />
      {[98, 308].map((x) => (
        <g key={x}>
          <path d={`M${x - 42} 185a42 42 0 0 1 84 0Z`} fill="#2A0E14" />
          <circle cx={x} cy="180" r="32" fill="#171C2E" />
          <circle cx={x} cy="180" r="21" fill="#C9D3DF" />
          {[0, 72, 144, 216, 288].map((a) => (
            <path key={a} d={`M${x - 4} 180l-3-19h14l-3 19Z`} fill="#6B778A" transform={`rotate(${a} ${x} 180)`} />
          ))}
          <circle cx={x} cy="180" r="5" fill="#EEF3F8" />
        </g>
      ))}
    </>
  ),
  ticket: (
    <>
      {[{ r: -9, x: 8, y: -10, o: "#315BB5" }, { r: 5, x: 0, y: 14, o: "#002A90" }].map((t) => (
        <g key={t.r} transform={`translate(${t.x} ${t.y}) rotate(${t.r} 200 125)`}>
          <path d="M54 74h292a14 14 0 0 1 14 14v86a14 14 0 0 1-14 14H54a14 14 0 0 1-14-14V88a14 14 0 0 1 14-14Z" fill="#0D143C" opacity=".14" transform="translate(5 9)" />
          <path d="M54 70h206a9 9 0 0 0 18 0h68a14 14 0 0 1 14 14v86a14 14 0 0 1-14 14h-68a9 9 0 0 0-18 0H54a14 14 0 0 1-14-14V84a14 14 0 0 1 14-14Z" fill="#fff" />
          <path d="M54 70h206a9 9 0 0 0 18 0h68a14 14 0 0 1 14 14v12H40V84a14 14 0 0 1 14-14Z" fill={t.o} />
          <path d="M269 104v72" stroke="#B9C6DC" strokeWidth="2.5" strokeDasharray="5 6" />
          <g fill="#0D143C" fontFamily="var(--display)" fontWeight="800" fontSize="27">
            <text x="58" y="138">LOS</text>
            <text x="186" y="138">ABV</text>
          </g>
          <path d="M126 129h44" stroke="#B9C6DC" strokeWidth="2.5" strokeDasharray="2 6" strokeLinecap="round" />
          <path d="M159 129l-9-3-7-12h-5l3 12-9 0-4-5h-4l2 8-2 8h4l4-5 9 0-3 12h5l7-12Z" fill={t.o} />
          <path d="M58 156h54M58 167h36M186 156h44M186 167h28" stroke="#D5DEEC" strokeWidth="5" strokeLinecap="round" />
          <path d="M292 110v56M299 110v56M303 110v56M311 110v56M316 110v56M325 110v56M330 110v56M337 110v56" stroke="#0D143C" strokeWidth="3" />
        </g>
      ))}
    </>
  ),
  suitcase: (
    <>
      <ellipse cx="206" cy="232" rx="122" ry="10" fill="#0D143C" opacity=".16" />
      {[{ x: 104, y: 40, w: 112, h: 180, a: "#1E6BD0", b: "#134C9C", c: "#5C9BEA" }, { x: 206, y: 98, w: 88, h: 124, a: "#0E2C86", b: "#081C5C", c: "#3D5FC4" }].map((s) => (
        <g key={s.x}>
          <path d={`M${s.x + s.w * 0.3} ${s.y}v-26h${s.w * 0.4}v26`} fill="none" stroke="#7C8798" strokeWidth="7" strokeLinejoin="round" />
          <rect x={s.x + 12} y={s.y + s.h - 2} width="15" height="15" rx="7" fill="#171C2E" />
          <rect x={s.x + s.w - 27} y={s.y + s.h - 2} width="15" height="15" rx="7" fill="#171C2E" />
          <rect x={s.x} y={s.y} width={s.w} height={s.h} rx="17" fill={s.a} />
          <path d={`M${s.x + s.w * 0.68} ${s.y}h${s.w * 0.32 - 17}a17 17 0 0 1 17 17v${s.h - 34}a17 17 0 0 1-17 17h-${s.w * 0.32 - 17}Z`} fill={s.b} />
          {[0.2, 0.38, 0.56, 0.74].map((f) => (
            <path key={f} d={`M${s.x + s.w * f} ${s.y + 22}v${s.h - 44}`} stroke={f > 0.6 ? s.a : s.c} strokeWidth="5" strokeLinecap="round" opacity=".75" />
          ))}
          <rect x={s.x + s.w - 9} y={s.y + s.h * 0.44} width="12" height="26" rx="4" fill="#F2B53A" />
          <rect x={s.x + s.w * 0.34} y={s.y - 5} width={s.w * 0.32} height="11" rx="5" fill="#171C2E" />
        </g>
      ))}
    </>
  ),
  phone: (
    <>
      <ellipse cx="206" cy="236" rx="110" ry="9" fill="#0D143C" opacity=".16" />
      <g transform="rotate(-9 160 130)">
        <rect x="108" y="22" width="104" height="208" rx="20" fill="#3A3192" />
        <path d="M192 22a20 20 0 0 1 20 20v168a20 20 0 0 1-20 20h-14V22Z" fill="#2B2375" />
        <rect x="118" y="32" width="46" height="62" rx="15" fill="#4D43B3" />
        {[[134, 48], [134, 77], [152, 62]].map(([x, y]) => (
          <g key={`${x}${y}`}><circle cx={x} cy={y} r="10" fill="#0C0F26" /><circle cx={x} cy={y} r="5" fill="#25326F" /><circle cx={x! - 3} cy={y! - 3} r="2" fill="#B9CCFF" /></g>
        ))}
      </g>
      <g transform="rotate(8 250 130)">
        <rect x="196" y="24" width="106" height="210" rx="21" fill="#0D1230" />
        <rect x="201" y="29" width="96" height="200" rx="17" fill="#2A57D6" />
        <path d="M201 150c30-28 62 14 96-22v84a17 17 0 0 1-17 17h-62a17 17 0 0 1-17-17Z" fill="#F2B53A" />
        <path d="M201 182c32-22 58 16 96-10v40a17 17 0 0 1-17 17h-62a17 17 0 0 1-17-17Z" fill="#E4573F" />
        <rect x="234" y="36" width="30" height="9" rx="4.500" fill="#0D1230" />
        <text x="249" y="88" textAnchor="middle" fill="#fff" fontFamily="var(--display)" fontWeight="700" fontSize="27">9:41</text>
        <path d="M206 48a14 14 0 0 1 14-14h8l-22 60Z" fill="#fff" opacity=".18" />
      </g>
    </>
  ),
  headphones: (
    <>
      <ellipse cx="200" cy="234" rx="112" ry="10" fill="#0D143C" opacity=".16" />
      <path d="M102 150V128a98 98 0 0 1 196 0v22" fill="none" stroke="#12225F" strokeWidth="20" strokeLinecap="round" />
      <path d="M104 124a96 96 0 0 1 148-76" fill="none" stroke="#4F6FD0" strokeWidth="5" strokeLinecap="round" />
      <path d="M132 62a98 98 0 0 1 136 0" fill="none" stroke="#0A1644" strokeWidth="26" strokeLinecap="round" />
      <path d="M100 126v30M300 126v30" stroke="#C6D0DC" strokeWidth="8" strokeLinecap="round" />
      <rect x="112" y="136" width="34" height="86" rx="17" fill="#0A1644" />
      <rect x="254" y="136" width="34" height="86" rx="17" fill="#0A1644" />
      <rect x="74" y="130" width="52" height="98" rx="26" fill="#2445A8" />
      <rect x="274" y="130" width="52" height="98" rx="26" fill="#1A3590" />
      <path d="M86 158a14 14 0 0 1 14-15" stroke="#8EABF2" strokeWidth="6" strokeLinecap="round" fill="none" />
      <circle cx="98" cy="180" r="13" fill="none" stroke="#F2B53A" strokeWidth="4" />
      <circle cx="302" cy="180" r="13" fill="none" stroke="#F2B53A" strokeWidth="4" />
    </>
  ),
  watch: (
    <>
      <ellipse cx="202" cy="240" rx="74" ry="8" fill="#0D143C" opacity=".16" />
      <path d="M166 74l6-60h56l6 60ZM166 176l6 62h56l6-62Z" fill="#8D99A8" />
      <path d="M210 14h18l6 60h-20ZM214 176h20l-6 62h-18Z" fill="#6C7889" />
      <path d="M170 30h60M169 44h62M167 58h66M167 192h66M169 206h62M170 222h60" stroke="#55606F" strokeWidth="2.500" />
      <rect x="268" y="117" width="14" height="17" rx="4" fill="#8D99A8" />
      <rect x="260" y="88" width="13" height="12" rx="3" fill="#8D99A8" transform="rotate(-25 266 94)" />
      <rect x="260" y="150" width="13" height="12" rx="3" fill="#8D99A8" transform="rotate(25 266 156)" />
      <circle cx="200" cy="125" r="70" fill="#C7D0DA" />
      <path d="M250 76a70 70 0 0 1-99 99Z" fill="#95A1B0" />
      <circle cx="200" cy="125" r="57" fill="#0B2A4A" />
      {Array.from({ length: 12 }, (_, i) => (
        <path key={i} d="M200 74v9" stroke="#E8EEF5" strokeWidth={i % 3 ? 2.5 : 5} strokeLinecap="round" transform={`rotate(${i * 30} 200 125)`} />
      ))}
      <circle cx="178" cy="130" r="13" fill="#143F69" /><circle cx="222" cy="130" r="13" fill="#143F69" /><circle cx="200" cy="151" r="12" fill="#143F69" />
      <path d="M200 125l-23-27M200 125l33-17" stroke="#F5F8FB" strokeWidth="5" strokeLinecap="round" />
      <path d="M200 139V81" stroke="#F2B53A" strokeWidth="2.500" strokeLinecap="round" />
      <circle cx="200" cy="125" r="4.500" fill="#F2B53A" />
      <path d="M160 94a51 51 0 0 1 34-20l-44 66a51 51 0 0 1 10-46Z" fill="#fff" opacity=".1" />
    </>
  ),
  tv: (
    <>
      <ellipse cx="200" cy="232" rx="130" ry="9" fill="#0D143C" opacity=".16" />
      <path d="M118 204h20l-12 26h-20ZM262 204h20l12 26h-20Z" fill="#3A4356" />
      <rect x="42" y="36" width="316" height="174" rx="11" fill="#10152B" />
      <path d="M50 44h300v152H50Z" fill="#1D49BE" />
      <path d="M50 44h300v60c-70 26-120-22-190 2-40 14-76 14-110 0Z" fill="#4C86EA" />
      <circle cx="276" cy="92" r="24" fill="#F2B53A" />
      <path d="M50 152l62-46 46 36 42-28 58 48 42-30 50 34v30H50Z" fill="#0E2C86" />
      <path d="M50 178c60-22 120 8 180-4 46-10 84-8 120 4v18H50Z" fill="#E4573F" />
      <path d="M50 44h104L74 196H50Z" fill="#fff" opacity=".12" />
      <rect x="186" y="200" width="28" height="4" rx="2" fill="#8D99A8" />
    </>
  ),
  handbag: (
    <>
      <ellipse cx="200" cy="230" rx="112" ry="9" fill="#0D143C" opacity=".16" />
      <path d="M148 110V82a52 52 0 0 1 104 0v28" fill="none" stroke="#6E1737" strokeWidth="12" strokeLinecap="round" />
      <path d="M152 76a49 49 0 0 1 58-40" fill="none" stroke="#C4537C" strokeWidth="4" strokeLinecap="round" />
      <path d="M112 100h176a12 12 0 0 1 12 10l14 104a14 14 0 0 1-14 16H100a14 14 0 0 1-14-16l14-104a12 12 0 0 1 12-10Z" fill="#A12652" />
      <path d="M272 100h16a12 12 0 0 1 12 10l14 104a14 14 0 0 1-14 16h-24Z" fill="#7F1B40" />
      <path d="M104 100h192l-6 46a22 22 0 0 1-22 19H132a22 22 0 0 1-22-19Z" fill="#B93865" />
      <path d="M116 142a16 16 0 0 0 16 15h136a16 16 0 0 0 16-15" fill="none" stroke="#E08BA9" strokeWidth="2.5" strokeDasharray="6 5" />
      <rect x="184" y="150" width="32" height="28" rx="6" fill="#F2B53A" />
      <rect x="193" y="159" width="14" height="10" rx="3" fill="#9C6A12" />
      <circle cx="148" cy="112" r="7" fill="#F2B53A" /><circle cx="252" cy="112" r="7" fill="#F2B53A" />
    </>
  ),
};

export default memo(function LotArt({ name, title }: { name: ArtName; title: string }) {
  return (
    <svg className="art" viewBox="0 0 400 250" role="img" aria-label={`Drawing of ${title}`}>
      {ART[name]}
    </svg>
  );
});
