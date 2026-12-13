import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * DELETE /api/account — "Delete my data" (PRD 5.12 / 12).
 * Server-side only: uses the service role key (never exposed to the client)
 * to remove photos, logs, plans, reports, chats, the profile row and finally
 * the auth user. Cascades in the schema are a safety net; each table is
 * deleted explicitly so nothing is left behind even if a cascade is missing.
 */
export async function DELETE() {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    console.error("Account deletion: service role not configured.");
    return NextResponse.json(
      { data: null, error: "Data deletion isn't configured on the server. Please contact support." },
      { status: 500 }
    );
  }

  // 1. Collect photo paths BEFORE the logs go, then remove the stored files.
  //    The bucket may not exist yet (created on Day 3) — ignore storage errors.
  const { data: logs } = await admin
    .from("food_logs")
    .select("photo_path")
    .eq("user_id", user.id);
  const photoPaths = (logs ?? [])
    .map((row) => (row as { photo_path?: string | null }).photo_path)
    .filter((path): path is string => !!path);
  if (photoPaths.length > 0) {
    await admin.storage.from("meal-photos").remove(photoPaths);
  }

  // 2. User data, child tables first (FK order), profile last.
  const tables: [string, string][] = [
    ["food_logs", "user_id"],
    ["plan_meals", "user_id"],
    ["plans", "user_id"],
    ["daily_reports", "user_id"],
    ["chat_messages", "user_id"],
    ["profiles", "id"],
  ];
  for (const [table, column] of tables) {
    const { error } = await admin.from(table).delete().eq(column, user.id);
    if (error) {
      console.error(`Account deletion: failed on ${table}:`, error);
      return NextResponse.json(
        { data: null, error: "We couldn't delete all your data. Please try again." },
        { status: 500 }
      );
    }
  }

  // 3. Finally the auth user (profiles FK cascades from here as a safety net).
  const { error: userError } = await admin.auth.admin.deleteUser(user.id);
  if (userError) {
    console.error("Account deletion: failed to delete auth user:", userError);
    return NextResponse.json(
      { data: null, error: "We couldn't delete your account. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: { deleted: true }, error: null });
}
