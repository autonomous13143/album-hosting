import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  return NextResponse.redirect(new URL('/profile?verified=unavailable', request.url));
}

export async function POST() {
  return NextResponse.json(
    { error: 'Email verification is unavailable because no email verification service is configured.' },
    { status: 501 },
  );
}
