import type { ReactNode } from 'react'

const skip = (
  <path
    fill="currentColor"
    stroke="none"
    d="M2 5.6c0-1.2 1.2-1.8 2.2-1.1l8.1 5.6V5.6c0-1.2 1.2-1.8 2.2-1.1l8 5.9c1.1.8 1.1 2.4 0 3.2l-8 5.9c-1 .7-2.2.1-2.2-1.1v-4.5l-8.1 5.6c-1 .7-2.2.1-2.2-1.1Z"
  />
)
const shapes = {
  play: (
    <path
      fill="currentColor"
      stroke="none"
      d="M5.2 4.1c0-1.6 1.4-2.2 2.8-1.4l13 7.7c1.3.8 1.3 2.4 0 3.2L8 21.3c-1.4.8-2.8.2-2.8-1.4Z"
    />
  ),
  pause: (
    <g fill="currentColor" stroke="none">
      <rect x="4.4" y="3" width="5.6" height="18" rx="1.45" />
      <rect x="14" y="3" width="5.6" height="18" rx="1.45" />
    </g>
  ),
  previous: <g transform="translate(24 0) scale(-1 1)">{skip}</g>,
  next: skip,
  lyrics: (
    <>
      <path d="M7.2 18.3H6a3.7 3.7 0 0 1-3.7-3.7V6.9A3.7 3.7 0 0 1 6 3.2h12a3.7 3.7 0 0 1 3.7 3.7v7.7a3.7 3.7 0 0 1-3.7 3.7h-5.4l-5.1 3.5Z" />
      <path
        fill="currentColor"
        stroke="none"
        d="M7.1 9.2a2 2 0 1 1 3.9 0c0 2.5-1.1 4.1-3.3 4.9l-.5-1.2c1.1-.6 1.7-1.1 1.8-1.8a2 2 0 0 1-1.9-1.9Zm6 0a2 2 0 1 1 3.9 0c0 2.5-1.1 4.1-3.3 4.9l-.5-1.2c1.1-.6 1.7-1.1 1.8-1.8a2 2 0 0 1-1.9-1.9Z"
      />
    </>
  ),
  queue: (
    <>
      <path strokeWidth="2.2" d="M8.5 5.5h13M8.5 12h13M8.5 18.5h13" />
      <path strokeWidth="3.4" d="M3 5.5h.1M3 12h.1M3 18.5h.1" />
    </>
  ),
  shuffle: (
    <path
      strokeWidth="2.1"
      d="M2.5 6h2c6.2 0 7.1 12 13.2 12h3.5m-3.3-3.3 3.3 3.3-3.3 3.2M2.5 18h2c2.1 0 3.6-1.6 5.2-3.6m4.5-5.9c1.3-1.6 2.3-2.5 4.3-2.5h2.7m-3.3-3.2L21.2 6l-3.3 3.3"
    />
  ),
  repeat: (
    <path
      strokeWidth="2.1"
      d="M2.8 13V9.5A4.5 4.5 0 0 1 7.3 5H18m-3-3 3 3-3 3m6.2 3v3.5a4.5 4.5 0 0 1-4.5 4.5H6m3 3-3-3 3-3"
    />
  ),
  home: (
    <path d="M2 11.4 11 3a1.45 1.45 0 0 1 2 0l9 8.4M4.5 9.3V20a1 1 0 0 0 1 1h4.1v-6.1c0-.6.5-1 1-1h2.8c.5 0 1 .4 1 1V21h4.1a1 1 0 0 0 1-1V9.3" />
  ),
  browse: (
    <>
      {[3, 13.5].flatMap((x) =>
        [3, 13.5].map((y) => <rect key={`${x}-${y}`} x={x} y={y} width="7.5" height="7.5" rx="1.7" />),
      )}
    </>
  ),
  radio: (
    <>
      <circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none" />
      <path d="M7.7 7.3a6.4 6.4 0 0 0 0 9.4m8.6 0a6.4 6.4 0 0 0 0-9.4M5 4.2a10.5 10.5 0 0 0 0 15.6m14 0a10.5 10.5 0 0 0 0-15.6" />
    </>
  ),
  library: (
    <>
      <path d="M7 2h10M4.3 5h15.4" />
      <rect x="2.8" y="8" width="18.4" height="13.6" rx="2.6" />
      <path
        d="M12.4 17v-5.5l3.6-.7v2.4l-2.3.5v3.4c0 2.3-4.1 2.9-4.1.5 0-1.1 1.4-1.3 2.8-1.6Z"
        stroke="none"
        fill="currentColor"
      />
    </>
  ),
  playlist: (
    <>
      <path d="M2.5 5.2H13M2.5 10.7H13M2.5 16.2H8" />
      <path stroke="none" fill="currentColor" d="M16 16V5l6-1.5V7l-4 .9v9.7c0 4.4-7 5.3-7 1 0-1.6 1.3-2.3 5-2.6Z" />
    </>
  ),
  favorite: <path d="M12 21 3.8 13C-1.9 7.1 5.9-.6 11.4 5.3l.6.7.6-.7C18.1-.6 25.9 7.1 20.2 13Z" />,
  search: (
    <>
      <circle cx="10.3" cy="10.3" r="7.3" />
      <path d="m16 16 5.2 5.2" strokeWidth="2.6" />
    </>
  ),
  more: <path d="M4.8 12H5m6.9 0h.2m6.9 0h.2" strokeWidth="4.2" />,
  playing: <path strokeWidth="3" d="M4 10v5m5-11v16m6-13v11m5-9v6" />,
  room: (
    <>
      <path d="M4 13.5V12a8 8 0 0 1 16 0v1.5" />
      <rect x="2.6" y="13.2" width="4.6" height="7.2" rx="2.1" />
      <rect x="16.8" y="13.2" width="4.6" height="7.2" rx="2.1" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type SymbolName = keyof typeof shapes
export function Glyph({ name, size = 20, filled = false }: { name: SymbolName; size?: number; filled?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`symbol ${name}-symbol`}
    >
      {shapes[name]}
    </svg>
  )
}

export function PlatformMark({ source, size = 20 }: { source: 'qq' | 'netease'; size?: number }) {
  return (
    <img
      aria-hidden="true"
      src={source === 'qq' ? '/qq-music.svg' : '/netease-music.svg'}
      alt=""
      width={size}
      height={size}
      className="platform-mark"
    />
  )
}
