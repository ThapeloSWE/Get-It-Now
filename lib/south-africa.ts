export type SouthAfricanProvince =
  | "Eastern Cape"
  | "Free State"
  | "Gauteng"
  | "KwaZulu-Natal"
  | "Limpopo"
  | "Mpumalanga"
  | "Northern Cape"
  | "North West"
  | "Western Cape";

export const SOUTH_AFRICAN_PROVINCES: readonly SouthAfricanProvince[] = [
  "Eastern Cape",
  "Free State",
  "Gauteng",
  "KwaZulu-Natal",
  "Limpopo",
  "Mpumalanga",
  "Northern Cape",
  "North West",
  "Western Cape",
] as const;

export const SOUTH_AFRICAN_DISTRICTS: Readonly<Record<SouthAfricanProvince, readonly string[]>> = {
  "Eastern Cape": [
    "Alfred Nzo District Municipality",
    "Amathole District Municipality",
    "Buffalo City Metropolitan Municipality",
    "Chris Hani District Municipality",
    "Joe Gqabi District Municipality",
    "Nelson Mandela Bay Metropolitan Municipality",
    "OR Tambo District Municipality",
    "Sarah Baartman District Municipality",
  ],
  "Free State": [
    "Fezile Dabi District Municipality",
    "Lejweleputswa District Municipality",
    "Mangaung Metropolitan Municipality",
    "Thabo Mofutsanyana District Municipality",
    "Xhariep District Municipality",
  ],
  Gauteng: [
    "City of Ekurhuleni Metropolitan Municipality",
    "City of Johannesburg Metropolitan Municipality",
    "City of Tshwane Metropolitan Municipality",
    "Sedibeng District Municipality",
    "West Rand District Municipality",
  ],
  "KwaZulu-Natal": [
    "Amajuba District Municipality",
    "eThekwini Metropolitan Municipality",
    "Harry Gwala District Municipality",
    "iLembe District Municipality",
    "King Cetshwayo District Municipality",
    "Ugu District Municipality",
    "uMgungundlovu District Municipality",
    "uMkhanyakude District Municipality",
    "uMzinyathi District Municipality",
    "uThukela District Municipality",
    "Zululand District Municipality",
  ],
  Limpopo: [
    "Capricorn District Municipality",
    "Mopani District Municipality",
    "Sekhukhune District Municipality",
    "Vhembe District Municipality",
    "Waterberg District Municipality",
  ],
  Mpumalanga: [
    "Ehlanzeni District Municipality",
    "Gert Sibande District Municipality",
    "Nkangala District Municipality",
  ],
  "Northern Cape": [
    "Frances Baard District Municipality",
    "John Taolo Gaetsewe District Municipality",
    "Namakwa District Municipality",
    "Pixley ka Seme District Municipality",
    "ZF Mgcawu District Municipality",
  ],
  "North West": [
    "Bojanala Platinum District Municipality",
    "Dr Kenneth Kaunda District Municipality",
    "Dr Ruth Segomotsi Mompati District Municipality",
    "Ngaka Modiri Molema District Municipality",
  ],
  "Western Cape": [
    "Cape Winelands District Municipality",
    "Central Karoo District Municipality",
    "City of Cape Town Metropolitan Municipality",
    "Garden Route District Municipality",
    "Overberg District Municipality",
    "West Coast District Municipality",
  ],
};

export function getProvinceDistricts(province: string): readonly string[] {
  if (SOUTH_AFRICAN_PROVINCES.includes(province as SouthAfricanProvince)) {
    return SOUTH_AFRICAN_DISTRICTS[province as SouthAfricanProvince];
  }
  return [];
}
