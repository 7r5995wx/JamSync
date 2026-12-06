"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatRelativeTime } from "@/lib/utils";
import type { RoomEventMessage } from "@/types/jamsync";

const QUICK_REACTIONS = ["🔥", "🎧", "💜", "⚡", "🪩"];

interface VibeFeedProps {
  events: RoomEventMessage[];
  wsConnected: boolean;
  onSendVibe: (content: string, reaction: boolean) => void;
}

export function VibeFeed({ events, wsConnected, onSendVibe }: VibeFeedProps) {
  const [message, setMessage] = useState("");
  const [floatingEmoji, setFloatingEmoji] = useState<{ id: number; emoji: string }[]>([]);

  const triggerReaction = (emoji: string) => {
    onSendVibe(emoji, true);
    const id = Date.now() + Math.random();
    setFloatingEmoji((prev) => [...prev.slice(-6), { id, emoji }]);
    setTimeout(() => {
      setFloatingEmoji((prev) => prev.filter((item) => item.id !== id));
    }, 1400);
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
        return `${evt.actorName} started the party!`;
      case "ROOM_ENDED":
        return `${evt.actorName} ended the party.`;
      case "ROOM_LOCKED":
        return `${evt.actorName} locked the room.`;
      case "ROOM_UNLOCKED":
        return `${evt.actorName} unlocked the room.`;
      case "PARTICIPANT_JOINED":
        return `${evt.actorName} tuned in.`;
      case "PARTICIPANT_LEFT":
        return `${evt.actorName} left the party.`;
      case "PARTICIPANT_REMOVED":
        return `${String(evt.payload.displayName || "A participant")} was removed by ${evt.actorName}.`;
      case "HOST_TRANSFERRED":
        return `Host privileges transferred to ${String(evt.payload.newHostName || "new host")}.`;
      case "HOST_CONNECTION_CHANGED":
        return `connection status: ${String(evt.payload.connectionStatus || "UPDATED").toLowerCase()}.`;
      case "BROADCAST_STARTED":
        return `${evt.actorName} started streaming ${String(evt.payload.sourceLabel || "audio")}.`;
      case "BROADCAST_STOPPED":
        return `${evt.actorName} stopped streaming audio.`;
      case "REACTION_SENT":
        return `reacted ${String(evt.payload.content || "🔥")}`;
      case "CHAT_MESSAGE":
        return String(evt.payload.content || "");
      default:
        return evt.type;
    }
  };

  return (
    <Card className="relative overflow-hidden">
      <div className="pointer-events-none absolute right-6 bottom-20 z-10">
        <AnimatePresence>
          {floatingEmoji.map((item) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 0, scale: 0.7 }}
              animate={{ opacity: 1, y: -80, scale: 1.3 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.2 }}
              className="text-2xl"
            >
              {item.emoji}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-fuchsia-400" />
            Live Vibe Feed
          </CardTitle>
          <span className={`text-[11px] ${wsConnected ? "text-emerald-400" : "text-slate-500"}`}>
            {wsConnected ? "● Real-time Sync" : "○ Connecting..."}
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex items-center gap-1.5">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => triggerReaction(emoji)}
              disabled={!wsConnected}
              className="flex-1 rounded-xl border border-white/10 bg-white/5 py-1.5 text-base hover:bg-white/15 transition cursor-pointer disabled:opacity-40"
            >
              {emoji}
            </button>
          ))}
        </div>

        <div className="h-56 overflow-y-auto space-y-2 rounded-xl border border-white/10 bg-black/30 p-3">
          {events.length === 0 ? (
            <p className="text-center text-xs text-slate-500 py-16">
              Reactions, joins, and party chat appear here in real time.
            </p>
          ) : (
            events.map((evt, idx) => (
              <div key={`${evt.timestamp}-${idx}`} className="text-xs leading-relaxed">
                <span className="font-semibold text-violet-300">{evt.actorName}</span>{" "}
                <span className="text-slate-300">{formatEventText(evt)}</span>
                <span className="ml-2 text-[10px] text-slate-500">{formatRelativeTime(evt.timestamp)}</span>
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <Input
            placeholder="Drop a vibe in chat..."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={300}
            disabled={!wsConnected}
          />
          <Button type="submit" size="icon" disabled={!wsConnected || !message.trim()}>
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
