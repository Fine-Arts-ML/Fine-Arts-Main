// https://nuxt.com/docs/api/configuration/nuxt-config
import { accessSync, constants } from 'node:fs'
import path from 'node:path'

/**
 * Where server sessions are written.
 *
 * The same probe `getAiSettingsFile()` and `getJobsDir()` use: prefer the
 * container's persistent volume, and fall back to a project-local directory when
 * it is not writable.
 *
 * WHY THE PROBE IS NECESSARY, NOT COSMETIC
 * ----------------------------------------
 * Without it, `/app/data/sessions` simply does not exist in local development.
 * The filesystem driver creates directories on demand, but it cannot create a
 * path whose PARENT does not exist and is not writable — so the store writes
 * nowhere and every session is lost on restart, which is the identical bug with
 * a different path. Probing once at config time means the failure is impossible
 * rather than merely unlikely.
 *
 * ⚠️ In the container `/app/data` IS the `app-data` volume, so this resolves to
 * the durable path there and to `.data/sessions` everywhere else.
 */
function resolveSessionsDir(): string {
  if (process.env.SESSIONS_DIR) return process.env.SESSIONS_DIR

  const containerPath = '/app/data/sessions'
  try {
    accessSync(path.dirname(containerPath), constants.W_OK)
    return containerPath
  } catch {
    return path.join(process.cwd(), '.data', 'sessions')
  }
}

