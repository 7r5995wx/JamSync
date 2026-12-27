"use client";

import { useEffect, useRef, useState } from "react";
import { Disc3, Flame, Headphones, MessageSquare, Radio, Send, Sparkles, Zap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";
import { formatRelativeTime } from "@/lib/utils";
import type { RoomEventMessage } from "@/types/jamsync";

const QUICK_CUES = [
  { label: "Hype", value: "Hype", Icon: Flame },
  { label: "Locked In", value: "Locked In", Icon: Headphones },
  { label: "Clean Mix", value: "Clean Mix", Icon: Sparkles },
  { label: "Drop", value: "Drop", Icon: Zap },
  { label: "Replay", value: "Replay", Icon: Disc3 },
] as const;

interface VibeFeedProps {
  events: RoomEventMessage[];
  wsConnected: boolean;
  onSendVibe: (content: string, reaction: boolean) => void;
}

export function VibeFeed({ events, wsConnected, onSendVibe }: VibeFeedProps) {
  const [message, setMessage] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [events.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = message.trim();
    if (!cleaned || !wsConnected) return;
    onSendVibe(cleaned, false);
    setMessage("");
  };

  const describeEvent = (evt: RoomEventMessage) => {
    const payload = evt.payload || {};
    switch (evt.type) {
      case "CHAT_MESSAGE":
        return { kind: "chat", text: String(payload.content ?? "") };
      case "REACTION_SENT":
        return { kind: "reaction", text: String(payload.content ?? "Cue") };
      case "BROADCAST_STARTED":
        return {
          kind: "system",
          text: `started sharing audio${payload.sourceLabel ? ` · ${String(payload.sourceLabel)}` : ""}`,
        };
      case "BROADCAST_STOPPED":
        return { kind: "system", text: "stopped sharing audio" };
      case "PARTICIPANT_JOINED":
        return { kind: "system", text: "tuned into the room" };
      case "PARTICIPANT_LEFT":
        return { kind: "system", text: "left the room" };
      case "PARTICIPANT_REMOVED":
        return {
          kind: "system",
          text: `removed ${String(payload.displayName ?? "a listener")} from the room`,
        };
      case "PARTICIPANT_ROLE_UPDATED":
        return {
          kind: "system",
          text: `updated ${String(payload.displayName ?? "participant")} role to ${String(payload.role ?? "LISTENER")}`,
        };
      case "HOST_TRANSFERRED":
        return {
          kind: "system",
          text: `transferred host controls to ${String(payload.newHostName ?? "another member")}`,
        };
      case "ROOM_STARTED":
        return { kind: "system", text: "started the listening party" };
      case "ROOM_ENDED":
        return { kind: "system", text: "ended the listening party" };
      case "ROOM_LOCKED":
        return { kind: "system", text: "locked room entry" };
      case "ROOM_UNLOCKED":
        return { kind: "system", text: "unlocked room entry" };
      case "HOST_CONNECTION_CHANGED":
        return {
          kind: "system",
          text: `host connection is ${String(payload.status ?? "updated").toLowerCase()}`,
        };
      default:
        return { kind: "system", text: String(evt.type).toLowerCase().replace(/_/g, " ") };
    }
  };

  return (
    <Card surface="ivory" className="flex flex-col overflow-hidden">
      <CardHeader className="hw-burgundy-bar py-4 text-[#FFF9EF] border-b border-[#641B2B]/20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <LedIndicator tone={wsConnected ? "cream" : "off"} size="xs" />
              <span className="hw-label-cream">Room Telemetry & Listener Cue Log</span>
            </div>
            <CardTitle className="text-xl text-[#FFF9EF] pt-1">Vibe Feed</CardTitle>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_CUES.map(({ label, value, Icon }) => (
              <button
                key={value}
                type="button"
                disabled={!wsConnected}
                onClick={() => onSendVibe(value, true)}
                className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-[#F5EBDD]/30 bg-[#42101D] px-2.5 font-mono text-[10px] uppercase tracking-[0.07em] text-[#F5EBDD] shadow-[inset_0_1px_0_rgba(255,249,239,0.12)] transition hover:bg-[#FFF9EF] hover:text-[#641B2B] active:translate-y-[1px] disabled:opacity-40 cursor-pointer"
              >
                <Icon className="h-3 w-3" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="lounge-scroll h-64 overflow-y-auto space-y-2 rounded-[5px] hw-burgundy-well p-3">
          {events.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-[#DCCBB5]">
              <MessageSquare className="h-4 w-4 text-[#FFF9EF]" />
              <p>Session cue log ready — send a cue or chat message below.</p>
            </div>
          ) : (
            events.map((evt, idx) => {
              const parsed = describeEvent(evt);
              if (parsed.kind === "reaction") {
                return (
                  <div
                    key={`${evt.timestamp}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-[3px] border border-[#F5EBDD]/28 bg-[#641B2B] px-3 py-1.5 text-xs"
                  >
                    <span className="truncate text-[#F5EBDD]">
                      <strong className="font-semibold text-[#FFF9EF]">{evt.actorName}</strong>{" "}
                      triggered cue{" "}
                      <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#FFF9EF]/50 bg-[#FFF9EF] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#641B2B]">
                        {parsed.text}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[#DCCBB5]">
                      {formatRelativeTime(evt.timestamp)}
                    </span>
                  </div>
                );
              }
              if (parsed.kind === "system") {
                return (
                  <div
                    key={`${evt.timestamp}-${idx}`}
                    className="flex items-center justify-between gap-2 px-1 py-0.5 font-mono text-[11px] text-[#DCCBB5]"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Radio className="h-3 w-3 shrink-0 text-[#FFF9EF]" />
                      <strong className="font-medium text-[#FFF9EF]">{evt.actorName}</strong>{" "}
                      {parsed.text}
                    </span>
                    <span className="shrink-0 text-[10px] text-[#DCCBB5]/70">
                      {formatRelativeTime(evt.timestamp)}
                    </span>
                  </div>
                );
              }
              return (
                <div
                  key={`${evt.timestamp}-${idx}`}
                  className="rounded-[4px] border border-[#F5EBDD]/20 bg-[#641B2B]/80 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#FFF9EF]">{evt.actorName}</span>
                    <span className="font-mono text-[10px] text-[#DCCBB5]">
                      {formatRelativeTime(evt.timestamp)}
                    </span>
                  </div>
                  <p className="mt-1 text-[#F5EBDD] leading-relaxed break-words">{parsed.text}</p>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <Input
            placeholder={
              wsConnected ? "Send a message to the room..." : "Connecting room sync..."
            }
            disabled={!wsConnected}
            maxLength={240}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={!wsConnected || !message.trim()} size="default">
            <Send className="h-4 w-4" />
            Send
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
