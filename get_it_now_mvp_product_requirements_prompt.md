# Get It Now — Production Product Requirements Prompt (PRP)

**Document Status:** Approved Production Architecture Brief (v4.2)

**Product:** Get It Now — Decentralized Local Logistics & Multi-Vendor Service Marketplace

**Target Launch Node:** Jane Furse, Limpopo, South Africa (Scaling Nationwide across South Africa)

**Key Launch Milestones:**

* **Immediate – Nov 18, 2026:** Public Early Access Countdown Page + Interactive Vendor Demo Mode (for ground vendor onboarding).
* **November 19, 2026:** Website Soft Launch (Production web deployment with Master Switch readiness).
* **November 29, 2026:** Full Commercial Live Switch Activation & Android APK Launch.
**Currency:** ZAR (stored strictly as integer minor units / cents)
**Regulatory Classification:** Transportation and Storage / Software Technology Platform (FSCA Excluded)
**Implementation Order:** Core Schema, Demo/Live Flags & RLS $\rightarrow$ Early Access Countdown Gateway $\rightarrow$ Fulfillment Engine, Bicycle/Vehicle Matrix & PostGIS $\rightarrow$ Payment/Ledger & Service Rescheduling $\rightarrow$ Day/Night UI PWA & Ops Tooling

---

## 1. Purpose & System Boundaries

Build a highly resilient, mobile-first Progressive Web App (PWA) for **Get It Now** that connects customers with local retail vendors, service providers (salons, car washes, medical centers), and verified logistics drivers/riders.

The system operates in two controlled operational phases governed by a **Master Account Switch**:

1. **Production Launch:** The public storefront is live on production launch, with no public countdown or simulated payment flow.
2. **Production Live Phase (Website Live Nov 19; Full Launch Nov 29):** Toggling the Master Switch transitions the platform from Demo Mode to live escrow transactions, bypassing the countdown wall into the live marketplace.

The system supports two distinct fulfillment pipelines:

* **Physical Delivery:** Goods picked up by riders/drivers (Bicycles through Heavy Trucks) and delivered to customers.
* **In-Store Services:** Customers pre-pay for services/appointments (e.g., haircuts, car washes, doctor consultations) and physically visit the vendor.



### 1.1 Technical Stack & UI Theme Architecture

* **Frontend:** Next.js (App Router), React, Tailwind CSS, TypeScript (Strict Mode), Zustand (State).
* **UI Theme System:** **Day Mode (Light Theme) is strictly enforced as the default UI mode** across all customer, vendor, and driver views for outdoor sunlight legibility, paired with an accessible **Night Mode (Dark Theme) toggle** persisted in local state.
* **Backend Infrastructure:** Supabase (PostgreSQL 15+, PostGIS 3.x, Auth, RLS, Edge Functions, Storage).
* **Production Scaling:** PgBouncer (Connection Pooling), Datadog/Sentry (Observability).
* **Payment & Escrow:** Stitch (HMAC-SHA256 Webhooks), Ozow (SHA512 Checksums).
* **Routing & Geospatial:** Mapbox Directions API, PostGIS (Geography SRID 4326).

---

## 2. Pre-Launch Architecture: Countdown Gateway & Master Demo Switch

Before launch, production routing is controlled by `system_config.platform_mode` and must remain `PRODUCTION_LIVE` for public marketplace and transactional surfaces.

### 2.1 Public Early Access Countdown Gateway

* **Default Public Route (`/`):** Public and unauthenticated traffic lands directly in the production storefront.
* **Lead Capture & WhatsApp-First Onboarding:** Captures Full Name, Email, WhatsApp Phone Number, District/Province across South Africa, and Role classification (`Buyer (Customer)`, `Partner Store (Vendor)`, `Logistics Partner (Driver)`). All follow-ups and onboarding notices are strictly WhatsApp-first.

### 2.2 Interactive Vendor Acquisition Demo Mode

