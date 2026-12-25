interface GamepadIconProps {
  size?: number
  className?: string
}

// Shared gamepad glyph for the per-game Metro Input toggle buttons.
export default function GamepadIcon({ size = 20, className }: GamepadIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M7.5 7h9a4.5 4.5 0 0 1 4.36 3.4l1.06 4.24A2.6 2.6 0 0 1 19.4 18a2.7 2.7 0 0 1-2.3-1.3L16 15H8l-1.1 1.7A2.7 2.7 0 0 1 4.6 18a2.6 2.6 0 0 1-2.52-3.36l1.06-4.24A4.5 4.5 0 0 1 7.5 7Z" />
      <path d="M7 10v3M5.5 11.5h3M15.5 11h.01M18 12.5h.01" />
    </svg>
  )
}
