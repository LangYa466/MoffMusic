export const frequencies = [60, 120, 250, 500, 1000, 2000, 4000, 8000]
export const presets = {
  flat: { name: '原音', gains: [0, 0, 0, 0, 0, 0, 0, 0] },
  bass: { name: '低音增強', gains: [6, 4, 2, 0, -1, 0, 0, 0] },
  voice: { name: '清晰人聲', gains: [-3, -2, -1, 1, 3, 4, 2, 0] },
  pop: { name: '流行', gains: [2, 1, 0, 2, 3, 2, 1, 2] },
  rock: { name: '搖滾', gains: [4, 3, 0, -2, -1, 2, 4, 3] },
  jazz: { name: '爵士', gains: [3, 2, 1, 0, -1, 1, 2, 3] },
  acoustic: { name: '不插電', gains: [-1, 1, 2, 1, 0, 2, 3, 2] },
  night: { name: '柔和夜聽', gains: [-4, -2, 0, 2, 2, 0, -2, -4] },
}
export type Preset = keyof typeof presets | 'custom'
export type Sound = { preset: Preset; custom: number[]; balance: number; preamp: number }

export function equalizer(context: BaseAudioContext, source: AudioNode) {
  const input = context.createGain()
  source.connect(input)
  let last: AudioNode = input
  const filters = frequencies.map((frequency, index) => {
    const filter = context.createBiquadFilter()
    filter.type = index === 0 ? 'lowshelf' : index === frequencies.length - 1 ? 'highshelf' : 'peaking'
    filter.frequency.value = frequency
    filter.Q.value = 1.4
    last.connect(filter)
    last = filter
    return filter
  })
  const panner = context.createStereoPanner()
  last.connect(panner).connect(context.destination)
  let first = true
  return ({ preset, custom, balance, preamp }: Sound) => {
    const gains = preset === 'custom' ? custom : presets[preset].gains
    const now = context.currentTime
    function smooth(param: AudioParam, value: number) {
      if (first) param.value = value
      else param.setTargetAtTime(value, now, 0.012)
    }
    // Reserve headroom for boosted bands before filtering.
    smooth(input.gain, 10 ** ((preamp - Math.max(0, ...gains)) / 20))
    filters.forEach((filter, i) => smooth(filter.gain, gains[i]))
    smooth(panner.pan, balance / 100)
    first = false
  }
}