* **Purpose:** Field teams may demonstrate marketplace workflows using a clearly isolated, non-financial preview.
* **Access & Isolation:** Accessible via a dedicated demo route (`/demo`) or toggleable session flag (`is_demo_session = true`).
* **Data Segregation:** All demo stores, mock menus, simulated rider/driver pings, and test orders are tagged with `is_demo = true` in PostgreSQL. RLS policies prevent demo records from appearing in live production queries or contaminating the double-entry financial ledger.
* **Visual Watermark:** When running in Demo Mode, a subtle badge (`DEMO PREVIEW — SIMULATED ESCROW`) displays in the top navigation bar so prospective merchants clearly see how live orders, commission splits, and PIN unlocks behave.

### 2.3 Master Account Live Switch

* **Authorization:** Restricted strictly to authenticated master accounts via Supabase Auth custom claims (`role = 'master_admin'`) and MFA verification.
* **One-Click Go-Live Execution (Nov 19 / Nov 29):**
1. Master Admin logs into `/admin/control-center` and flips the global **Platform Live Switch** from `DEMO / COUNTDOWN` to `LIVE PRODUCTION`.
2. **Automated Pre-Flight Purge:** System archives/purges all `is_demo = true` orders, test ledger entries, and mock driver locations while preserving onboarded real vendor profiles and Early Access leads.
3. **Routing Flip:** Root route (`/`) immediately switches from the Countdown Page to the live **Get It Now** marketplace storefront, enabling Stitch/Ozow live webhook ingestion and real dispatch.



---

## 3. Regulatory & Compliance Framework

* **CIPC & Banking Registration:** Registered as "Transportation and storage" (or Information and communication). Do not select "Money Remittance" to avoid FSCA/AML freezes.
* **Escrow Custody:** Get It Now is not a Financial Services Provider (FSP). All fiat custody is handled by commercial payment providers (Stitch/Ozow).
* **Data Privacy (POPIA):** Due to the inclusion of medical centers, all patient/customer booking data must be strictly siloed via PostgreSQL Row Level Security (RLS). Medical vendors can only see appointment details; they cannot access a user's broader platform order history.

---

## 4. Users, Roles & Authorization

* **Master Admin (Master Accounts 1 & 2):** Full system authority. Controls the Demo-to-Live Master Switch, platform fee parameters, district feature unlocks, and receives automated high-priority system alerts.


* **Customer (Buyer):** Browse retail and service vendors. Manage mixed-mode carts. Pay via digital escrow. Provide 4-digit PINs to riders/drivers (for delivery) or directly to vendors (for in-store services). Manage appointment attendees and rescheduling.


* **Retail Vendor (Goods):** Manage inventory, volumetric specs, fulfillment readiness, and messaging toggle settings.


* **Service Vendor (Medical/Salon/Car Wash):** Manage service menus, operating hours, appointment attendee logs, messaging toggle settings, and accept direct customer PINs to complete service and unlock escrow funds.


* **Driver / Rider (Logistics Partner):** Evaluate 120-second dispatch offers (matched to vehicle/bicycle volumetric class), execute multi-stop pickups, and input customer PINs at drop-off.
* **Operations/Admin:** Monitor exception queues, resolve PIN-disputes, and verify vendor compliance.

---

## 5. Dual-Fulfillment Engine & Business Rules

The system must handle mixed-cart checkout by splitting the cart into Sub-Orders, categorized by `fulfillment_mode`.

### 5.1 Mode 1: In-Store Services (Medical, Salons, Car Wash)

* **Volume:** Service items carry exactly $0\text{ L}$ volumetric load.
* **Delivery Fee:** R0.00. No rider/driver is dispatched.
* **Workflow:** Customer pays $\rightarrow$ Escrow locked $\rightarrow$ Customer visits vendor $\rightarrow$ Vendor verifies attendees and inputs customer's PIN into Vendor PWA $\rightarrow$ Escrow unlocks.


* **Attendee Recording:** Service bookings (car washes, salons, etc.) capture and record all attendees attached to the appointment (`appointment_attendees` table) for attendance verification upon completion.


