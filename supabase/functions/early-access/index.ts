import { handlePublicEarlyAccess } from "../../../lib/server/early-access-cors.ts";
import { createLogger } from "../../../lib/server/log.ts";
import { createAdminClient } from "../_shared/supabase.ts";

const log = createLogger("early-access-function");

Deno.serve((request) => handlePublicEarlyAccess(
  request,
  Deno.env.get("EARLY_ACCESS_ALLOWED_ORIGIN") ?? "",
  {
    log,
    save: async (signup) => {
      const { data, error } = await createAdminClient().rpc("save_early_access_signup", {
        p_request_id: signup.requestId,
        p_full_name: signup.fullName,
        p_email: signup.email,
        p_phone: signup.phone,
        p_role: signup.role,
        p_district: signup.district,
      });
      return { saved: data === true, error: error !== null };
    },
  },
));
