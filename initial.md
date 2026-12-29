# Get IT Node 0: MVP Implementation Plan & Business Logic

## Core Architecture
- Next.js frontend deployed as a PWA.
- Supabase backend handling Auth, PostgreSQL database, and Edge Functions.
- PostGIS extension enabled for all geospatial routing and distance calculations.

## 1. Volumetric Cart & Vehicle Classification
Items are tagged by volume (Liters). Total cart volume ($V_{total}$) dictates the minimum vehicle class ($C_{req}$). Bicycles and pedestrian runners are strictly prohibited.
- **Hatchback (Class 1):** 0-250L. Base Fee: R15
- **Sedan (Class 2):** 251-450L. Base Fee: R18
- **Avanza/MPV (Class 3):** 451-900L. Base Fee: R20
- **Bakkie/Van (Class 4):** 901-2500L. Base Fee: R120
- **Heavy Truck (Class 5):** 2500L+. Base Fee: R250

## 2. Dynamic Pricing Engine (Jane Furse Calibration)
Delivery fee payout ($F_d$) is calculated using: $F_d = Base_{C_{req}} + ((N - 1) \times 5) + C^D$
- $N$ = Number of distinct store pickups. (R5 cross-vendor batching fee).
- $C^D$ = Distance Cost based on PostGIS road distance tiers:
  - **Tier 1 (0-3km):** R2.00/km
  - **Tier 2 (3-10km):** R4.00/km
  - **Tier 3 (10km+):** R5.50/km

## 3. Financial Escrow & Handoff Logic
- 100% of delivery fee is held in platform escrow upon Ozow/Stitch payment.
- Delivery completion requires a 4-digit PIN override entered by the driver at drop-off.
- PIN validation instantly triggers the 80/20 fee split (80% driver wallet, 20% platform revenue).
- Driver wallets auto-settle daily at 23:59 via Stitch EFT.

## 4. Dispatch Rotation Engine (Zero-Surge)
- PostGIS queries `ONLINE` drivers within a 5km radius matching $C_{req}$.
- Queue is strictly ordered by `daily_deliveries_assigned` ASC (to ensure fair earning distribution).
- Loop pings Driver 1 with a 120-second push notification window. On expiration, it moves to Driver 2. No dynamic surge pricing is ever applied.

## 5. Dispute & Warranty Failsafes
- **Consumables:** 60-minute dispute window post-delivery.
- **Physical Goods:** Vendor-defined warranty window (e.g., 7/14/30 days) triggers a "Return" state.
- **Services (Plumbers/etc):** 48-hour service guarantee holding final payout.

To integrate this multi-tiered billing, commission, and payment flow without causing operational or financial failure, we need to map out the entire lifecycle of a Transaction from the checkout to the escrow release.

I have created an exhaustive logic specification below. You can save this directly into your codebase workspace as `financial_logic.md` for Copilot to execute as database triggers and Edge Functions.

---

# Financial, Escrow & Settlement Architecture (Get IT)

## 1. The Payment Capture & Split Architecture

```
          [CUSTOMER PAYMENT (Ozow/Stitch)]
                         │
                         ▼
        [PLATFORM ESCROW POOL (Supabase)]
                         │
        ┌────────────────┴────────────────┐
        ▼                                 ▼
[TOTAL DELIVERY FEE]            [TOTAL BASKET VALUE]
        │                                 │
        ▼                                 ▼
   (80/20 Split)             (Dynamic Commission Split)
 ┌──────┴──────┐                  ┌───────┴───────┐
 ▼             ▼                  ▼               ▼
DRIVER      GET IT PLATFORM     VENDOR         GET IT PLATFORM
(80%)        (20% cut)         EARNINGS         (5% or 10%)

```

### Flow 1: Checkout & Immediate Split Calculation

The moment a buyer executes a transaction via Ozow or Stitch, 100% of the funds are held in a secure **Platform Escrow Account** (Supabase).
The backend immediately parses the cart, the calculated distance cost ($C^D$), and the vendor settings to compute exactly where every rand belongs.

**Calculations & Data Insertion:**

```typescript
interface SplitTransaction {
  order_id: string;
  total_customer_paid: number;   // Grand Total (Goods + Delivery)
  
  // 1. Delivery Side
  delivery_fee_total: number;    // F_d = Base + (N-1)*5 + C^D
  driver_share_80: number;       // delivery_fee_total * 0.80
  platform_delivery_cut_20: number; // delivery_fee_total * 0.20
  
  // 2. Retail Side
  items_total_value: number;     // Sum of retail price of goods
  vendor_commission_tier: "biweekly_5" | "daily_10";
  platform_retail_cut: number;   // items_total_value * (0.05 or 0.10)
  vendor_share: number;          // items_total_value - platform_retail_cut
}

```

* **Database Action:** insert a new record into `order_transactions` with status: `PENDING_DELIVERY`.

