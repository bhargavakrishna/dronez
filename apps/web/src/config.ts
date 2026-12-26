const DEFAULT_IMAGERY_URL = 'https://tile.openstreetmap.org/'

const pick = (value: string | undefined, fallback: string): string => (value && value.trim() ? value.trim() : fallback)

/** Same-origin by default: the dev server proxies /api and /ws to the swarm server. */
const defaultWsUrl = (): string => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`

export const appConfig = {
  apiBase: pick(import.meta.env.VITE_API_URL, ''),
  simUrl: pick(import.meta.env.VITE_SIM_URL, defaultWsUrl()),
  imageryUrl: pick(import.meta.env.VITE_IMAGERY_URL, DEFAULT_IMAGERY_URL),
} as const
