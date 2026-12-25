const VARIATION_HINTS = [
  'wide establishing shot, full body framing, environmental depth, distinct camera seed A',
  'medium over-the-shoulder shot, dynamic tilt, dramatic rim light, distinct camera seed B',
  'tight close-up reaction shot, contrasting angle, shallow depth of field, distinct camera seed C',
] as const;

export function buildVariantPrompt(basePrompt: string, slotIdx: number, cutIdx: number) {
  const hint = VARIATION_HINTS[slotIdx % VARIATION_HINTS.length];
  const seed = (cutIdx + 1) * 1000 + slotIdx * 137 + 17;
  return {
    prompt: `${basePrompt}. [Variant ${slotIdx + 1}/3: ${hint}]`,
    seed,
    dedupeAgainstPrevSlots: true,
  };
}
