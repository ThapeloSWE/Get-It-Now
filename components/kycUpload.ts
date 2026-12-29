import type { SupabaseClient } from "@supabase/supabase-js";

export type KycFiles = {
  identityDocumentType: "smart_id" | "drivers_licence";
  identityFront: File;
  identityBack?: File;
  bankProof: File;
};

const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const maxBytes = 10 * 1024 * 1024;

export async function uploadKycFiles(
  supabase: SupabaseClient,
  userId: string,
  role: "vendor" | "driver",
  files: KycFiles,
): Promise<{ identityFrontPath: string; identityBackPath: string | null; bankProofPath: string }> {
  const uploaded: string[] = [];
  const upload = async (file: File, kind: string): Promise<string> => {
    if (!allowedTypes.has(file.type) || file.size > maxBytes) {
      throw new Error("Choose a PDF, JPEG, PNG, or WebP file no larger than 10 MB.");
    }
    const extension = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1];
    const path = `${userId}/${role}/${kind}-${crypto.randomUUID()}.${extension}`;
    const { error } = await supabase.storage.from("private-kyc").upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (error) throw new Error(`Could not upload ${kind.replace(/-/g, " ")}: ${error.message}`);
    uploaded.push(path);
    return path;
  };

  try {
    const identityFrontPath = await upload(files.identityFront, files.identityDocumentType === "smart_id" ? "identity-front" : "drivers-licence");
    const identityBackPath = files.identityDocumentType === "smart_id" && files.identityBack
      ? await upload(files.identityBack, "identity-back")
      : null;
    const bankProofPath = await upload(files.bankProof, "bank-proof");
    return { identityFrontPath, identityBackPath, bankProofPath };
  } catch (error) {
    if (uploaded.length) {
      const { error: cleanupError } = await supabase.storage.from("private-kyc").remove(uploaded);
      if (cleanupError) console.error("Could not clean up incomplete KYC upload", cleanupError.message);
    }
    throw error;
  }
}
