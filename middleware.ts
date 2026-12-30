import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "./lib/supabase/config";
import { createSupabaseFetch } from "./lib/supabase/fetch";

export async function middleware(request: NextRequest) {
  const hostname = request.nextUrl.hostname.toLowerCase().replace(/^www\./, "");
  if (request.nextUrl.hostname.toLowerCase() === "www.getitnow.org.za") {
    const url = request.nextUrl.clone();
    url.hostname = "getitnow.org.za";
    url.port = "";
    url.protocol = "https:";
    return NextResponse.redirect(url, 308);
  }
  const response = NextResponse.next({ request });
  const config = getSupabaseConfig();
  if (!config) return response;

  try {
    const supabase = createServerClient(config.url, config.key, {
      global: { fetch: createSupabaseFetch() },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          });
        },
      },
    });
    await supabase.auth.getUser();
  } catch {
    return response;
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
