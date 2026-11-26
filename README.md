# Doddle — www.doddle.pro

One page with a waiting-list form, published by **Doddle AI Ltd** (registered in England and Wales, company number 17599856, 20 Wenlock Road, London N1 7GU). It is kept hard to find while Doddle is in private beta: `noindex, nofollow`, no sitemap, and no links except Privacy and Terms.

No build step: plain HTML, one stylesheet, one script.

## Files

| File | Purpose |
|---|---|
| `index.html` | The page |
| `styles.css` | Light only, on the Pro app's palette |
| `waitlist.js` | The waiting-list form, Turnstile and PostHog |
| `vendor/libphonenumber-min-1.11.20.js` | The phone-number library the app's server uses (`libphonenumber-js`, same version), for reading and spacing numbers |
| `privacy.html`, `terms.html` | Redirects to the live pages on `app.doddle.pro/legal/` (the old Unit 37 OÜ versions are gone) |
| `icon-192.png`, `apple-touch-icon.png` | The Pro app's icon |

## The waiting-list form

It calls the Pro app's sign-up routes on `https://app.doddle.pro` with `source: "website"`:

1. `POST /api/auth/request-otp` texts a code, through Twilio Verify.
2. `POST /api/auth/verify-otp` checks it. A number already approved is told it has access. A number already on the list with its details is greeted by first name. Anyone else goes on.
3. `POST /api/auth/waitlist` saves name, company, trade and email.

Numbers land in the production `signup_waitlist` table with `source = 'website'`. The server's CORS list allows this origin.

Turnstile (Cloudflare widget "Doddle") is on when the server has both `CLOUDFLARE_TURNSTILE_SITE_KEY` and `CLOUDFLARE_TURNSTILE_SECRET_KEY` set. The page gets the site key from `GET /api/auth/turnstile`.

PostHog events go to the Pro app's project with `surface: "website"`. Sessions are recorded like the app's: typed values are visible, passwords masked. PostHog keeps nothing on the device, so there is no cookie banner. Each step is a `waitlist_step` event.

## Local preview

Run a local server from the mvp repo, then:

```bash
python3 -m http.server 8899
```

Open `http://localhost:8899/?api=http://localhost:3000`, with `api` pointing at that server.

## Deploy

Pushing to `main` publishes to GitHub Pages through `.github/workflows/deploy.yml`. The custom domain `www.doddle.pro` is set in the repo's Pages settings. The bare `doddle.pro` is kept for the app's invoice links (`/i/…`), served by the app's server, not by this site.

GitHub Pages on the free plan only serves public repos, so this repo stays public. Nothing in it is secret.
