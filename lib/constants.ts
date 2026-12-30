export const MINIMUM_BASKET_MINOR = 5000;
export const SMALL_BASKET_SERVICE_FEE_MINOR = 100;
export const STANDARD_SERVICE_FEE_MINOR = 0;
export const BNPL_MINIMUM_MINOR = 10000;
export const DISTANCE_FEE_MINOR_PER_KM = 200;
export const MAX_TIP_MINOR = 100000;

export const MARKETPLACE_CATEGORIES = [
  "kotas",
  "spaza",
  "hardware",
  "pharmacy",
  "services",
  "alcohol",
  "livestock",
  "braai_meat",
  "salons",
  "clothes",
  "catering",
  "carwash",
  "health",
  "tyre",
  "laundry",
] as const;

export const MARKETPLACE_CATEGORY_IMAGES = {
  alcohol: "/categories/alcohol.jpg",
  livestock: "/categories/livestock.jpg",
  braai_meat: "/categories/braai_meat.jpg",
  salons: "/services/barber.jpg",
  clothes: "/categories/clothes.jpg",
  catering: "/services/catering.jpg",
  carwash: "/services/car-wash.jpg",
  health: "/services/clinic.jpg",
  tyre: "/services/tyre-repair.jpg",
  laundry: "/services/laundry.jpg",
} as const;

export const MERCHANT_SUBSCRIPTION_MINOR = 0;
export const MERCHANT_COMMISSION_BPS = 0;
export const MERCHANT_PAYOUT_SHARE_BPS = 10000;

export const PAYOUT_PLANS = {
  weekly: {
    markupBps: 1200,
    label: "Weekly Friday 09:00 SAST",
  },
  "48h": {
    markupBps: 1500,
    label: "48-hour fast payout",
  },
} as const;

export const COURIER_SHARE_BPS = 10000;

export const LIVE_VEHICLE_BASE_FEES_MINOR = {
  walker: 1000,
  bicycle: 1200,
  e_bike: 1200,
  motorbike: 1500,
  car: 2200,
  bakkie: 10000,
  truck: 25000,
} as const;

export const EXTRA_STORE_FEES_MINOR = {
  walker: 500,
  bicycle: 500,
  e_bike: 500,
  motorbike: 600,
  car: 700,
  bakkie: 800,
  truck: 1000,
} as const;

export const COURIER_SURCHARGES_MINOR = {
  priority_express: 1000,
  heavy_bulk: 2500,
} as const;

export const OFFICIAL_SOCIAL_LINKS = {
  instagram: "https://www.instagram.com/getitnow.org.za",
  facebook: "https://www.facebook.com/share/1JWQJQSdv6/?mibextid=wwXIfr",
  tiktok: "https://www.tiktok.com/@get.it.now.org.za?is_from_webapp=1&sender_device=pc",
} as const;

export const OFFICIAL_WHATSAPP_NUMBER = "+2783758783";
export const OFFICIAL_WHATSAPP_LINK = `https://wa.me/${OFFICIAL_WHATSAPP_NUMBER.replace(/\D/g, "")}`;
