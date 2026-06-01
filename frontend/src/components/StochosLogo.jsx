/**
 * Stochos mark — a stylised target with an off-center bullseye.
 *
 * "Stochos" (στόχος) is Greek for target / aim / intent. The mark
 * reads as a target with the center dot pulled slightly upward and
 * right — the trajectory of a trade hitting its mark.
 */
export default function StochosLogo({ size = 24, color = 'currentColor', accentColor }) {
  const accent = accentColor || color
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Stochos"
    >
      {/* Outer ring */}
      <circle cx="12" cy="12" r="10" stroke={color} strokeWidth="1.6" opacity="0.6" />
      {/* Middle ring */}
      <circle cx="12" cy="12" r="6.5" stroke={color} strokeWidth="1.6" opacity="0.8" />
      {/* Inner ring */}
      <circle cx="12" cy="12" r="3.2" stroke={color} strokeWidth="1.6" />
      {/* Bullseye — slightly offset up-right for trajectory feel */}
      <circle cx="13.2" cy="10.8" r="1.5" fill={accent} />
      {/* Trajectory tick — subtle upward chevron suggesting motion toward the target */}
      <path
        d="M 18.5 5.5 L 13.5 10.5"
        stroke={accent}
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M 17.5 5 L 19 5 L 19 6.5"
        stroke={accent}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
