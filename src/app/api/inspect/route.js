import { NextResponse } from 'next/server';
// Retired diagnostic endpoint. No production data or stack traces are exposed.
export async function GET() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
