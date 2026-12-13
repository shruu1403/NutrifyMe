"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * "Delete my data" (PRD 5.12 / 12). Requires typing DELETE, then calls
 * DELETE /api/account which removes everything server-side (service role)
 * and finally the auth user. The client then signs out and goes home.
 */
export function DangerZone() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [status, setStatus] = useState<"idle" | "deleting" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const armed = confirmation === "DELETE";

  async function handleDelete() {
    setStatus("deleting");
    setError(null);
    try {
      const response = await fetch("/api/account", { method: "DELETE" });
      const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "Deletion failed");
      }
      // The auth user no longer exists — clear the stale local session.
      const supabase = createClient();
      await supabase.auth.signOut();
      router.push("/");
      router.refresh();
    } catch (caught) {
      setStatus("error");
      const message =
        caught instanceof Error && caught.message !== "Deletion failed"
          ? caught.message
          : "We couldn't delete your data. Please try again.";
      setError(message);
      toast.error(message);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setConfirmation("");
          setStatus("idle");
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="destructive" size="sm">
          Delete my data
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete everything?</DialogTitle>
          <DialogDescription>
            This permanently removes your profile, plans, food logs, photos and chat
            history, then deletes your account. It cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="delete-confirmation">
            Type <strong>DELETE</strong> to confirm
          </Label>
          <Input
            id="delete-confirmation"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            placeholder="DELETE"
            autoComplete="off"
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={status === "deleting"}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={handleDelete}
            disabled={!armed || status === "deleting"}
          >
            {status === "deleting" ? "Deleting…" : "Delete my data"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
