declare module 'claude-code' {
  interface PluginState {
    'usage-band': {
      speed: Speed
      turnStartUsd: number | null
      isHidden: boolean
    }
  }
}
export type Speed = number | null
