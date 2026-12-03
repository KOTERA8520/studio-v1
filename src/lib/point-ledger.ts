import { ModelTier, PipelineStep } from '@/types/studio';

const POINT_COST_MATRIX: Record<PipelineStep, Record<ModelTier, number>> = {
  NOVEL: { FLASH: 10, PRO: 30, ULTRA: 100 },
  STORYBOARD: { FLASH: 20, PRO: 50, ULTRA: 150 },
  STORYBOARD_IMAGE: { FLASH: 5, PRO: 15, ULTRA: 40 },
  VIDEO_SINGLE: { FLASH: 50, PRO: 100, ULTRA: 300 },
};

export async function deductPointsOrThrow(
  userId: string,
  step: PipelineStep,
  tier: ModelTier,
  isPhaseOneAdmin: boolean = true
): Promise<{ deducted: number; remaining: number }> {
  const unitCost: number = POINT_COST_MATRIX[step][tier];
  const INITIAL_MOCK_BALANCE: number = 10000;

  if (isPhaseOneAdmin) {
    console.log(`[Phase 1 Admin Bypass] User: ${userId} | Step: ${step} | Tier: ${tier} | Cost: ${unitCost}pt`);
    return { deducted: 0, remaining: 999999 };
  }

  const remainingBalance: number = INITIAL_MOCK_BALANCE - unitCost;
  if (remainingBalance < 0) {
    throw new Error(`포인트 잔액이 부족합니다. (필요: ${unitCost}pt, 보유: ${INITIAL_MOCK_BALANCE}pt)`);
  }

  return { deducted: unitCost, remaining: remainingBalance };
}
