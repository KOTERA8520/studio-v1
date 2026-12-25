import { buildVariantPrompt } from '@/lib/webtoon/variantPrompt';

// 전체 재생성 / 슬롯 재생성 루프 안
const { prompt, seed } = buildVariantPrompt(cut.visualPrompt, slotIdx, cutIdx);
await generateSlotImage({
  projectTitle,
  chapterNo,
  slotKey,
  slotIdx,
  prompt,
  seed,
});
