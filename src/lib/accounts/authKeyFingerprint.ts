// free of imports: the preview's Vite config seeds a session with it too (vite.preview.config.ts)

/** The DC whose auth key an account's state is kept under: a new key there drops the state */
export const BASE_DC_ID = 2;

export default function getAuthKeyFingerprint(authKey: string) {
  return authKey.slice(0, 8);
}
