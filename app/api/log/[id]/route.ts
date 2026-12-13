import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MEAL_PHOTOS_BUCKET } from "@/lib/supabase/storage";

/**
 * DELETE /api/log/:id — delete a log and its photo from the private bucket
 * (PRD 8). If it was the only log for a planned meal's slot that day, that
 * meal's status goes back to "planned".
 */

interface LogRow {
  id: string;
  log_date: string;
  slot: string;
  photo_path: string | null;
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ data: null, error: "Please say which log to delete." }, { status: 400 });
  }

  const { data: log, error: fetchError } = await supabase
    .from("food_logs")
    .select("id, log_date, slot, photo_path")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (fetchError) {
    console.error("Failed to load the log to delete:", fetchError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't delete that log. Please try again." },
      { status: 500 }
    );
  }
  if (!log) {
    return NextResponse.json({ data: null, error: "That log doesn't exist." }, { status: 404 });
  }
  const logRow = log as unknown as LogRow;

  const { error: deleteError } = await supabase.from("food_logs").delete().eq("id", id).eq("user_id", user.id);
  if (deleteError) {
    console.error("Failed to delete food log:", deleteError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't delete that log. Please try again." },
      { status: 500 }
    );
  }

  // Best effort: remove the private photo too (a stale object is harmless).
  if (logRow.photo_path && logRow.photo_path.startsWith(`${user.id}/`)) {
    const { error: storageError } = await supabase.storage
      .from(MEAL_PHOTOS_BUCKET)
      .remove([logRow.photo_path]);
    if (storageError) {
      console.error("Failed to delete the meal photo:", storageError.message);
    }
  }

  // Was this the only log left for that planned meal's slot today?
  const { data: remaining, error: countError } = await supabase
    .from("food_logs")
    .select("id")
    .eq("user_id", user.id)
    .eq("log_date", logRow.log_date)
    .eq("slot", logRow.slot)
    .limit(1);
  if (!countError && (remaining ?? []).length === 0) {
    const { error: resetError } = await supabase
      .from("plan_meals")
      .update({ status: "planned" })
      .eq("user_id", user.id)
      .eq("plan_date", logRow.log_date)
      .eq("slot", logRow.slot)
      .eq("status", "eaten");
    if (resetError) {
      console.error("Failed to reset the planned meal:", resetError.message);
    }
  }

  return NextResponse.json({ data: { id }, error: null });
}
