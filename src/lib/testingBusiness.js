/**
 * Azaman's own testing businesses (BusinessProfile.isTesting on the server).
 * Everything works in one except money: it is never verified and no payment
 * can be made, so the portal does not ask it to send documents. A server
 * without the mark never sends it, and every business is then a real one.
 */
export const isTestingBusiness = (profile) => profile?.isTesting === true;

/** Whether the portal should still ask this business to verify itself. */
export const needsVerification = (profile) => !isTestingBusiness(profile) && profile?.kybStatus !== 'VERIFIED';
