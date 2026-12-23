interface CrestProps {
  className?: string;
  motto?: string;
  shortTitle?: string;
}

export function GcdssMisauCrestSvg({
  className = 'w-20 h-20',
  motto = 'In Search of Knowledge',
  shortTitle = 'GCDSS MISAU',
}: CrestProps) {
  return (
    <svg
      viewBox="0 0 180 180"
      className={className}
      role="img"
      aria-label={`${shortTitle} School Crest`}
    >
      <defs>
        <linearGradient id="crestGold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFE066" />
          <stop offset="50%" stopColor="#FFC400" />
          <stop offset="100%" stopColor="#D99B00" />
        </linearGradient>
        <linearGradient id="crestGreen" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#008F5A" />
          <stop offset="100%" stopColor="#004D36" />
        </linearGradient>
        <path id="crestTopArc" d="M 32,88 A 58,58 0 0,1 148,88" />
      </defs>

      {/* Outer Medallion */}
      <circle cx="90" cy="90" r="84" fill="#FFFFFF" stroke="#005B40" strokeWidth="6" />
      <circle cx="90" cy="90" r="78" fill="none" stroke="url(#crestGold)" strokeWidth="2.5" />

      {/* Top Curved School Short Title */}
      <text
        fill="#004D36"
        fontSize="14.5"
        fontWeight="800"
        letterSpacing="1.1"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        <textPath href="#crestTopArc" startOffset="50%" textAnchor="middle">
          {shortTitle.slice(0, 16)}
        </textPath>
      </text>

      {/* Laurel Wreath Left & Right */}
      <g fill="none" stroke="url(#crestGreen)" strokeWidth="2.8" strokeLinecap="round">
        <path d="M40 124 C30 100, 32 72, 48 54" />
        <path d="M140 124 C150 100, 148 72, 132 54" />
      </g>
      <g fill="#007A4D">
        <ellipse cx="36" cy="112" rx="7" ry="3.5" transform="rotate(-35 36 112)" />
        <ellipse cx="33" cy="98" rx="7" ry="3.5" transform="rotate(-20 33 98)" />
        <ellipse cx="34" cy="84" rx="7" ry="3.5" transform="rotate(-5 34 84)" />
        <ellipse cx="39" cy="70" rx="7" ry="3.5" transform="rotate(15 39 70)" />
        <ellipse cx="47" cy="59" rx="6.5" ry="3.2" transform="rotate(35 47 59)" />

        <ellipse cx="144" cy="112" rx="7" ry="3.5" transform="rotate(35 144 112)" />
        <ellipse cx="147" cy="98" rx="7" ry="3.5" transform="rotate(20 147 98)" />
        <ellipse cx="146" cy="84" rx="7" ry="3.5" transform="rotate(5 146 84)" />
        <ellipse cx="141" cy="70" rx="7" ry="3.5" transform="rotate(-15 141 70)" />
        <ellipse cx="133" cy="59" rx="6.5" ry="3.2" transform="rotate(-35 133 59)" />
      </g>

      {/* Inner Emblem Shield Circle */}
      <circle cx="90" cy="88" r="40" fill="#F3F7F5" stroke="#005B40" strokeWidth="2.2" />

      {/* Torch of Knowledge */}
      <path d="M90 50 C96 57, 97 65, 90 69 C83 65, 84 57, 90 50 Z" fill="#FF9800" />
      <path d="M90 54 C93 59, 93 64, 90 67 C87 64, 87 59, 90 54 Z" fill="#FFE066" />
      <rect x="86.5" y="69" width="7" height="20" rx="2" fill="#005B40" />
      <rect x="84.5" y="69" width="11" height="3.5" rx="1" fill="url(#crestGold)" />

      {/* Open Textbook */}
      <path
        d="M60 92 Q75 84 90 92 Q105 84 120 92 L120 113 Q105 106 90 114 Q75 106 60 113 Z"
        fill="#FFFFFF"
        stroke="#0F2A20"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <line x1="90" y1="92" x2="90" y2="114" stroke="#005B40" strokeWidth="2" />
      <line x1="66" y1="96" x2="84" y2="96" stroke="#94A3B8" strokeWidth="1.6" />
      <line x1="66" y1="101" x2="84" y2="101" stroke="#94A3B8" strokeWidth="1.6" />
      <line x1="66" y1="106" x2="84" y2="106" stroke="#94A3B8" strokeWidth="1.6" />
      <line x1="96" y1="96" x2="114" y2="96" stroke="#94A3B8" strokeWidth="1.6" />
      <line x1="96" y1="101" x2="114" y2="101" stroke="#94A3B8" strokeWidth="1.6" />
      <line x1="96" y1="106" x2="114" y2="106" stroke="#94A3B8" strokeWidth="1.6" />

      {/* Gold Motto Scroll */}
      <path
        d="M28 128 Q90 146 152 128 L147 144 Q90 161 33 144 Z"
        fill="url(#crestGold)"
        stroke="#004D36"
        strokeWidth="1.8"
      />
      <text
        x="90"
        y="144"
        textAnchor="middle"
        fill="#0F2A20"
        fontSize="9.2"
        fontWeight="700"
        fontFamily="Public Sans, sans-serif"
      >
        {motto.slice(0, 24)}
      </text>
    </svg>
  );
}

