"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRelativeTime } from "@/lib/utils";
import type { RoomEventMessage } from "@/types/jamsync";

const QUICK_REACTIONS = ["🔥", "🎧", "✨", "⚡", "🪩"];

interface VibeFeedProps {
  events: RoomEventMessage[];
  wsConnected: boolean;
  onSendVibe: (content: string, reaction: boolean) => void;
}

export function VibeFeed({ events, wsConnected, onSendVibe }: VibeFeedProps) {
  const [message, setMessage] = useState("");
  const [recentCue, setRecentCue] = useState<{ id: number; emoji: string } | null>(null);

  const triggerReaction = (emoji: string) => {
    onSendVibe(emoji, true);
    const id = Date.now() + Math.random();
    setRecentCue({ id, emoji });
    setTimeout(() => {
      setRecentCue((curr) => (curr?.id === id ? null : curr));
    }, 1000);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    onSendVibe(message.trim(), false);
    setMessage("");
  };

  const formatEventText = (evt: RoomEventMessage): string => {
    switch (evt.type) {
      case "ROOM_STARTED":
        return `${evt.actorName} opened the listening floor.`;
      case "ROOM_ENDED":
        return `${evt.actorName} ended the session.`;
      case "ROOM_LOCKED":
        return `${evt.actorName} locked room entry.`;
      case "ROOM_UNLOCKED":
        return `${evt.actorName} unlocked room entry.`;
      case "PARTICIPANT_JOINED":
        return `${evt.actorName} joined the room.`;
      case "PARTICIPANT_LEFT":
        return `${evt.actorName} stepped out.`;
      case "PARTICIPANT_REMOVED":
        return `${String(evt.payload.displayName || "A listener")} was removed by ${evt.actorName}.`;
      case "HOST_TRANSFERRED":
        return `Host role passed to ${String(evt.payload.newHostName || "new host")}.`;
      case "HOST_CONNECTION_CHANGED":
        return `connection ${String(evt.payload.connectionStatus || "updated").toLowerCase()}.`;
      case "BROADCAST_STARTED":
        return `${evt.actorName} started sharing ${String(evt.payload.sourceLabel || "audio")}.`;
      case "BROADCAST_STOPPED":
        return `${evt.actorName} stopped sharing audio.`;
      case "REACTION_SENT":
        return `reacted ${String(evt.payload.content || "🔥")}`;
      case "CHAT_MESSAGE":
        return String(evt.payload.content || "");
      default:
        return evt.type;
    }
  };

  return (
    <section className="rounded-[4px] border border-[#F2EFE7]/16 bg-[#22251F]">
      <div className="flex items-center justify-between border-b border-[#F2EFE7]/12 px-5 py-4 sm:px-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#C87552]">
            Lounge Stream
          </p>
          <h3 className="font-display text-xl text-[#F2EFE7]">Room Notes &amp; Vibes</h3>
        </div>

        <div className="flex items-center gap-3">
          {recentCue && (
            <span className="font-mono text-xs text-[#D8E36A]" aria-live="polite">
              Sent {recentCue.emoji}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
              wsConnected ? "text-[#D8E36A]" : "text-[#A6AA9A]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsConnected ? "bg-[#D8E36A]" : "bg-[#A6AA9A]/50"
              }`}
            />
            {wsConnected ? "Synced" : "Connecting"}
          </span>
        </div>
      </div>

      <div className="space-y-3 p-5 sm:p-6">
        <div className="grid grid-cols-5 gap-2">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => triggerReaction(emoji)}
              disabled={!wsConnected}
              className="rounded-[3px] border border-[#F2EFE7]/14 bg-[#171916] py-1.5 text-base hover:border-[#D8E36A]/60 transition-colors cursor-pointer disabled:opacity-40"
              aria-label={`Send reaction ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        <div className="lounge-scroll h-56 overflow-y-auto space-y-2 rounded-[3px] border border-[#F2EFE7]/12 bg-[#171916] p-3.5">
          {events.length === 0 ? (
            <p className="py-16 text-center font-mono text-xs text-[#A6AA9A]">
              Room events, reactions, and listener notes appear here.
            </p>
          ) : (
            events.map((evt, idx) => (
              <div key={`${evt.timestamp}-${idx}`} className="text-xs leading-relaxed">
                <span className="font-medium text-[#D8E36A]">{evt.actorName}</span>{" "}
                <span className="text-[#F2EFE7]/90">{formatEventText(evt)}</span>
                <span className="ml-2 font-mono text-[10px] text-[#A6AA9A]">
                  {formatRelativeTime(evt.timestamp)}
                </span>
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <Input
            placeholder="Write a note to the room..."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={300}
            disabled={!wsConnected}
          />
          <Button
            type="submit"
            size="icon"
            variant="secondary"
            disabled={!wsConnected || !message.trim()}
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </section>
  );
}
