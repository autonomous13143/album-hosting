import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json(
    { error: 'Google sign-in is unavailable because OAuth is not configured.' },
    { status: 501 },
  );
}