export function GcdssCampusIllustration({
  campusImageUrl,
  schoolName,
}: {
  campusImageUrl?: string;
  schoolName: string;
}) {
  if (campusImageUrl) {
    return (
      <div className="relative w-full h-full min-h-[170px] overflow-hidden">
        <img
          src={campusImageUrl}
          alt={`${schoolName} campus building`}
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(90deg, rgba(0,91,64,0.98) 0%, rgba(0,115,78,0.65) 26%, rgba(0,143,90,0) 60%)',
          }}
        />
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[170px] overflow-hidden select-none">
      <svg
        viewBox="0 0 640 260"
        preserveAspectRatio="xMidYMid slice"
        className="w-full h-full block"
        role="img"
        aria-label={`${schoolName} academic campus illustration`}
      >
        <defs>
          <linearGradient id="campusSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#62B6F7" />
            <stop offset="72%" stopColor="#CBE9FD" />
            <stop offset="100%" stopColor="#E6F5FE" />
          </linearGradient>
          <linearGradient id="campusRoof" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#008F5A" />
            <stop offset="100%" stopColor="#004F37" />
          </linearGradient>
          <linearGradient id="campusWall" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFF7E2" />
            <stop offset="100%" stopColor="#F0DEC0" />
          </linearGradient>
          <linearGradient id="heroFadeEdge" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#005B40" stopOpacity="1" />
            <stop offset="22%" stopColor="#006E4B" stopOpacity="0.82" />
            <stop offset="52%" stopColor="#008F5A" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Daylight Sky */}
        <rect width="640" height="260" fill="url(#campusSky)" />
        {/* Soft Clouds */}
        <ellipse cx="470" cy="46" rx="68" ry="18" fill="#FFFFFF" opacity="0.72" />
        <ellipse cx="525" cy="52" rx="45" ry="14" fill="#FFFFFF" opacity="0.65" />
        <ellipse cx="290" cy="58" rx="52" ry="14" fill="#FFFFFF" opacity="0.55" />

        {/* Distant Trees */}
        <circle cx="195" cy="148" r="34" fill="#176943" />
        <circle cx="230" cy="136" r="40" fill="#1E8253" />
        <circle cx="578" cy="134" r="46" fill="#186E46" />
        <circle cx="614" cy="150" r="36" fill="#115434" />

        {/* Ground Lawn & Courtyard */}
        <rect x="0" y="205" width="640" height="55" fill="#1B6B44" />
        <polygon points="150,224 585,224 620,260 120,260" fill="#D4C7AD" opacity="0.75" />
        <rect x="150" y="218" width="445" height="8" fill="#8C6D4F" />

        {/* Main 2-Story Classroom Block */}
        {/* Roof */}
        <polygon points="168,94 375,42 574,94" fill="url(#campusRoof)" stroke="#003E2B" strokeWidth="2" />
        <polygon points="162,94 580,94 574,104 168,104" fill="#00442F" />
        {/* Central Gable Pediment */}
        <polygon points="325,94 375,54 425,94" fill="#FFF7E2" stroke="#005B40" strokeWidth="2" />
        <circle cx="375" cy="77" r="9" fill="#FFC400" stroke="#005B40" strokeWidth="1.5" />

        {/* Main Wall Facade */}
        <rect x="176" y="104" width="390" height="114" fill="url(#campusWall)" stroke="#CBB792" strokeWidth="1.5" />
        {/* Ground Floor & Upper Floor Divider */}
        <rect x="176" y="158" width="390" height="6" fill="#D9C5A0" />

        {/* Upper Balcony Corridor & Railings */}
        <rect x="188" y="114" width="366" height="44" fill="#EAD6B2" />
        {Array.from({ length: 8 }).map((_, idx) => {
          const x = 198 + idx * 45;
          return (
            <g key={`up-${idx}`}>
              <rect x={x} y="121" width="26" height="24" rx="2" fill="#23495E" />
              <rect x={x + 2} y="123" width="10" height="20" fill="#77B8D9" opacity="0.6" />
              <rect x={x + 14} y="123" width="10" height="20" fill="#77B8D9" opacity="0.45" />
              <rect x={x - 6} y="114" width="4" height="44" fill="#F8EED8" />
            </g>
          );
        })}
        <rect x="188" y="146" width="366" height="12" fill="none" stroke="#005B40" strokeWidth="1.6" />

        {/* Lower Floor Arched Veranda */}
        <rect x="188" y="164" width="366" height="54" fill="#E3CEA6" />
        {Array.from({ length: 8 }).map((_, idx) => {
          const x = 198 + idx * 45;
          const isEntrance = idx === 3 || idx === 4;
          return (
            <g key={`low-${idx}`}>
              {isEntrance ? (
                <rect x={x} y="172" width="26" height="46" rx="2" fill="#005B40" />
              ) : (
                <rect x={x} y="175" width="26" height="24" rx="2" fill="#23495E" />
              )}
              <rect x={x - 6} y="164" width="4" height="54" fill="#FFF9EB" />
            </g>
          );
        })}

        {/* Nigerian Green-White-Green Flagpole on Front Lawn */}
        <line x1="256" y1="138" x2="256" y2="228" stroke="#FFFFFF" strokeWidth="2.5" />
        <rect x="256" y="139" width="10" height="16" fill="#008751" />
        <rect x="266" y="139" width="10" height="16" fill="#FFFFFF" />
        <rect x="276" y="139" width="10" height="16" fill="#008751" />

        {/* Foreground Hedges */}
        <ellipse cx="204" cy="216" rx="28" ry="11" fill="#187849" />
        <ellipse cx="536" cy="216" rx="34" ry="12" fill="#187849" />
        <ellipse cx="496" cy="220" rx="22" ry="9" fill="#21935A" />

        {/* Left Gradient Blend into Hero Banner */}
        <rect width="640" height="260" fill="url(#heroFadeEdge)" />
      </svg>
    </div>
  );
}
