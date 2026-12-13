import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Next.js 16 route protection. The old `middleware.ts` convention is deprecated
 * and renamed to `proxy.ts` (export a function named `proxy`, or default export).
 * Runs on the Node.js runtime by default.
 */

const PUBLIC_PATHS = new Set(["/", "/login", "/signup"]);
const ONBOARDING_PATH = "/onboarding";

function isPublicPath(pathname: string) {
  return PUBLIC_PATHS.has(pathname) || pathname.startsWith("/auth/");
}

/** Copy any refreshed auth cookies onto a redirect response so the session is not lost. */
function redirect(request: NextRequest, pathname: string, cookiesFrom: NextResponse) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = "";
  const res = NextResponse.redirect(url);
  cookiesFrom.cookies
    .getAll()
    .forEach(({ name, value, ...options }) => res.cookies.set(name, value, options));
  return res;
}

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Do not run any code between createServerClient and auth.getUser() —
  // the setAll callback above must be free to refresh the session cookies.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;

  // 1. Not signed in: only public routes are reachable, everything else goes to /login.
  if (!user) {
    if (!isPublicPath(pathname)) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = "/login";
      loginUrl.search = "";
      loginUrl.searchParams.set("next", `${pathname}${search}`);
      return NextResponse.redirect(loginUrl);
    }
    return supabaseResponse;
  }

  // 2. Signed in: a missing or erroring profile counts as onboarding not done.
  let onboardingDone = false;
  try {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("onboarding_done")
      .eq("id", user.id)
      .maybeSingle();
    onboardingDone = !error && profile?.onboarding_done === true;
  } catch {
    onboardingDone = false;
  }

  // 3. Onboarding incomplete: keep the user on the wizard until it is finished.
  if (!onboardingDone && pathname !== ONBOARDING_PATH) {
    return redirect(request, ONBOARDING_PATH, supabaseResponse);
  }

  // 4. Fully onboarded users skip /login and /signup.
  if (onboardingDone && (pathname === "/login" || pathname === "/signup")) {
    return redirect(request, "/dashboard", supabaseResponse);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    // Run on all pages except API routes, Next.js internals, the app icon and
    // other static assets (icons must load before the user is signed in).
    "/((?!api|_next/static|_next/image|favicon.ico|icon.svg|sitemap.xml|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