---

## 2. Dynamic Vendor Choice & Registration Logic

Every Vendor gets full autonomy over their cash flow. On their Vendor app setting dashboard, they must decide how they get paid. They can switch their tier at any time, but **changes will only apply to future orders** (to avoid recalculating historical transactions).

### Tier Options:

1. **Tier "DAILY_10"**
* **Fee:** Get IT takes a 10% commission on the basket total.
* **Payload:** Disbursed to their linked bank account daily.
* **Best For:** Small vendors needing immediate cash flow to buy inventory.


2. **Tier "BIWEEKLY_5"**
* **Fee:** Get IT takes a 5% commission on the basket total.
* **Payload:** Disbursed every second Friday (biweekly).
* **Best For:** Larger vendors with higher margins and cash reserve who can wait for their payout.



```sql
-- Vendor Preference Update Validation
ALTER TABLE vendors ADD COLUMN payout_preference VARCHAR(20) DEFAULT 'biweekly_5';

-- Check constraints to enforce valid commission tiers only
ALTER TABLE vendors ADD CONSTRAINT chk_payout_preference 
CHECK (payout_preference IN ('daily_10', 'biweekly_5'));

```

---

## 3. The 4-Tier Zero-Leak Handoff & Release Logic

To ensure no party gets paid for an unfulfilled transaction (or loses money to fraud), funds only progress to "Earnt" when cryptographic and physical validation is met.

### Phase 1: Verification (Order Complete)

* The Driver enters the customer's **4-digit PIN** on-site.
* The system verifies the PIN, checks the driver’s PostGIS location (is_within_dropoff_radius), and triggers the Order completion.
* **Database Update:**
```sql
UPDATE orders SET status = 'COMPLETED', completed_at = NOW() WHERE id = :order_id;
UPDATE order_transactions SET status = 'ESCROW_RELEASED' WHERE order_id = :order_id;

```



### Phase 2: Credit to Virtual Balances

Upon Escrow Release, the system updates the virtual account balances on Supabase:

* **Driver Virtual Wallet:** Immediatley credited with `driver_share_80` + any tips.
* **Vendor Virtual Balance:** Immediately credited with the `vendor_share` (which is already `items_total_value` minus the 5% or 10% commission). This balance sits as *available for payout*.

---

## 4. Daily Settlement & Automated Biweekly Clearing Cron Jobs

Stitch or bank batch transfers will be automated using serverless crons (or database jobs) to ensure reliability and minimize payment fees.

### Logic A: The Daily Payout Pipleline (Drivers & Daily-Tier Vendors)

Executes every night at **23:59:00**.

* **Step 1:** Target all Drivers with an available balance > R0.
* **Step 2:** Target all Vendors where `payout_preference = 'daily_10'` AND virtual_balance > R0.
* **Step 3:** Bulk payout via Stitch API.
* **Step 4:** Upon successful response, deduct balances to R0 and mark records as `DISBURSED`.

```sql
-- PSQL pseudocode for Daily Sweep Identification
SELECT id, 'vendor' AS type, payout_preference, virtual_balance, bank_details 
FROM vendors 
WHERE payout_preference = 'daily_10' AND virtual_balance > 0
UNION ALL
SELECT id, 'driver' AS type, 'daily' AS payout_preference, virtual_balance, bank_details 
FROM drivers 
WHERE virtual_balance > 0;

```

### Logic B: The Biweekly Payout Pipeline (5%-Tier Vendors)

Runs every second Friday at **13:00:00** (giving bank transfers time to clear before the weekend).

* **Calculations Check:** Find all Vendors where `payout_preference = 'biweekly_5'`.
* **Audit Check:** Aggregate historical earnings since last Friday, ensuring no outstanding Disputes or Warranty freezes are active.
* **Batch Payout:** Disburse entire Biweekly Ledger balance. Reset Vendor virtual balance to R0. Update ledger to `DISBURSED`.

---

## 5. Dispute, Warranty & Anti-Loss Protection Matrix

If everything was disbursed immediately, refunds for faulty products or service disputes would have to come out of Get IT's pocket. To ensure "everyone is happy" and no fraud occurs:

### Dispute Deductions

If a customer submits a valid grievance (with photos/landmarks/order mismatch) within the 60-minute consumable or warranty period:

* **Vendor Freeze:** The specific order transactional value is temporarily locked from the Vendor's virtual balance. If the dispute is decided in the customer’s favor, that exact amount is refunded directly from that pending reserve back to the buyer via Stitch/Ozow.
* **Low Margin Check:** If a Vendor runs a debt on refunds, it is debited from their general available wallet, and their shop is suspended if the balance dips below -R100 until they resolve the customer queries.

This fully functional, end-to-end framework secures both vendor options and driver splits safely. Add this exact document to your AI Assistant space and prompt: `"Execute these transactional and payment processing workflows exactly"`.