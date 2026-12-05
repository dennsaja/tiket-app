import NextAuth from "next-auth";
import type { Session } from "next-auth";
import { authConfig } from "@/lib/auth/auth.config";
import { NextResponse } from "next/server";
import type { NextRequest, NextFetchEvent, NextMiddleware } from "next/server";
import { serviceBoundary } from "@/lib/network/boundary";

const { auth } = NextAuth(authConfig);

/**
 * Construct public redirect URLs respecting Cloudflare Tunnel / Reverse Proxy headers (x-forwarded-host, x-forwarded-proto)
 */
function getPublicUrl(targetPath: string, req: any): URL {
  const forwardedHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const forwardedProto = req.headers.get("x-forwarded-proto") || (req.url.startsWith("https") ? "https" : "http");

  if (forwardedHost) {
    return new URL(targetPath, `${forwardedProto}://${forwardedHost}`);
  }

  const url = req.nextUrl.clone();
  url.pathname = targetPath;
  url.search = "";
  return url;
}

const enforceAccess = (req: NextRequest & { auth: Session | null }) => {
  const { pathname } = req.nextUrl;
  const session = req.auth;

  // Allow mobile requests with Authorization Bearer header
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return NextResponse.next();
  }

  // Public routes that don't require session auth
  const publicRoutes = [
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/api/health",
    "/api/auth",
    "/api/mobile",
    "/api/technicians/location",
    "/mobile-auth",
    "/download",
    "/downloads",
    "/map/",
    "/sw.js",
  ];

  const isPublicRoute = publicRoutes.some((route) =>
    pathname.startsWith(route)
  );

  // Allow public routes
  if (isPublicRoute) {
    // Redirect logged-in users away from auth pages
    if (session?.user && (pathname === "/login" || pathname === "/register")) {
      return NextResponse.redirect(getPublicUrl("/dashboard", req));
    }
    return NextResponse.next();
  }

  // Require auth for protected routes
  if (!session?.user) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = getPublicUrl("/login", req);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Role-based route protection
  const userRole = (session.user as any).role;
  const isNoc = userRole === "noc";
  const isOwner = userRole === "owner";
  const isAdmin = userRole === "admin";
  const canAccessAdmin = isNoc || isOwner || isAdmin;

  // System updates route protection (NOC, Owner, Admin allowed)
  if (pathname.startsWith("/admin/updates") && !canAccessAdmin) {
    return NextResponse.redirect(getPublicUrl("/dashboard", req));
  }
  if (pathname.startsWith("/api/admin/system/update") && !canAccessAdmin) {
    return NextResponse.json({ error: "Forbidden: Hanya Administrator yang dapat melakukan pembaruan sistem" }, { status: 403 });
  }

  // Admin panel routes (NOC & Owner allowed on all /admin; /admin/map and /admin/updates allowed for Admin as well)
  if (pathname.startsWith("/admin/map") && !(isNoc || isOwner || isAdmin)) {
    return NextResponse.redirect(getPublicUrl("/dashboard", req));
  }
  if (pathname.startsWith("/admin") && !pathname.startsWith("/admin/map") && !pathname.startsWith("/admin/updates") && !(isNoc || isOwner)) {
    return NextResponse.redirect(getPublicUrl("/dashboard", req));
  }

  // CPE Diagnostics route protection (Staff only: NOC, Owner, Admin, Technician/Agent)
  if (pathname.startsWith("/diagnostics") && userRole === "user") {
    return NextResponse.redirect(getPublicUrl("/dashboard", req));
  }

  // Admin API routes (NOC, Owner, Admin allowed; individual routes enforce fine-grained checks)
  if (pathname.startsWith("/api/admin") && !canAccessAdmin) {
    return NextResponse.json({ error: "Forbidden: Akses ditolak" }, { status: 403 });
  }

  // Ticket creation route protection (Strictly restricted to NOC, Owner, Admin)
  const canCreateTicket = isNoc || isOwner || userRole === "admin";
  if (pathname === "/tickets/new" && !canCreateTicket) {
    return NextResponse.redirect(getPublicUrl("/tickets", req));
  }

  return NextResponse.next();
};
const authenticate = auth(enforceAccess);

export default async function middleware(req: NextRequest, event: NextFetchEvent) {
  const boundary = serviceBoundary(req);
  const response = boundary || await (authenticate as unknown as NextMiddleware)(req, event) || NextResponse.next();
  return response;
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.png|.*\\.jpg|.*\\.svg|.*\\.ico).*)",
  ],
};