* **Rescheduling & Unpaid Bookings:**
* Appointments can be moved/rescheduled by the customer, incurring a mandatory **5% rescheduling fee** calculated on the booking subtotal.


* Unpaid bookings are held in `pending_payment` and routed through a dedicated payment system flow before confirmation locks.





### 5.2 Mode 2: Physical Delivery & Volumetric Pricing (Including Bicycles)

Order volumetric load ($V_{total}$) is derived entirely from the server snapshot of vendor item volumes:


$$V_{total} = \sum_{i=1}^{n} (\text{item\_volume}_i \times \text{quantity}_i)$$

| Required Class | Transport Category | Cart Volume Threshold | Base Fee ($B_c$) |
| --- | --- | --- | --- |
| **Class 0** | **Bicycle / E-Bike (Max-Fleet)** | $0 \le V_{total} \le 40\text{ L}$ (and $D_{road} \le 5\text{ km}$) | **R15.00 (1500c)** |
| **Class 1** | **Hatchback** | $41\text{ L} \le V_{total} \le 250\text{ L}$ (or $0\text{–}40\text{ L}$ over $5\text{ km}$) | **R15.00 (1500c)** |
| **Class 2** | **Sedan** | $251\text{ L} \le V_{total} \le 450\text{ L}$ | **R18.00 (1800c)** |
| **Class 3** | **MPV** | $451\text{ L} \le V_{total} \le 900\text{ L}$ | **R20.00 (2000c)** |
| **Class 4** | **Bakkie / Van** | $901\text{ L} \le V_{total} \le 2500\text{ L}$ | **R120.00 (12000c)** |
| **Class 5** | **Heavy Truck** | $V_{total} \ge 2501\text{ L}$ | **R250.00 (25000c)** |

*Bicycle Dispatch Rules:* Class 0 bicycles are restricted to lightweight parcels ($\le 40\text{ L}$ total volume, max $12\text{ kg}$ weight) within a $5.0\text{ km}$ road radius. If no bicycle rider accepts within 120 seconds, the order automatically upgrades to Class 1 (Hatchback) at no extra surcharge to the customer.

### 5.3 Progressive Distance Calculation (Delivery Only)

Based on Mapbox road distance ($D_{road}$). Geodesic fallback is prohibited for pricing.


$$\text{Delivery Fee} = \max\left(2500\text{c},\; B_c + (N_{pickups} - 1) \times 500\text{c} + F_{distance}(D_{road})\right)$$

Where $F_{distance}(D_{road})$ applies progressive distance bands:

* **Band 1** ($0 \le d \le 3\text{ km}$): 200c / km
* **Band 2** ($3 < d \le 10\text{ km}$): 400c / km
* **Band 3** ($d > 10\text{ km}$): 550c / km

*Rounding Rule:* Use standard half-up rounding to integer cents (`ROUND(val, 0)`). Minimum total delivery fee floor is **R25.00 (2500c)**.

### 5.4 Vendor Commission Split & Settings

* **DAILY_10 Tier:** 10% platform commission on item/service subtotal. Scheduled payout daily at 23:59 SAST.
* **BIWEEKLY_5 Tier:** 5% platform commission on item/service subtotal. Scheduled payout every second Friday at 13:00 SAST.
* **Delivery Fees & Tips:** Bypass vendor ledgers entirely.
* **Vendor Messaging Toggle:** Vendors must have a dashboard setting (`allow_customer_messaging: boolean`) controlling whether customers can message them directly through the platform.



---

## 6. District-Locked Emergency Fuel Trigger

* **Threshold Condition:** As soon as a specific district reaches **100,000 Monthly Active Users (MAU)**, the **"Request Emergency Fuel"** button unlocks in that district's interface.


* **Pre-Threshold UI State:** In any district below 100,000 MAU, the button renders visibly with a **"Soon"** banner.


