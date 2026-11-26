// The waiting-list form: number, text code, "About you", done. It uses the
// Pro app's own sign-up routes on the app's server (source "website"), so a
// number is only saved once someone has proved they hold it, and lands in the
// same waiting list as numbers that tried the app.
(() => {
  "use strict";

  // The live site calls the app's server. A local copy calls a local server,
  // or the one named by ?api=http://localhost:3150.
  const LIVE = location.hostname === "www.doddle.pro" || location.hostname === "doddle.pro";
  const API = LIVE
    ? "https://app.doddle.pro"
    : new URLSearchParams(location.search).get("api") || "http://localhost:3000";

  // Cloudflare Turnstile is on when the server hands out a site key
  // (GET /api/auth/turnstile): it then refuses website code requests without
  // a pass. Both keys live in the server's settings.
  let turnstileOn = false;

  // The Pro app's trade list (prototype/apps/pro/src/lib/trades.ts). Free
  // text is fine too, as in the app.
  const TRADES = ["Electrician", "Plumber", "Appliance Repair", "HVAC, Heating & Cooling", "Handyman Services", "Gas Engineer", "Boilers", "Bricklayer, Groundworks", "Carpenter", "Carpet Cleaning", "Chimney Services", "Cleaning Services", "Concrete", "Damp Proofing, Restoration", "Elevators, Lifts, Escalators", "EV Chargers", "Fencing, Decking, Gates", "Fire & Safety Systems", "Flooring Install", "Garage Door Repair", "Gardening & Lawn Care", "General Contractor", "Glazier", "Gutter Cleaning", "Home Organising", "Home Renovation", "Junk & Waste/Rubbish Removal", "Kitchen & Bathroom Fitter", "Landscaping", "Locksmith", "Mobile Mechanic", "Moving Services", "Painter, Decorator", "Paving Asphalt", "Personal Trainer", "Pest Control", "Pet Grooming", "Photo Video", "Plasterer", "Pool Service", "Power Washing", "Property Maintenance", "Refrigeration", "Roofer / Roofing", "Scaffolding", "Security Systems", "Septic Services, Drainage & Sewer", "Snow Removal", "Solar Panels", "Tiler", "Towing Service", "Tree Service", "Upholstery & Sofa Cleaning", "Window Cleaning"];

  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const $ = (id) => document.getElementById(id);
  const steps = ["step-phone", "step-code", "step-details", "step-done"];

  let phone = "";
  let waitlistToken = null;
  let turnstileToken = null;
  let turnstileWidget = null;

  function show(step) {
    for (const s of steps) $(s).hidden = s !== step;
    setError("");
    const first = $(step).querySelector("input:not([data-no-autofocus])");
    if (first) first.focus();
  }

  function setError(text) {
    $("error").textContent = text;
    $("error").hidden = !text;
  }

  function busy(form, on) {
    for (const b of form.querySelectorAll("button")) b.disabled = on;
  }

  function done(title, body) {
    $("done-title").textContent = title;
    $("done-body").textContent = body;
    show("step-done");
  }

  // "Thanks" right after they send their details, "Hi" when they come back.
  const greeting = (firstName, cameBack) =>
    firstName ? `${cameBack ? "Hi" : "Thanks"} ${firstName}, you're on the waiting list.` : "You're on the waiting list.";

  async function post(path, body) {
    const res = await fetch(API + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* empty body */
    }
    return { status: res.status, body: json };
  }

  const OFFLINE = "Can't reach us right now. Please try again in a minute.";

  // ── 1. Number ─────────────────────────────────────────────────────────
  // Read with libphonenumber-js, the same version the app's server checks
  // numbers with (packages/shared, customer-display.ts), and the same rules:
  //   07…, 447…, 7… (10 digits)  a UK mobile
  //   +…, 00…                    has its country code
  //   972549151449               a valid number once a + is put in front
  // Anything else long enough to be a whole number asks for the country.
  const LIB = window.libphonenumber;
  const digitsOf = (s) => s.replace(/\D/g, "");
  let country = null; // ISO code chosen in the picker, e.g. "IL"

  /** { e164 } when we know the number, { needsCountry } when we need the
   *  country to read it, else {} (too short so far). */
  function readNumber(raw) {
    const t = raw.trim();
    const d = digitsOf(t);
    if (!d) return {};
    const known = (e164) => {
      const pn = LIB && LIB.parsePhoneNumberFromString(e164);
      return pn && pn.isPossible() ? { e164: pn.number, pn } : {};
    };
    if (t.startsWith("+")) return known(`+${d}`);
    if (d.startsWith("00")) return known(`+${d.slice(2)}`);
    if (d.startsWith("07") || (d.length === 10 && d.startsWith("7"))) return known(`+44${d.replace(/^0/, "")}`);
    if (d.startsWith("440")) return known(`+44${d.slice(3)}`);
    if (d.startsWith("447")) return known(`+${d}`);
    // A whole number with its code but no + (33612345678) is read as one even
    // when a country was picked earlier; one starting 0 is national.
    const intl = !d.startsWith("0") && LIB && LIB.parsePhoneNumberFromString(`+${d}`);
    if (intl && intl.isValid()) return { e164: intl.number, pn: intl };
    if (country && LIB) {
      const pn = LIB.parsePhoneNumberFromString(t, country);
      return pn && pn.isPossible() ? { e164: pn.number, pn, national: true } : {};
    }
    return d.length > 7 ? { needsCountry: true } : {};
  }

  /** As people write it: UK numbers and numbers typed with the picker in
   *  their national form ("07930 899 756", "054 915 1449", "06 12 34 56 78"),
   *  others with their country code ("+972 54 915 1449"). */
  function pretty(pn, national) {
    let n = pn.formatNational().replace(/[()-]/g, " ").replace(/\s+/g, " ").trim();
    if (pn.countryCallingCode === "44") n = n.replace(/^(07\d{3}) (\d{3})(\d{3})$/, "$1 $2 $3");
    if (national || pn.countryCallingCode === "44") return n;
    return `+${pn.countryCallingCode} ${n.replace(/^0/, "")}`;
  }

  /** Show the picker when it's needed (or already in use), and tidy the
   *  number into its spaced form once it is complete. */
  function refreshNumber({ tidy }) {
    const input = $("phone");
    const read = readNumber(input.value);
    $("country").hidden = !(read.needsCountry || (country && read.national));
    if (tidy && read.pn && read.pn.isValid()) {
      const shown = pretty(read.pn, read.national);
      if (shown !== input.value) input.value = shown;
    }
  }

  $("phone").addEventListener("input", (e) => {
    const atEnd = e.target.selectionStart === e.target.value.length;
    refreshNumber({ tidy: atEnd && e.inputType !== "deleteContentBackward" });
  });
  $("phone").addEventListener("blur", () => refreshNumber({ tidy: true }));

  // ── Country picker ────────────────────────────────────────────────────
  // Every country the library knows, named in English, the UK first.
  // Typing filters by the start of any word of the name, or the code:
  // "bra" → Brazil, "ind" → India and Indonesia, "972" → Israel.
  const regionName = (() => {
    try {
      const names = new Intl.DisplayNames(["en-GB"], { type: "region" });
      return (iso) => names.of(iso) || iso;
    } catch {
      return (iso) => iso;
    }
  })();
  const flagOf = (iso) => String.fromCodePoint(...[...iso].map((c) => 0x1f1a5 + c.charCodeAt(0)));
  const COUNTRIES = (LIB ? LIB.getCountries() : [])
    .map((iso) => ({ iso, name: regionName(iso), dial: LIB.getCountryCallingCode(iso), flag: flagOf(iso) }))
    .sort((a, b) => (a.iso === "GB" ? -1 : b.iso === "GB" ? 1 : a.name.localeCompare(b.name)));

  let matches = COUNTRIES;
  let active = 0;

  function filterCountries(q) {
    const query = q.trim().toLowerCase().replace(/^\+/, "");
    if (!query) return COUNTRIES;
    if (/^\d+$/.test(query)) return COUNTRIES.filter((c) => c.dial.startsWith(query));
    const starts = COUNTRIES.filter((c) => c.name.toLowerCase().startsWith(query));
    const words = COUNTRIES.filter(
      (c) => !starts.includes(c) && c.name.toLowerCase().split(/[\s,().-]+/).some((w) => w.startsWith(query)),
    );
    return [...starts, ...words];
  }

  function renderList() {
    const list = $("country-list");
    list.replaceChildren(
      ...(matches.length
        ? matches.map((c, i) => {
            const li = document.createElement("li");
            li.setAttribute("role", "option");
            li.setAttribute("aria-selected", String(i === active));
            li.dataset.iso = c.iso;
            li.innerHTML = `<span>${c.flag}</span><span class="name"></span><span class="dial">+${c.dial}</span>`;
            li.querySelector(".name").textContent = c.name;
            return li;
          })
        : [Object.assign(document.createElement("li"), { className: "none", textContent: "No match" })]),
    );
    const current = list.children[active];
    if (current && current.scrollIntoView) current.scrollIntoView({ block: "nearest" });
  }

  function openMenu(seed = "") {
    $("country-menu").hidden = false;
    $("country-button").setAttribute("aria-expanded", "true");
    $("country-search").value = seed;
    matches = filterCountries(seed);
    active = Math.max(0, country && !seed ? matches.findIndex((c) => c.iso === country) : 0);
    renderList();
    $("country-search").focus();
  }

  function closeMenu() {
    $("country-menu").hidden = true;
    $("country-button").setAttribute("aria-expanded", "false");
  }

  function choose(iso) {
    const c = COUNTRIES.find((x) => x.iso === iso);
    if (!c) return;
    country = iso;
    $("country-label").replaceChildren(
      Object.assign(document.createElement("span"), { textContent: c.flag }),
      Object.assign(document.createElement("span"), { textContent: `+${c.dial}` }),
    );
    $("country-button").classList.remove("empty");
    closeMenu();
    setError("");
    refreshNumber({ tidy: true });
    $("phone").focus();
  }

  $("country-button").classList.add("empty");
  $("country-button").addEventListener("click", () => ($("country-menu").hidden ? openMenu() : closeMenu()));
  // Typing on the closed button starts a search with that letter.
  $("country-button").addEventListener("keydown", (e) => {
    if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      openMenu(e.key);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      openMenu();
    }
  });
  $("country-search").addEventListener("input", (e) => {
    matches = filterCountries(e.target.value);
    active = 0;
    renderList();
  });
  $("country-search").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!matches.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      renderList();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (matches[active]) choose(matches[active].iso);
    } else if (e.key === "Escape") {
      closeMenu();
      $("country-button").focus();
    }
  });
  $("country-list").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-iso]");
    if (li) choose(li.dataset.iso);
  });
  document.addEventListener("mousedown", (e) => {
    if (!$("country").contains(e.target)) closeMenu();
  });

  $("step-phone").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const typed = $("phone").value.trim();
    if (digitsOf(typed).length < 6) return setError("Enter your mobile number.");
    const read = readNumber(typed);
    if (read.needsCountry || (!read.e164 && !country && digitsOf(typed).length > 7)) {
      $("country").hidden = false;
      $("country-button").focus();
      return setError("Choose your country code.");
    }
    // Without the library (blocked or failed to load) the server reads it.
    const raw = read.e164 || typed;
    const shown = read.pn ? pretty(read.pn, read.national) : typed;
    if (turnstileOn && !turnstileToken) return setError("One moment, then try again.");

    busy(form, true);
    try {
      const res = await post("/api/auth/request-otp", { phone: raw, source: "website", turnstileToken });
      if (res.status !== 200) return setError(res.body.error || "Couldn't send a code. Please try again.");
      phone = raw;
      $("code").value = "";
      $("code-label").textContent = `Enter the code we sent to ${shown}.`;
      track("number_submitted");
      show("step-code");
    } catch {
      setError(OFFLINE);
    } finally {
      busy(form, false);
      // A Turnstile pass is good for one request.
      if (turnstileWidget !== null) {
        turnstileToken = null;
        window.turnstile.reset(turnstileWidget);
      }
    }
  });

  // ── 2. Code ───────────────────────────────────────────────────────────
  $("code").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
    if (e.target.value.length === 6) $("step-code").requestSubmit();
  });

  $("step-code").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const otp = $("code").value;
    if (otp.length !== 6) return setError("Enter the 6-digit code.");

    busy(form, true);
    try {
      const res = await post("/api/auth/verify-otp", { phone, otp, source: "website" });
      if (res.status === 401) {
        $("code").value = "";
        return setError("That code didn't work. Check it and try again.");
      }
      if (res.status !== 200) return setError("Something went wrong. Please try again.");
      if (res.body.approved) {
        identify();
        track("already_approved");
        return done("You already have access.", "Open Doddle on your phone to sign in.");
      }
      waitlistToken = res.body.waitlistToken;
      if (res.body.detailsSent) {
        identify();
        track("already_waitlisted");
        return done(greeting(res.body.firstName, true), "We'll be in touch soon.");
      }
      identify();
      track("code_verified");
      show("step-details");
    } catch {
      setError(OFFLINE);
    } finally {
      busy(form, false);
    }
  });

  $("change-number").addEventListener("click", () => show("step-phone"));

  // ── 3. About you ──────────────────────────────────────────────────────
  // "Your trade" lists the app's trades as they type (any part of the name,
  // as in the app's TradePicker), or offers their own words when nothing
  // matches. Drawn in the page rather than a browser datalist, so session
  // replays show it.
  let tradeMatches = [];
  let tradeActive = -1;

  function tradeOptions(q) {
    const query = q.trim().toLowerCase();
    const list = query ? TRADES.filter((t) => t.toLowerCase().includes(query)) : TRADES;
    if (list.length) return list.map((t) => ({ value: t, label: t }));
    return query ? [{ value: q.trim(), label: `Use “${q.trim()}” as your trade`, custom: true }] : [];
  }

  function renderTrades() {
    const list = $("trade-list");
    list.replaceChildren(
      ...tradeMatches.map((o, i) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === tradeActive));
        li.dataset.index = String(i);
        if (o.custom) li.className = "custom";
        li.textContent = o.label;
        return li;
      }),
    );
    const current = list.children[tradeActive];
    if (current && current.scrollIntoView) current.scrollIntoView({ block: "nearest" });
  }

  function openTrades() {
    tradeMatches = tradeOptions($("trade").value);
    tradeActive = -1;
    $("trade-list").hidden = !tradeMatches.length;
    $("trade").setAttribute("aria-expanded", String(!$("trade-list").hidden));
    renderTrades();
  }

  function closeTrades() {
    $("trade-list").hidden = true;
    $("trade").setAttribute("aria-expanded", "false");
  }

  function pickTrade(i) {
    const o = tradeMatches[i];
    if (!o) return;
    $("trade").value = o.value;
    closeTrades();
    track("trade_picked", { trade: o.value, custom: !!o.custom });
    $("email").focus();
  }

  $("trade").addEventListener("focus", openTrades);
  $("trade").addEventListener("input", openTrades);
  $("trade").addEventListener("keydown", (e) => {
    const open = !$("trade-list").hidden;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) openTrades();
      if (!tradeMatches.length) return;
      tradeActive = (tradeActive + (e.key === "ArrowDown" ? 1 : -1) + tradeMatches.length) % tradeMatches.length;
      renderTrades();
    } else if (e.key === "Enter" && open && tradeActive >= 0) {
      e.preventDefault();
      pickTrade(tradeActive);
    } else if (e.key === "Escape" || e.key === "Tab") {
      closeTrades();
    }
  });
  // mousedown, before the input's blur, so the tap lands on the item.
  $("trade-list").addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-index]");
    if (!li) return;
    e.preventDefault();
    pickTrade(Number(li.dataset.index));
  });
  document.addEventListener("mousedown", (e) => {
    if (!e.target.closest(".combo")) closeTrades();
  });

  $("step-details").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = $("name").value.trim();
    const trade = $("trade").value.trim();
    const email = $("email").value.trim();
    if (!name) return setError("Enter your name.");
    if (!trade) return setError("Enter your trade.");
    if (!EMAIL.test(email)) return setError("Enter a valid email.");

    busy(form, true);
    try {
      const res = await post("/api/auth/waitlist", {
        token: waitlistToken,
        name,
        companyName: $("company").value.trim(),
        trade,
        email,
      });
      if (res.status === 401) {
        // The token lasts an hour.
        show("step-phone");
        return setError("That took a while. Please enter your number again.");
      }
      if (res.status !== 200) return setError("Couldn't send that. Please try again.");
      track("details_submitted", { trade });
      personDetails({ name, company_name: $("company").value.trim() || null, trade_type: trade, email });
      done(greeting(name.split(/\s+/)[0]), "We'll be in touch soon.");
    } catch {
      setError(OFFLINE);
    } finally {
      busy(form, false);
    }
  });

  // ── Turnstile ─────────────────────────────────────────────────────────
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = reject;
      document.head.append(s);
    });
  }

  (async () => {
    try {
      const { siteKey } = await (await fetch(API + "/api/auth/turnstile")).json();
      if (!siteKey) return;
      turnstileOn = true;
      window.onTurnstileLoad = () => {
        turnstileWidget = window.turnstile.render("#turnstile", {
          sitekey: siteKey,
          appearance: "interaction-only",
          action: "website", // the app uses the same widget with "app"
          callback: (t) => (turnstileToken = t),
          "expired-callback": () => (turnstileToken = null),
        });
      };
      await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit");
    } catch {
      /* the server says no when it needs a pass we couldn't get */
    }
  })();

  // ── PostHog ───────────────────────────────────────────────────────────
  // The same project as the Pro app, told apart by "surface", and recorded
  // the same way (apps/pro/src/lib/analytics.ts): typed values are visible
  // in replays, passwords aside. No cookies or local storage ("memory"), so
  // no consent banner. A visit is anonymous until the code is verified; from
  // then on it belongs to a person whose ID is their number, with the
  // details they send, under the app's property names.
  const ph = () => (window.posthog && window.posthog.__loaded ? window.posthog : null);
  let identified = false;

  function track(step, props = {}) {
    ph()?.capture("waitlist_step", { step, ...props });
  }

  function identify() {
    if (!ph() || !phone.startsWith("+")) return;
    ph().identify(phone, { phone_number: phone }, { waitlist_source: "website" });
    identified = true;
  }

  function personDetails(set) {
    ph()?.setPersonProperties(set, { joined_waitlist_at: new Date().toISOString() });
  }

  // Highlighted text, once the selection settles, and copied text: the Pro
  // app and the legal pages send the same two events.
  function watchSelection() {
    const selected = () => String(document.getSelection() || "").trim();
    let last = "";
    let timer;
    document.addEventListener("selectionchange", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const text = selected();
        if (text.length < 3 || text === last) return;
        last = text;
        ph()?.capture("text_selected", { text: text.slice(0, 500), length: text.length });
      }, 800);
    });
    document.addEventListener("copy", () => {
      const text = selected();
      if (text) ph()?.capture("text_copied", { text: text.slice(0, 500), length: text.length });
    });
  }

  // The Privacy and Terms links open in a new tab, so the form keeps what was
  // typed, and carry this visit on to the legal pages, so they join the same
  // recording and person (legal/src/analytics.js). A local copy can point
  // them at a local Pro app with ?app=http://localhost:5208.
  const APP = LIVE ? "" : new URLSearchParams(location.search).get("app");
  if (APP) {
    for (const a of document.querySelectorAll('a[href*="/legal/"]')) a.href = APP + new URL(a.href).pathname;
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href*="/legal/"]');
    if (!a || !ph()) return;
    const url = new URL(a.href);
    url.searchParams.set("ph_did", ph().get_distinct_id());
    url.searchParams.set("ph_sid", ph().get_session_id());
    url.searchParams.set("ph_idf", identified ? "1" : "0");
    a.href = url.toString();
  });

  (async () => {
    try {
      const cfg = await (await fetch(API + "/api/analytics/config")).json();
      if (!(cfg.enabled && cfg.key)) return;
      await loadScript(`${cfg.assetHost}/static/array.js`);
      window.posthog.init(cfg.key, {
        api_host: cfg.host,
        persistence: "memory",
        person_profiles: "identified_only",
        capture_pageview: true,
        disable_session_recording: false,
        session_recording: { maskAllInputs: false, maskInputOptions: { password: true } },
        capture_exceptions: true,
        enable_recording_console_log: true,
      });
      window.posthog.register({ surface: "website", environment: LIVE ? "pilot" : "local" });
      watchSelection();
    } catch {
      /* analytics is optional */
    }
  })();
})();
