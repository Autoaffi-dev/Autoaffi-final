export async function GET() {
  return Response.json(
    { ok: false, error: "AWIN_PLACEHOLDER_CLOSED" },
    { status: 503 }
  );
}

export async function POST() {
  return Response.json(
    { ok: false, error: "AWIN_PLACEHOLDER_CLOSED" },
    { status: 503 }
  );
}