export default defineNuxtConfig({
  compatibilityDate: '2024-11-01',
  // Devtools only in development — disabled in production builds.
  devtools: {
    enabled: process.env.NODE_ENV !== 'production',

    timeline: {
      enabled: process.env.NODE_ENV !== 'production',
    },
  },
  srcDir: 'src/',
  serverDir: 'src/server/',

  modules: [
    '@nuxtjs/tailwindcss',
    '@pinia/nuxt',
    'nuxt-auth-utils',
  ],

  css: ['~/assets/css/global.css'],

  runtimeConfig: {
    db: {
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      database: process.env.DB_NAME || 'shop_management',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || 'postgres',
    },
    nextcloud: {
      host: process.env.NC_HOST || 'localhost',
      user: process.env.NC_ACC || '',
      password: process.env.NC_PASS || '',
    },
    // Auth session config
    sessionSecret: process.env.SESSION_SECRET || 'change-this-to-a-random-secret',

    // Session cookie configuration — READ BY nuxt-auth-utils.
    //
    // ⚠️ This MUST be inside `runtimeConfig`. It used to be a top-level `session`
    //    key, which Nuxt does not read at all, so none of it ever took effect:
    //    the cookie was named `nuxt-session` (the library default) and was
    //    neither httpOnly nor given an explicit maxAge.
    //
    // Secure cookies are only sent over HTTPS (enabled in production with the
    // Cloudflare Tunnel).
    session: {
      // The encryption key for the session cookie. nuxt-auth-utils reads
      // NUXT_SESSION_PASSWORD from the environment FIRST and only falls back to
      // this, so the env var remains the source of truth in both dev and the
      // container — but declaring it here means a missing variable is a visible
      // failure rather than a silent one.
      password: process.env.NUXT_SESSION_PASSWORD || '',
      name: 'shop_session',

      // ⚠️ `maxAge` HERE IS NOT THE SAME THING AS `cookie.maxAge` BELOW, and
      //    having only one of them is a silent failure.
      //
      //    h3's `sealSession()` computes the ENCRYPTED PAYLOAD's TTL from
      //    `config.maxAge`:
      //
      //        ttl: config.maxAge ? config.maxAge * 1000 : 0
      //
      //    `ttl: 0` means the sealed blob carries **no expiry of its own**. The
      //    cookie then decides when it dies — and a cookie with no `Expires`
      //    attribute is a SESSION cookie, which the browser **discards when it
      //    closes**. That is a second, independent way to be logged out, and it
      //    is invisible: the cookie is present, valid, and decrypted fine.
      //
      //    So both are set, to the same value, deliberately.
      maxAge: 7 * 24 * 60 * 60,
      cookie: {
        secure: process.env.SESSION_COOKIE_SECURE === 'true',
        // SameSite=Lax provides CSRF protection while allowing top-level navigation
        sameSite: (process.env.SESSION_COOKIE_SAMESITE || 'lax') as 'lax' | 'strict' | 'none',
        // HTTP-only cookies are not accessible via JavaScript (prevents XSS attacks)
        httpOnly: true,
        path: '/',
        // 7 days. Without this the cookie is a SESSION cookie and dies when the
        // browser closes — which is a second, independent way to be logged out.
        maxAge: 7 * 24 * 60 * 60,
      },
    },
    public: {
      defaultRole: process.env.DEFAULT_ROLE || 'user',
      isProduction: process.env.NODE_ENV === 'production',
    },
  },

  // NOTE: the session cookie configuration used to live HERE, at the top level of
  // defineNuxtConfig. **Nuxt ignores a top-level `session` key entirely** — it
  // only reads `runtimeConfig.*`. So every setting in that block was dead:
  //
  //   name: 'shop_session'  → never applied; the cookie is nuxt-auth-utils'
  //                            default, `nuxt-session`
  //   httpOnly / secure / path / maxAge → never applied
  //
  // It has been moved INTO runtimeConfig below, where nuxt-auth-utils reads it.
  // ⚠️ Changing the cookie NAME logs everyone out once, because the browser is
  //    still holding a cookie under the old name. That is expected and harmless.

  devServer: {
    port: 3000,
  },

  future: {
    compatibilityVersion: 4,
  },

  routeRules: {
    // No prerender for root - auth-dependent redirect needed
  },

  app: {
    head: {
      title: 'Shop Management',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Shop Management Application' },
      ],
      script: [
        {
          // Synchronous inline script to apply saved theme BEFORE Vue renders (prevents FOUC)
          innerHTML: '(function(){try{var t=localStorage.getItem("theme")||"auto";var isDark=t==="auto"?window.matchMedia("(prefers-color-scheme: dark)").matches:t==="dark";document.documentElement.classList.toggle("dark",isDark);document.documentElement.setAttribute("data-theme",t)}catch(e){}})();',
          tagPosition: 'head',
          tagPriority: 'high',
        },
      ],
    },
  },

  nitro: {
    storage: {
      // Server sessions (nuxt-auth-utils).
      //
      // ⚠️ IN THE CONTAINER THIS MUST BE ON THE PERSISTENT VOLUME. It was
      // `./data/sessions`, relative to the working directory — inside the
      // CONTAINER's ephemeral layer, not on the `app-data` volume mounted at
      // `/app/data`. Every session died with the container, and a restart logged
      // every user out.
      //
      // The probe below mirrors `getAiSettingsFile()` and `getJobsDir()`: use the
      // volume when its parent is writable, and fall back to a project-local
      // directory otherwise. WITHOUT the probe, `/app/data/sessions` simply does
      // not exist in local development — the store silently writes nowhere and
      // every session is lost on restart there too, which is the same bug wearing
      // a different path.
      //
      // Override with SESSIONS_DIR to relocate session storage.
      session: {
        driver: 'fs',
        base: resolveSessionsDir(),
      },
    },
  },

  // NOTE on secrets (2026-12-07): nothing new was introduced here.
  // The app uses nuxt-auth-utils, which has ALWAYS encrypted session cookies
  // with NUXT_SESSION_PASSWORD at runtime. Before, it was only set in the
  // local .env (never committed), so it felt like "no key was needed".
  // For Docker deployments the compose files now wire SESSION_SECRET from the
  // .env next to docker-compose.yml into NUXT_SESSION_PASSWORD — same key you
  // already had locally. No extra key is required beyond what you already use.
})
