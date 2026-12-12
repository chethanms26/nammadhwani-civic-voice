export const P0_VERIFICATION_ENABLED = process.env.NEXT_PUBLIC_P0_VERIFICATION !== "false";
export const P1_WARD_ENABLED = process.env.NEXT_PUBLIC_P1_WARD !== "false";
export const P2_CONFIRM_ENABLED = process.env.NEXT_PUBLIC_P2_CONFIRM !== "false";
export const P3A_VOICE_UX_ENABLED = process.env.NEXT_PUBLIC_P3A_VOICE_UX !== "false";
export const P3B_REFINE_ENABLED = process.env.NEXT_PUBLIC_P3B_REFINE !== "false";
export const P4_ESCALATION_ENABLED = process.env.NEXT_PUBLIC_P4_ESCALATION !== "false";
export const ENABLE_SARVAM =
  process.env.NEXT_PUBLIC_ENABLE_SARVAM === "true" ||
  process.env.ENABLE_SARVAM === "true";
