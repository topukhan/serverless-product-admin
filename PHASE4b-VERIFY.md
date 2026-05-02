# Phase 4b — Verify (Notices / Announcements)

This phase adds an admin-authored notice system: pick the message, the style
(strip / card / modal), the placement(s), the tone, the optional CTA, and the
time window. Notices coordinate with the discount announcement bar — when a
sitewide top strip notice is active, the announcement bar steps aside.

## Step 1 — Apply the migration

```bash
npx supabase db push
```

This adds:
- Table: `notices`
- Public RPC: `get_active_notices(placement)`
- Constraints: marquee restricted to strip; `top_global` placement requires
  strip style; `home_modal` placement requires modal style.

## Step 2 — Run dev server

```bash
npm run dev
```

---

## Admin: Notices page

### Nav + empty state
1. Sign in. Sidebar shows a new **Notices** entry (megaphone icon) right
   under Promo codes. Click it. Empty state: "No notices yet."

### Create — sitewide strip with marquee
2. Click **+ New notice**.
3. Fill: title = `Free shipping`, body = `Today only on orders over ৳1000`,
   style = Strip, tone = Primary, marquee = on, placement
   `top_global` ticked, no CTA, no time window. Click **Save**.
4. Toast "Notice created". Row shows the title, a `strip` chip, `marquee`
   note, and the placement label.

### Create — home below-nav card with CTA → product
5. Add another: title = `New arrivals dropping`, body = `Check out our
   latest catalog updates.`, style = Card, tone = Info, placement
   `home_below_nav`, CTA = "Go to a product", choose any product, label
   = `See it`. Save.

### Create — first-visit modal with CTA → category
6. Add another: title = `Welcome!`, body = `10% off your first order in
   the bestseller category.`, style = Modal, tone = Success, placement
   `home_modal`, CTA = "Filter products by category", choose any
   category, label = `Shop bestsellers`. Save.

### Create — product detail tip
7. Add another: title omitted, body = `Need a different size? Message us
   on chat.`, style = Card, tone = Neutral, placement `product_detail`,
   no CTA, dismissable on. Save.

### Constraint guards
8. Try creating a notice with style = Card and placement = `top_global`.
   Toast: "Sitewide top strip is only available for the Strip style."
9. Try style = Strip with `home_modal`. Toast warns about modal style.
10. Try marquee = on with style = Card. Server-side constraint should
    block — toast surfaces the friendly "Marquee only works with the
    Strip style" copy.
11. Try ends_at earlier than starts_at. Toast: `"Ends at" must be after
    "Starts at".`
12. Pick CTA = product but leave the dropdown unselected. Toast: "Pick a
    target for the call-to-action."

### Active toggle + edit + delete
13. Flip a notice's active toggle off → reload → toggle stays off.
14. Click **Edit** → form opens inline → change tone to Warning → Save →
    summary updates without refresh.
15. Click **✕** delete on a row → confirm dialog → row removes.

---

## Storefront — strip + announcement-bar priority

16. With the marquee strip from step 4 active, refresh the home page.
    A primary-tone strip shows above the header with the title + body
    scrolling smoothly to the left. Scrolling is seamless (no visible jump).
17. The discount announcement bar (from Phase 4a) is **suppressed** as
    long as the top_global notice is active — verify by ensuring no
    second strip appears below the notice.
18. Click the **✕** on the notice strip. It animates out. Refresh — it
    stays dismissed for the rest of the session.
19. Open a new tab / new browser session. The strip reappears (sessionStorage
    is per-tab/per-session, intentional).
20. Deactivate the strip notice in admin. Refresh public page. The
    announcement bar (if you have a featured promo code from Phase 4a)
    returns to its slot.

---

## Storefront — home below-nav card

21. With step 5's card notice active, open `#/`. An info-tone card
    appears between the header and the banner carousel: rounded panel,
    icon on the left, title bold, body below, CTA button on the right
    of the body, a dismiss ✕ in the top corner.
22. Click the CTA "See it" → navigates to that product page.
23. Hit **Back** to return home → the card is still there.
24. Dismiss it via ✕ → re-render home (navigate away + back) → card
    stays dismissed in this session.
25. With **no** notices placed at `home_below_nav`, the home page has no
    extra spacing/margin between the header and the carousel — verify
    that disabling all such notices in admin restores the original
    layout.

---

## Storefront — first-visit modal

26. With step 6's modal active, hard-reload the home page in a fresh
    session. Modal pops in with backdrop blur, scale-in animation,
    success tone (green icon), title + body, CTA button, and a Close
    button.
27. Press **ESC** → modal closes.
28. Reload home → modal does **not** re-appear (session-scoped).
29. Open a new browser session → modal re-appears (until dismissed
    again).
30. Click outside the modal (on backdrop) → closes.
31. Click the CTA → navigates to category-filtered products list →
    modal closes.
32. Mark the modal notice's `closeable = false` in admin. Reload home →
    modal renders without the X / close / ESC. CTA still works
    (navigation triggers close indirectly). Toggle it back on after
    test.

---

## Storefront — product detail card

33. Open any `#/product/<id>` with step 7's notice active. The neutral
    card renders just above the product hero, full-width within the
    container, with appropriate margin below before the gallery.
34. Visit a different product → the same notice renders (it applies to
    all PDPs in v1).
35. Dismiss it on one product → it stays dismissed across products in
    the same session (dismiss key is per-notice-id, not per-page).

---

## Time-bound

36. Create a notice with `starts_at` set 5 minutes in the future. Reload
    public site → notice does NOT appear.
37. Wait until starts_at passes (or set it to now-ish), reload → notice
    appears.
38. Set `ends_at` 1 minute in the past. Reload → notice gone.

---

## Theme coverage (dark + light)

39. Switch the site theme between light and dark via your usual control.
    For each style + tone combination tested, verify:
    - Strip: solid tone background remains legible; CTA pill contrasts.
    - Card: soft tinted background reads cleanly; border is visible but
      not harsh.
    - Modal: backdrop blur + card surface honor the theme; tone icon
      circle stays bold.

---

## RLS sanity

40. As anon, in browser console:
    ```js
    const { error } = await window.supabase?.from('notices')?.select('*');
    ```
    → empty / no permission.
41. `get_active_notices` RPC is callable as anon (storefront needs it).

---

## Build check

```bash
npm run build
```

No errors expected.

---

When all 41 checks pass, reply **"phase 4b done"**.