* **Automated Master Alerting:** The moment any district crosses 100,000 MAU, the system automatically triggers an in-app messaging alert to the master administrators.



---

## 7. Double-Entry Ledger & Financial Engine

Supabase hosts the authoritative shadow ledger. All financial state is derived from immutable, balanced transaction postings ($\sum \text{Debits} = \sum \text{Credits}$).

### Chart of Accounts

* **1000 Assets:Escrow:Ozow** / **1010 Assets:Escrow:Stitch**
* **2000 Liabilities:VendorPayable** / **2010 Liabilities:DriverPayable**
* **4000 Revenue:PlatformCommission** / **4010 Revenue:PlatformDeliveryShare** / **4020 Revenue:ReschedulingFees**

### 7.1 Ledger Posting: Service Vendor (e.g., Salon Haircut with 5% Rescheduling Fee)

```text
Debit   1010 Assets:Escrow:Stitch          R105.00 (R100 Service + 5% Reschedule Fee)
Credit 2000 Liabilities:VendorPayable     R 90.00 (90% Service)
Credit 4000 Revenue:PlatformCommission    R 10.00 (10% Service Comm)
Credit 4020 Revenue:ReschedulingFees    R  5.00 (5% Reschedule Fee)
[BALANCED: R105.00 | Driver Payable = R0.00]

```

### 7.2 Ledger Posting: Retail Delivery (e.g., Kota + R25 Minimum Delivery)

```text
Debit   1010 Assets:Escrow:Stitch          R125.00
Credit 2000 Liabilities:VendorPayable     R 90.00 (Item - 10% Comm)
Credit 4000 Revenue:PlatformCommission    R 10.00 (10% Comm)
Credit 2010 Liabilities:DriverPayable     R 20.00 (80% Delivery Fee)
Credit 4010 Revenue:PlatformDeliveryShare R  5.00 (20% Delivery Fee)
[BALANCED: R125.00]

```

---

## 8. Zero-Surge Dispatch Automation (Delivery Mode Only)

* **Radius Fallback Expansion:** Primary Ring (0.0 to 5.0 km — includes Class 0 Bicycles for $\le 40\text{ L}$ orders) $\rightarrow$ Secondary Ring (5.01 to 10.0 km — motorized vehicles only).
* **Driver Freshness TTL:** Driver/rider location must be updated within $\le 180$ seconds.
* **Fairness Sorting Matrix:** Ordered by `daily_deliveries_assigned ASC`, then `last_offer_timestamp ASC`, then `driver_id ASC`.
* **Concurrency Lock:** Row-level locking (`SELECT FOR UPDATE SKIP LOCKED`) ensures an order is offered to exactly 1 driver/rider at a time for 120 seconds.

---

## 9. Organizational Scaling & Hiring Roadmap

### Milestone A: 100,000 Users Threshold

As soon as the platform hits 100,000 total active users, initiate recruitment across departments:

* **HR Department:** 1 Customer Support specialist (handling calls, emails, and texts).


* **Fleet Management:** 1 National Fleet Manager.


* **Marketing Department:** Senior Marketing Director.


* **Accounting Department:** Senior Clerk, Junior Clerk 1.


* **Software Engineering:** Senior Full-Stack Developer, Junior Full-Stack Developer.



### Milestone B: 200,000 Users Threshold

Upon reaching 200,000 total active users, scale operational headcount:

* **HR Department:** 3 Customer Support specialists (calls, emails, texts), Senior National Fleet Manager, Junior National Fleet Manager.


* **Marketing Department:** Senior Marketing Director, Junior Marketing Director.


* **Accounting Department:** Senior Clerk, Junior Clerk, Payroll Manager.


* **Software Engineering:** Senior Developer, Junior Developer, Front-end Developer, Back-end Developer, iOS Developer, Android Developer.



---

## 10. State Machines & Order Lifecycle

Mixed carts are split into independent Sub-Orders at checkout.

### 10.1 Delivery State Machine

