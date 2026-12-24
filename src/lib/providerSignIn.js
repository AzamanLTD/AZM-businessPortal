/**
 * Google and Apple sign-in for the portal, through the same Firebase project
 * as the app: the server knows an account by the identity Firebase gives it.
 *
 * What comes back is a signed proof (an ID token). It is handed to our server,
 * which decides (POST /api/auth/business-session/sso); nothing here signs
 * anyone in. Firebase keeps nothing in this browser: its state is in memory
 * and is dropped as soon as the proof is taken.
 *
 * The four VITE_FIREBASE_* values are public identifiers, not secrets. Without
 * them no button is offered. Apple also needs a Services ID in Firebase, so it
 * is offered only when VITE_SSO_PROVIDERS names it ("google,apple").
 */
const env = import.meta.env;
const NAMES = { google: 'Google', apple: 'Apple' };
export const providerName = (provider) => NAMES[provider] || 'that provider';

function config() {
  const c = {
    apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID,
  };
  return Object.values(c).every(Boolean) ? c : null;
}

/** The providers a button is offered for: [] when this build is not set up for any. */
export function offeredProviders() {
  if (!config()) return [];
  const chosen = String(env.VITE_SSO_PROVIDERS || 'google').split(',').map((p) => p.trim().toLowerCase());
  return Object.keys(NAMES).filter((p) => chosen.includes(p));
}

let loading = null;
/** Loads the sign-in code ahead of the press: a browser blocks a window opened long after it. */
export function prepareProviderSignIn() {
  loading ??= Promise.all([import('firebase/app'), import('firebase/auth')])
    .then(([app, auth]) => ({
      auth,
      session: auth.initializeAuth(app.initializeApp(config(), 'portal-sign-in'), {
        persistence: auth.inMemoryPersistence, popupRedirectResolver: auth.browserPopupRedirectResolver,
      }),
    }))
    .catch((error) => { loading = null; throw error; });
  return loading;
}

const CLOSED = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']);
const wordsFor = (code, name) => ({
  'auth/popup-blocked': `Your browser blocked the ${name} window. Allow pop-ups for this page and try again.`,
  'auth/unauthorized-domain': `${name} sign-in is not set up for this web address yet.`,
  'auth/operation-not-allowed': `${name} sign-in is not switched on yet.`,
  'auth/account-exists-with-different-credential': 'This email joined another way. Use the sign-in you joined with.',
}[code] || `${name} sign-in did not finish. Check your connection and try again.`);

/**
 * Opens the provider's own window and returns the proof, or null when the
 * person closed it. Always a fresh sign-in, so it also proves who is there
 * now (setting a password needs that).
 */
export async function askProvider(provider) {
  const name = providerName(provider);
  try {
    const { auth, session } = await prepareProviderSignIn();
    let way;
    if (provider === 'apple') {
      way = new auth.OAuthProvider('apple.com');
      way.addScope('email');
    } else {
      way = new auth.GoogleAuthProvider();
      way.setCustomParameters({ prompt: 'select_account' });
    }
    const { user } = await auth.signInWithPopup(session, way);
    try {
      return await user.getIdToken();
    } finally {
      auth.signOut(session).catch(() => {});
    }
  } catch (error) {
    if (CLOSED.has(error?.code)) return null;
    throw Object.assign(new Error(wordsFor(error?.code, name)), { code: 'PROVIDER_SIGN_IN_FAILED' });
  }
}
