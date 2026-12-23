-- Forward-compatible user onboarding checklist preference
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "onboardingDismissed" BOOLEAN NOT NULL DEFAULT false;
