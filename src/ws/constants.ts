/**
 * Public OAuth client ID of the Wealthsimple web app, as sent in the POST to /v1/oauth/v2/token
 * on my.wealthsimple.com. If Wealthsimple rotates it, the login form's "client_id override" takes
 * the new value.
 */
export const CLIENT_ID = '4da53ac2b03225bed1550eba8e4611e086c7b905a3855e6ed12ea08c246758fa';

export const API_HOST = 'https://api.production.wealthsimple.com';
export const GRAPHQL_URL = 'https://my.wealthsimple.com/graphql';
export const TOKEN_URL = `${API_HOST}/v1/oauth/v2/token`;
export const TOKEN_INFO_URL = `${API_HOST}/v1/oauth/v2/token/info`;
export const LOGIN_CHALLENGE_URL = `${API_HOST}/v1/login_challenge`;
export const PASSKEY_OPTIONS_URL = `${API_HOST}/v1/webauthn/authentication/options`;
export const PASSKEY_REDIRECT_URI = 'https://my.wealthsimple.com/app/login';
export const SCOPE = 'invest.read trade.read tax.read';

// reqwest (the host broker) sends no User-Agent of its own.
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
export const WS_CLIENT_HEADER = '@wealthsimple/wealthsimple';