`pending_payment` $\rightarrow$ `ready_for_dispatch` $\rightarrow$ `dispatch_rotation` $\rightarrow$ `assigned_to_driver` $\rightarrow$ `in_transit` $\rightarrow$ `completed` (via Driver/Rider PIN entry)

### 10.2 In-Store Service State Machine

`pending_payment` $\rightarrow$ `ready_for_service` $\rightarrow$ `completed` (via Vendor PIN entry & attendee verification)

### 10.3 Handoff PIN Protocol (Escrow Release)

* **Generation:** A distinct 4-digit PIN is generated per Sub-Order and hashed via bcrypt.
* **Delivery Hand-off:** Customer provides PIN to Driver/Rider. Driver/Rider submits via Driver PWA. Server verifies geolocation proximity ($\le 150m$ of drop-off) before unlocking funds.
* **Service Hand-off:** Customer provides PIN to Vendor at the salon/clinic/car wash. Vendor submits via Vendor PWA alongside attendee verification. Geolocation not required.


* **Security Limit:** 3 failed attempts lock the order into `requires_op_review`.

---

## 11. PWA Architecture & Offline Resilience

* **Theme Default:** Boots in **Day Mode (Light Theme)** by default with an instant header toggle to **Night Mode (Dark Theme)** saved to `localStorage`.
* **Network Boundaries:** Browsing and cart management utilize Service Workers and `localStorage` for offline resilience.
* **Strict Online Actions:** Quote generation, checkout, PIN validation, appointment rescheduling, and dispatch acceptance strictly require an active connection.
* **UI/UX Degradation:** If `navigator.onLine === false`, financial action buttons disable immediately with an explicit alert: *"Offline Mode: Network required for secure checkout."*

---

## 12. Security, Privacy & Production Polish

* **POPIA / Health Data Compliance:** Medical Center bookings often imply health status. RLS policies must strictly isolate `customer_id` from all vendors except the specific clinic they booked with. Metadata fields on medical orders must be encrypted at rest using `pgcrypto`.
* **Idempotency:** All payment webhooks and Edge Functions must use idempotency keys (`Stitch-Event-ID`) to prevent double-crediting the ledger on network retries.
* **Connection Pooling:** Production must route database connections through PgBouncer (Transaction Mode) to handle high-concurrency dispatch loops without exhausting Postgres connections.
* **Observability:** Edge functions must wrap execution in try-catch blocks and stream JSON error logs with `order_id` and `request_id` to Datadog/Sentry for instant operational visibility.

---

## 13. Acceptance Criteria

* **Demo & Master Switch:** Public visitors see the Countdown Page prior to November 19; logged-in Master Accounts (1 & 2) can toggle Demo Mode for vendor pitches and flip the global Live Switch to go live on November 19 without demo data leaking into production ledgers.
* **UI Theme Default:** App loads in Day Mode by default for every new session and switches cleanly to Night Mode via the user toggle.
* **Bicycle Dispatch:** Orders $\le 40\text{ L}$ within $5\text{ km}$ offer first to Class 0 Bicycles and seamlessly fall back to Class 1 Hatchbacks if unaccepted after 120s.
* **Mode Segregation:** An order containing a Haircut (Service) and a Burger (Delivery) splits into two Sub-Orders. The Delivery Fee calculates ONLY on the Burger.
* **Service Attendees & Rescheduling:** Service bookings record attendee lists, enforce a 5% fee when rescheduled, and support payment collection for unpaid bookings.


* **Vendor Messaging & Emergency Fuel:** Vendors with messaging toggled off block incoming customer chats; districts hitting 100,000 MAU unlock the Emergency Fuel button (removing the "Soon" banner) and alert Master Accounts 1 and 2 via messaging.


* **Webhook Authentication & Ledger Immutability:** Webhooks failing HMAC-SHA256 (Stitch) or SHA512 (Ozow) return HTTP 403 instantly, and any SQL `UPDATE` attempting to alter a settled ledger balance throws a fatal Postgres trigger exception.