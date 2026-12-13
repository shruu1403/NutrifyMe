"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2Icon, SendIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "cn";

/**
 * /coach chat UI (PRD 5.8): history from GET /api/chat, streaming replies
 * from POST /api/chat, starter chips, clear button, disclaimer. Nutrition
 * guidance only — the persistent disclaimer keeps that visible.
 */

interface ChatBubble {
  role: "user" | "assistant";
  content: string;
}

const STARTERS = [
  "What should I eat tonight to hit my protein?",
  "Is rice at night bad?",
  "What did I get wrong today?",
];

const BUSY_MESSAGE = "The AI service is busy right now. Please try again in a moment.";

export function CoachChat() {
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [input, setInput] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/chat");
        const json = (await response.json().catch(() => null)) as {
          data?: { messages?: { role: string; content: string }[] };
          error?: string | null;
        } | null;
        if (cancelled) return;
        if (!response.ok || json?.error) {
          throw new Error(json?.error ?? "We couldn't load your chat. Please try again.");
        }
        setMessages(
          (json?.data?.messages ?? [])
            .filter((row) => row.role === "user" || row.role === "assistant")
            .map((row) => ({ role: row.role as "user" | "assistant", content: row.content }))
        );
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error && caught.message ? caught.message : BUSY_MESSAGE);
        }
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    setInput("");
    setMessages((current) => [...current, { role: "user", content: message }, { role: "assistant", content: "" }]);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
      if (!response.ok || !response.body) {
        const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
        throw new Error(json?.error ?? BUSY_MESSAGE);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        setMessages((current) => {
          const next = [...current];
          next[next.length - 1] = {
            role: "assistant",
            content: next[next.length - 1].content + chunk,
          };
          return next;
        });
      }
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : BUSY_MESSAGE);
      setMessages((current) => current.filter((bubble) => bubble.content !== ""));
    } finally {
      setSending(false);
    }
  }

  async function clearChat() {
    setError(null);
    try {
      const response = await fetch("/api/chat", { method: "DELETE" });
      const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
      if (!response.ok || json?.error) {
        throw new Error(json?.error ?? "We couldn't clear your chat. Please try again.");
      }
      setMessages([]);
      toast.success("Chat cleared.");
    } catch (caught) {
      const message =
        caught instanceof Error && caught.message ? caught.message : BUSY_MESSAGE;
      setError(message);
      toast.error(message);
    }
  }

  const empty = !loadingHistory && messages.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="rounded-full border-2 border-foreground/15 bg-card px-3 py-1 text-xs font-semibold text-muted-foreground">
          Food guidance only, not medical advice.
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loadingHistory || messages.length === 0}
          onClick={clearChat}
        >
          <Trash2Icon className="size-4" aria-hidden="true" />
          Clear chat
        </Button>
      </div>

      <Card>
        <CardContent
          ref={scrollRef}
          className="flex max-h-[60svh] min-h-40 flex-col gap-3 overflow-y-auto pt-6"
        >
          {loadingHistory ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading chat">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          ) : empty ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <span
                className="grid size-16 place-items-center rounded-full border-2 border-foreground/20 bg-secondary/30 text-3xl"
                aria-hidden="true"
              >
                🧑‍🍳
              </span>
              <div className="flex flex-col gap-1">
                <p className="font-heading text-lg font-extrabold">Ask me about your plate</p>
                <p className="text-sm text-muted-foreground">
                  Portions, swaps, or why today&apos;s score moved — I&apos;m all ears.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {STARTERS.map((starter) => (
                  <Button
                    key={starter}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={sending}
                    onClick={() => void send(starter)}
                    className="h-auto max-w-full whitespace-normal py-2 text-left"
                  >
                    <SparklesIcon data-icon="inline-start" aria-hidden="true" />
                    {starter}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((bubble, index) => {
              const isUser = bubble.role === "user";
              const isThinking = !bubble.content && sending && index === messages.length - 1;
              return (
                <div
                  key={index}
                  className={cn(
                    "flex max-w-[89%] items-end gap-1.5",
                    isUser ? "flex-row-reverse self-end" : "self-start"
                  )}
                >
                  {!isUser && (
                    <span
                      className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-foreground/15 bg-secondary/30 text-sm"
                      aria-hidden="true"
                    >
                      🍛
                    </span>
                  )}
                  <div
                    className={cn(
                      "rounded-2xl border-2 px-3.5 py-2 text-sm whitespace-pre-wrap",
                      isUser
                        ? "rounded-br-sm border-foreground/20 bg-primary text-primary-foreground"
                        : "rounded-bl-sm border-foreground/12 bg-card text-foreground shadow-[2px_2px_0_0_rgba(27,31,59,0.06)]"
                    )}
                  >
                    {bubble.content ||
                      (isThinking ? (
                        <span className="flex items-center gap-2" role="status">
                          <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
                          <span className="text-muted-foreground">
                            Coach is thinking — busy periods can take up to a minute...
                          </span>
                        </span>
                      ) : null)}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {error ? (
        <div className="flex flex-col items-start gap-2">
          <p
            role="alert"
            className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
          >
            {error}
          </p>
          <Button variant="outline" size="sm" onClick={() => void send(messages.filter((m) => m.role === "user").slice(-1)[0]?.content ?? "")} disabled={sending}>
            Try again
          </Button>
        </div>
      ) : null}

      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send(input);
        }}
      >
        <Input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask about food, nutrition or your plan..."
          aria-label="Message the coach"
          maxLength={1000}
          disabled={sending}
          className="flex-1"
        />
        <Button type="submit" size="icon" aria-label="Send message" disabled={sending || !input.trim()}>
          <SendIcon className="size-4" aria-hidden />
        </Button>
      </form>
    </div>
  );
}
