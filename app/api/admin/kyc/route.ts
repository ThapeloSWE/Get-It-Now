import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const reviewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["approved", "rejected"]),
}).strict();

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.from("kyc_applications")
    .select("id,profile_id,application_role,phone,national_id,district,business_name,category,vehicle_class,identity_document_type,identity_front_path,identity_back_path,bank_proof_path,status,created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !data) return Response.json({ error: "kyc_applications_unavailable" }, { status: 503, headers: noStore });

  const applications = await Promise.all(data.map(async (application) => {
    const paths = [application.identity_front_path, application.identity_back_path, application.bank_proof_path].filter(
      (path): path is string => Boolean(path),
    );
    const signed = await Promise.all(paths.map((path) => context.supabase.storage.from("private-kyc").createSignedUrl(path, 300)));
    const urls: string[] = [];
    for (const entry of signed) {
      if (entry.error || !entry.data?.signedUrl) return null;
      urls.push(entry.data.signedUrl);
    }
    return {
      ...application,
      documents: {
        identityFront: urls[0],
        identityBack: application.identity_back_path ? urls[1] : null,
        bankProof: urls[application.identity_back_path ? 2 : 1],
      },
    };
  }));
  if (applications.some((application) => application === null)) {
    return Response.json({ error: "kyc_documents_unavailable" }, { status: 503, headers: noStore });
  }
  return Response.json({ applications }, { headers: noStore });
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_kyc_review" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.from("kyc_applications")
    .update({
      status: parsed.data.status,
      reviewed_by: context.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.id)
    .select("id,status")
    .maybeSingle();
  if (error || !data) return Response.json({ error: "kyc_review_failed" }, { status: 503, headers: noStore });
  return Response.json({ application: data }, { headers: noStore });
}
