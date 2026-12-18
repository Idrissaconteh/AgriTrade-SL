import { NextRequest, NextResponse } from "next/server";

function isAllowedApiOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  if (
    process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    return true;
  }

  const appUrl = process.env.APP_URL;
  if (!appUrl) return false;

  try {
    return origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

function corsHeaders(origin: string): Headers {
  return new Headers({
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key, X-CSRF-Token",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  });
}

export function proxy(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || !isAllowedApiOrigin(origin)) return NextResponse.next();

  const headers = corsHeaders(origin);
  if (request.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });

  const response = NextResponse.next();
  headers.forEach((value, key) => response.headers.set(key, value));
  return response;
}

export const config = {
  matcher: ["/api/v1/:path*"],
};
