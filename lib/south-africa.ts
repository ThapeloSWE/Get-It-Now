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

export const SOUTH_AFRICAN_LOCAL_MUNICIPALITIES: Readonly<Record<SouthAfricanProvince, readonly string[]>> = {
  "Eastern Cape": [
    "Buffalo City Metropolitan Municipality","Nelson Mandela Bay Metropolitan Municipality",
    "Amahlathi","Blue Crane Route","Dr AB Xuma","Dr Beyers Naude","Elundini","Emalahleni",
    "Engcobo","Enoch Mgijima","Great Kei","Inxuba Yethemba","Ingquza Hill","Intsika Yethu",
    "Kouga","Koukamma","King Sabata Dalindyebo","Makana","Matatiele","Mhlontlo","Mnquma",
    "Ndlambe","Ngqushwa","Ntabankulu","Nyandeni","Port St Johns","Raymond Mhlaba",
    "Sakhisizwe","Senqu","Sundays River Valley","Umzimvubu","Walter Sisulu","Winnie Madikizela-Mandela",
  ],
  "Free State": [
    "Mangaung Metropolitan Municipality","Dihlabeng","Letsemeng","Kopanong","Mohokare",
    "Masilonyana","Matjhabeng","Metsimaholo","Mafube","Naledi","Ngwathe",
    "Nala","Nketoana","Phumelela","Setsoto","Tokologo","Tswelopele","Moqhaka","Mantsopa",
    "Maluti-a-Phofung",
  ],
  Gauteng: [
    "City of Johannesburg Metropolitan Municipality","City of Tshwane Metropolitan Municipality",
    "City of Ekurhuleni Metropolitan Municipality","Emfuleni","Lesedi","Midvaal","Merafong City",
    "Mogale City","Rand West City",
  ],
  "KwaZulu-Natal": [
    "eThekwini Metropolitan Municipality","Alfred Duma","Big Five Hlabisa","Dannhauser","Dr Nkosazana Dlamini Zuma",
    "Emadlangeni","eNdumeni","Inkosi Langalibalele","KwaDukuza","Mandeni","Maphumulo","Msinga",
    "Mthonjaneni","Mtubatuba","Nkandla","Nongoma","Ray Nkonyeni","Richmond","The Msunduzi",
    "Umhlabuyalingana","uMlalazi","uMngeni","uMshwathi","uMsinga","uMvoti","uPhongolo","Umzumbe",
    "uMfolozi","uMhlabuyalingana","uMdoni","Endumeni","AbaQulusi","Amajuba",
  ],
  Limpopo: [
    "Makhuduthamaga","Fetakgomo Tubatse","Elias Motsoaledi","Ephraim Mogale",
    "Polokwane","Lepelle-Nkumpi","Molemole","Blouberg","Ba-Phalaborwa","Greater Giyani",
    "Greater Letaba","Greater Tzaneen","Maruleng","Thulamela","Makhado","Musina",
    "Collins Chabane","Mogalakwena","Lephalale","Modimolle-Mookgophong","Bela-Bela","Thabazimbi",
  ],
  Mpumalanga: [
    "Bushbuckridge","Chief Albert Luthuli","Dipaleseng","Dr JS Moroka","Emakhazeni","Emalahleni",
    "Govan Mbeki","Lekwa","Mbombela","Mkhondo","Msukaligwa","Nkomazi","Steve Tshwete",
    "Thaba Chweu","Thembisile Hani","Victor Khanye",
  ],
  "Northern Cape": [
    "Sol Plaatje","Thembelihle","Siyathemba","Renosterberg","Ubuntu","Emthanjeni","Karoo Hoogland",
    "Kareeberg","Hantam","Kamiesberg","Khai-Ma","Nama Khoi","Richtersveld","Tsantsabane",
    "Dawid Kruiper","Kai! Garib","Kgatelopele","Magareng","Phokwane","Ga-Segonyana",
    "Gamagara","Joe Morolong",
  ],
  "North West": [
    "Mahikeng","Moses Kotane","Rustenburg","Moretele","Madibeng","Kgetlengrivier",
    "Ratlou","Tswaing","Ditsobotla","Ramotshere Moiloa","Greater Taung","Kagisano-Molopo",
    "Mamusa","Lekwa-Teemane","JB Marks","Maquassi Hills",
  ],
  "Western Cape": [
    "City of Cape Town Metropolitan Municipality","Beaufort West","Laingsburg","Prince Albert",
    "Bitou","George","Hessequa","Kannaland","Knysna","Mossel Bay","Oudtshoorn",
    "Theewaterskloof","Cape Agulhas","Overstrand","Swellendam","Bergrivier","Cederberg",
    "Drakenstein","Langeberg","Matzikama","Saldanha Bay","Stellenbosch","Swartland","Witzenberg",
  ],
};

export function getProvinceDistricts(province: string): readonly string[] {
  if (SOUTH_AFRICAN_PROVINCES.includes(province as SouthAfricanProvince)) {
    return SOUTH_AFRICAN_DISTRICTS[province as SouthAfricanProvince];
  }
  return [];
}
