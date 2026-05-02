# Phase 4a — Verify (Discount codes / Promo codes)

This phase adds promo codes that customers can redeem at checkout and admins
can apply when creating or editing orders. The same SQL helpers run for both
paths, so behavior is guaranteed identical between customer checkout and admin
order creation/editing.

## Step 1 — Apply the migration

```bash
npx supabase db push
```

This adds:
- Tables: `discount_codes`, `discount_redemptions`
- Column: `orders.discount_code_id` (nullable FK)
- Helpers: `_resolve_discount_code`, `_record_discount_redemption`
- Public RPC: `validate_discount_code(code, subtotal, customer_token)`
- Re-creates: `place_order`, `create_admin_order`, `update_order_pending`,
  `update_order_charges`, `notify_new_order` (all extended for discount support)

**Verify in Table Editor:**
- 2 new tables exist with correct columns
- `orders` has new `discount_code_id` column (nullable, FK to `discount_codes`)
- RLS: only admins can read/write `discount_codes`; only admins can read
  `discount_redemptions`

## Step 2 — Run dev server

```bash
npm run dev
```

---

## Admin: create promo codes

### List + nav
1. Sign in at `#/admin/login`. Sidebar shows a new **Promo codes** entry
   (with a percent-sign icon) between Banners and Theme & Branding. Click it.
2. Page heading "Promo codes". Empty state: "No promo codes yet."

### Create — percent
3. Click **+ New promo code**. Form expands with: Code, Type (Percent/Fixed),
   Value, Min order subtotal, Total usage limit, Per-customer limit, Valid
   from, Valid until.
4. Fill: code = `SUMMER25`, type = Percent, value = `25`, min subtotal = `500`,
   leave usage limits empty, dates empty. Click **Create**.
5. Toast "Promo code created". Row appears showing
   `SUMMER25 · 25% off · min ৳500`. Active toggle is on.

### Create — fixed amount with caps
6. Add another: code = `WELCOME100`, type = Fixed, value = `100`, total
   usage limit = `5`, per-customer limit = `1`. Create.
7. Row shows `WELCOME100 · ৳100 off · cap 5 · 1/customer`.

### Create — windowed
8. Add `FLASH10`, percent 10%, valid_from = today 00:00, valid_until =
   today 23:59. Create. Row shows `… · today → today`.

### Validation guards
9. Try creating `SUMMER25` again (duplicate). Toast: "A code with that name
   already exists."
10. Try percent value `150`. Toast: "Percent value cannot exceed 100."
11. Try valid_until earlier than valid_from. Toast: `"Valid until" must be
    after "Valid from".`

### Edit + active toggle
12. Click **Edit** on `WELCOME100`. Form expands inline under the row.
    Change the value to `150`, save. Row updates.
13. Flip the active toggle off → toggle persists on reload.

---

## Customer checkout flow

### Apply a valid code
14. As a guest (logged out), add products totaling ≥ ৳500 to cart. Open
    `#/checkout`.
15. Order summary aside has a **Promo code** input + **Apply** button.
16. Type `summer25` (lowercase) → Apply. Field disables, message
    "Applied — you save ৳…" in green, discount line appears in totals
    (`Discount (SUMMER25)  − ৳…`), Total recomputes.
17. Click **remove** next to the discount label. Field re-enables, value
    cleared, total restored.

### Validation messages
18. Apply a non-existent code `NOPE` → red "Invalid or expired promo code."
    No discount applied.
19. Reduce cart subtotal below ৳500 by removing items, reload checkout. Apply
    `SUMMER25` → red "Minimum order of 500.00 required for this code."
20. Apply `WELCOME100` (capped at 5 uses, deactivated above) → red
    "Invalid or expired promo code." (because we toggled it off in step 13).
    Re-enable the toggle in admin, then retry → applies.

### Place an order with code
21. Re-add items, apply `SUMMER25`, fill delivery details, **Place order**.
22. Redirected to `#/order/ORD-…?fresh=1`. Invoice shows the discount line
    (`Discount  − ৳…`) above the delivery row. Total matches what was
    quoted.
23. Open `#/admin/orders/<id>` → admin order detail shows the same totals
    AND the discount label includes the code in monospace:
    `Discount (SUMMER25)`.

### Per-customer limit (logged-in customer)
24. Register or log in as a customer. Place an order using `WELCOME100`
    (which has per-customer limit 1). Succeeds.
25. Place a second order using `WELCOME100` from the same logged-in customer.
    Submit fails with toast "You have already used this promo code." and
    the code state in the form resets so user can retry without it.

### Total usage limit (race-safe)
26. Set `WELCOME100` total usage limit to `2` and per-customer limit to
    `null` so different customers can use it. Place 2 orders consuming
    the cap (different phones / accounts).
27. A 3rd attempt → toast "This promo code has reached its usage limit."

---

## Admin order creation parity

### Create with code
28. Open `#/admin/orders/new`. Sidebar Totals card has a **Promo code**
    input + **Apply** button + override checkbox.
29. Add a customer + items totaling ≥ ৳500. Type `SUMMER25` → Apply →
    discount input auto-fills with computed amount; Total reflects it.
30. Click **Create order**. Detail page shows the same discount line +
    `(SUMMER25)` annotation as customer-placed orders.

### Edit preserves attached code
31. Open the order from step 30. Click **Edit**. Promo input is pre-filled
    with `SUMMER25`.
32. Change the customer note only (don't touch promo). Save → return to
    detail. Discount + code still attached.
33. Edit again. Clear the promo input (leave empty), Save. Discount drops
    to 0, code label gone.

### Admin override (inactive code)
34. In `#/admin/discounts`, deactivate `FLASH10`.
35. Open `#/admin/orders/new`, build an order, type `FLASH10` → Apply.
    Red "Invalid or expired promo code."
36. Tick **Allow inactive / expired (admin override)** → Apply again.
    Yellow-style success: "Code attached via admin override — set discount
    amount manually."
37. Manually set discount = 50 → Create. Order saves with `FLASH10` attached
    even though it's inactive.

### Update charges still works (clears any code)
38. Open an order that has a code attached. In the **Update charges** form
    on the detail page, change discount to `25` and save. Discount updates
    to `25`, the code annotation disappears (the per-order redemption was
    cleared so the displayed amount can't lie).

---

## Telegram notification

39. Ensure Telegram notifications are enabled in `#/admin/notifications`
    with at least one chat configured.
40. Place a customer order with a code applied. The Telegram message now
    includes a `Subtotal:` line, a `Discount: -৳… (CODE)` line, and the
    `Total:` line — confirming the template was upgraded.
41. Place an order without a code. The Discount line is omitted (clean
    formatting; no `Discount: -৳0`).

---

## RLS sanity checks

### As anon
42. Sign out. In the browser console:
    ```js
    const { error } = await window.supabase?.from('discount_codes')?.select('*');
    ```
    Result: empty rows / no permission.
43. `validate_discount_code` RPC is callable as anon (anon checkout needs it).

### As admin
44. Sign in. Direct table access to `discount_codes` and
    `discount_redemptions` works.

---

## Build check

```bash
npm run build
```

Should complete with no errors.

---

When all 44 checks pass, reply **"phase 4a done"**.
