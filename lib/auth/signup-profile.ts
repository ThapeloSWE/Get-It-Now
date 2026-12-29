export interface SignupProfileDefaults {
  firstName: string;
  lastName: string;
  phone: string;
}

export function getSignupProfileDefaults(metadata: Readonly<Record<string, unknown>>): SignupProfileDefaults {
  const fullName = typeof metadata.full_name === "string" ? metadata.full_name.trim() : "";
  const metadataFirstName = typeof metadata.first_name === "string" ? metadata.first_name.trim() : "";
  const metadataLastName = typeof metadata.last_name === "string" ? metadata.last_name.trim() : "";
  const [nameFirst = "", ...nameRest] = fullName.split(/\s+/);
  return {
    firstName: metadataFirstName || nameFirst,
    lastName: metadataLastName || nameRest.join(" "),
    phone: typeof metadata.phone === "string" ? metadata.phone.trim() : "",
  };
}
