import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ISO_DATE_PATTERN, toISODate } from "@/lib/dates";

/**
 * GET /api/report?date=YYYY-MM-DD&scope=day|week — the cached report for a
 * date/scope, or { report: null } when none has been generated yet.
 */

const querySchema = z.object({
  date: z.string().regex(ISO_DATE_PATTERN).optional(),
  scope: z.enum(["day", "week"]).default("day"),
});

export async function GET(request: NextRequest) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  const parsed = querySchema.safeParse({
    date: request.nextUrl.searchParams.get("date") ?? undefined,
    scope: request.nextUrl.searchParams.get("scope") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: 'Scope must be "day" or "week", and date must be YYYY-MM-DD.' },
      { status: 400 }
    );
  }

  const date = parsed.data.date ?? toISODate(new Date());
  const { data: cached } = await supabase
    .from("daily_reports")
    .select("score, facts, content, report_date, scope")
    .eq("user_id", user.id)
    .eq("report_date", date)
    .eq("scope", parsed.data.scope)
    .maybeSingle();

  return NextResponse.json({ data: { report: cached ?? null }, error: null });
}
