/*
 * 1% NEWS — app configuration
 * ---------------------------------------------------------------------------
 * This repository runs in client-side demo mode:
 *   - Accounts, class codes, sessions and campus content are stored in this
 *     browser (localStorage / sessionStorage). No server is required.
 *   - demoMode: true  -> demo staff/student accounts are seeded, demo access
 *     hints are shown on the sign-in screens, and verification codes are
 *     displayed on screen (there is no SMS/email service in demo mode).
 *   - demoMode: false -> demo seeds and on-screen codes are disabled. A real
 *     deployment must connect a backend / OTP sender (see README.md).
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
  demoMode: true,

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

  session: {
    studentHours: 12,
    staffHours: 8
  },

  password: {
    minLength: 8,
    maxLength: 128,
    pbkdf2Iterations: 150000
  },

  otp: {
    length: 6,
    ttlSeconds: 600,
    resendCooldownSeconds: 20,
    maxAttempts: 5,
    completeMinutes: 10
  },

  login: {
    maxFailedAttempts: 5,
    lockoutSeconds: 60
  },

  /* Seeded only while demoMode is true. Change these before sharing a demo. */
  demo: {
    staff: {
      email: 'faculty@dbit.edu.in',
      username: 'faculty',
      password: 'Dbit@2026',
      displayName: 'Faculty Coordinator',
      designation: 'Faculty Coordinator',
      department: 'First Year'
    },
    student: {
      studentId: 'DBIT-FY26-0001',
      password: 'Student@2026',
      fullName: 'Demo Student',
      branch: 'CSE',
      section: 'A'
    },
    classCode: {
      code: 'DBIT-FY26',
      label: 'First-Year 2026–27 (demo class)',
      branch: 'ANY'
    }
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
