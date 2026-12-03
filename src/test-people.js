// The fictional people who exist on STAGING only: the staging reset (src/staging.ts) creates them with these roles,
// the test sign-in accepts only them, and scripts/seed-staging.mjs and the end-to-end tests (e2e/) act as them.
// They are not real people and have no Google accounts, so they can never sign in to the live ad library.
// Plain JS so the Node scripts can import it too.

/** @type {Record<string, { email: string, name: string, role: 'viewer' | 'editor' | 'admin' }>} */
export const TEST_PEOPLE = {
  viewer: { email: 'vic.viewer@overyondr.com', name: 'Vic Viewer', role: 'viewer' },
  editor: { email: 'eddie.editor@overyondr.com', name: 'Eddie Editor', role: 'editor' },
  editor2: { email: 'erin.editor@overyondr.com', name: 'Erin Editor', role: 'editor' },
  admin: { email: 'ada.admin@overyondr.com', name: 'Ada Admin', role: 'admin' },
};

export const TEST_EMAILS = Object.values(TEST_PEOPLE).map((p) => p.email);
