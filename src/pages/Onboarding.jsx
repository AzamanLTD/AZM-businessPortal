import BuildYourPlace from '@/onboarding/BuildYourPlace';

/**
 * A new business sets itself up here: "Build your place" (plan V.7), a guided
 * flow where the place assembles as the questions are answered. It replaces the
 * old two-step form; the same page also serves /onboarding once the business
 * exists, so the set-up can be finished later.
 */
export default function Onboarding() {
  return <BuildYourPlace />;
}
