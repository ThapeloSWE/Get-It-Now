import type { TranslationKey } from "../i18n";

export interface ServiceDescriptor {
  category: string;
  name: string;
}

export const serviceCategories = [
  { id: "carwash", labelKey: "services.categoryCarwash", image: "/services/car-wash.jpg", symbol: "CW", match: /car ?wash|vehicle.*clean|valet|automotive/ },
  { id: "health", labelKey: "services.categoryHealth", image: "/services/clinic.jpg", symbol: "HC", match: /clinic|health|medical|doctor|nurse/ },
  { id: "tyre", labelKey: "services.categoryTyre", image: "/services/tyre-repair.jpg", symbol: "TR", match: /tyre|tire|puncture|wheel/ },
  { id: "salon", labelKey: "services.categorySalon", image: "/services/barber.jpg", symbol: "HB", match: /salon|hair|barber|braid|beauty|grooming/ },
  { id: "laundry", labelKey: "services.categoryLaundry", image: "/services/laundry.jpg", symbol: "LI", match: /laundry|laundromat|wash.*fold|iron/ },
  { id: "catering", labelKey: "services.categoryCatering", image: "/services/catering.jpg", symbol: "CA", match: /cater|event.*food|wedding.*food|function.*food|buffet/ },
  { id: "graphic", labelKey: "services.categoryGraphic", image: "/services/graphic-design.jpg", symbol: "GD", match: /graphic|logo|poster|flyer|branding|invitation|printing.*design/ },
  { id: "lawyer", labelKey: "services.categoryLawyer", image: "/services/legal-services.jpg", symbol: "LW", match: /lawyer|attorney|legal|contract|property.*law|family.*law/ },
  { id: "electrical", labelKey: "services.categoryElectrical", image: null, symbol: "EL", match: /electric|wiring|power/ },
  { id: "plumbing", labelKey: "services.categoryPlumbing", image: null, symbol: "PL", match: /plumb|pipe|geyser|drain|leak/ },
  { id: "appliance", labelKey: "services.categoryAppliance", image: null, symbol: "AR", match: /appliance|fridge|stove|microwave|washer/ },
  { id: "handyman", labelKey: "services.categoryHandyman", image: null, symbol: "HM", match: /handyman|home repair|maintenance|carpenter|painting/ },
  { id: "other", labelKey: "services.categoryOther", image: null, symbol: "+", match: null },
] as const satisfies readonly {
  id: string;
  labelKey: TranslationKey;
  image: string | null;
  symbol: string;
  match: RegExp | null;
}[];

export type ServiceCategoryId = typeof serviceCategories[number]["id"];

export function getServiceCategoryId(item: ServiceDescriptor): ServiceCategoryId {
  const text = `${item.category} ${item.name}`.toLocaleLowerCase().replace(/[_-]+/g, " ");
  return serviceCategories.find((category) => category.match?.test(text))?.id ?? "other";
}

export function getServiceImageFallback(item: ServiceDescriptor): string | null {
  return serviceCategories.find((category) => category.id === getServiceCategoryId(item))?.image ?? null;
}
