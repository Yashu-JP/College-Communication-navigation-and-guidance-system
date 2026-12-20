/*
 * 1% NEWS — app configuration
 * ---------------------------------------------------------------------------
 * The portal is backed by the Express API under /api/portal:
 *   - Accounts, class codes, sessions and campus content live in Supabase and
 *     are accessed only through the server (HttpOnly cookie sessions).
 *   - There are no client-side demo accounts, class codes or on-screen codes.
 *
 * Google 3D Map:
 *   - Paste a Google Maps JavaScript API key below to switch on the
 *     photorealistic 3D map (<gmp-map-3d>). In Google Cloud enable
 *     "Maps JavaScript API" and "Map Tiles API" for that key and restrict it
 *     to your website's HTTP referrers.
 *   - Leave apiKey empty to use the keyless Google Maps satellite embed
 *     fallback. The 3D view switches on automatically once a key is added.
 */
window.APP_CONFIG = {
  college: {
    name: 'Don Bosco Institute of Technology',
    shortName: 'DBIT',
    address: 'Kumbalagodu, Mysore Road, Bengaluru 560074',
    location: { lat: 12.8822713, lng: 77.4448709 },
    mapsPlaceUrl: 'https://maps.app.goo.gl/HsgtXaQzwwn7C2Sy5'
  },

  collegeEmailDomains: ['dbit.edu.in', 'dbit.co.in'],

  /* First-year branch choices shown during activation. */
  branches: [
    { code: 'CSE', label: 'Computer Science & Engineering (CSE)' },
    { code: 'ISE', label: 'Information Science & Engineering (ISE)' },
    { code: 'AIML', label: 'AI & Machine Learning (AIML)' },
    { code: 'ECE', label: 'Electronics & Communication (ECE)' },
    { code: 'ME', label: 'Mechanical Engineering (ME)' },
    { code: 'CV', label: 'Civil Engineering (CV)' },
    { code: 'OTHER', label: 'Other / not sure yet' }
  ],
  sections: ['A', 'B', 'C', 'D', ''],

  password: {
    minLength: 8,
    maxLength: 128
  },

  otp: {
    length: 6,
    ttlSeconds: 600,
    resendCooldownSeconds: 20,
    maxAttempts: 5
  },

  login: {
    maxFailedAttempts: 5,
    lockoutSeconds: 60
  },

  googleMaps: {
    apiKey: '',
    /* Optional Map ID for a cloud-styled map. Leave empty to use default 3D styling. */
    mapId: '',
    center: { lat: 12.8822713, lng: 77.4448709 },
    range: 520,
    tilt: 62,
    heading: 28,
    fallbackZoom: 18,
    query: 'Don Bosco Institute of Technology, Kumbalagodu, Bengaluru 560074'
  }
};
