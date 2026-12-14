// ISO/IEC 15417 Code 128B encoder (Start B = 104, Stop = 106)
// Patterns 0..105 are 6-digit bar/space widths summing to 11 modules; pattern 106 (Stop) is 7 digits summing to 13 modules.
export const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]

export interface Code128Bar {
  x: number
  width: number
}

export interface Code128Encoded {
  bars: Code128Bar[]
  totalModules: number
  checkDigit: number
  values: number[]
}

export function encodeCode128B(rawText: string, quietZoneModules = 10): Code128Encoded {
  const text = (rawText || '').trim() || 'EMPTY'
  const START_B = 104
  const STOP = 106

  const values: number[] = [START_B]
  let checksum = START_B

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    // Code 128B supports ASCII 32..126; map any out-of-range char to space (32 -> 0)
    const val = code >= 32 && code <= 126 ? code - 32 : 0
    values.push(val)
    checksum += val * (i + 1)
  }

  const checkDigit = checksum % 103
  values.push(checkDigit)
  values.push(STOP)

  const bars: Code128Bar[] = []
  let x = quietZoneModules

  for (const val of values) {
    const pattern = CODE128_PATTERNS[val]
    for (let j = 0; j < pattern.length; j++) {
      const w = Number(pattern[j])
      if (j % 2 === 0) {
        bars.push({ x, width: w })
      }
      x += w
    }
  }

  return {
    bars,
    totalModules: x + quietZoneModules,
    checkDigit,
    values,
  }
}
