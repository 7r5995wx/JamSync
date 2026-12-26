"use client";

import { useEffect, useState } from "react";
import { Globe, Lock, X } from "lucide-react";
import { jamSyncApi, formatClientError } from "@/lib/api";
import type { RoomDetailResponse, RoomVisibility } from "@/types/jamsync";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LedIndicator } from "@/components/ui/led-indicator";
import { TactileSwitch } from "@/components/ui/tactile-switch";
import { RotaryKnob } from "@/components/ui/rotary-knob";

interface CreateRoomModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (detail: RoomDetailResponse) => void;
}

export function CreateRoomModal({ open, onClose, onCreated }: CreateRoomModalProps) {
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<RoomVisibility>("PUBLIC");
  const [maxParticipants, setMaxParticipants] = useState(40);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Please give your listening party a title.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const detail = await jamSyncApi.createRoom(name.trim(), visibility, maxParticipants);
      setName("");
      onCreated(detail);
    } catch (err) {
      setError(formatClientError(err, "Unable to create listening room."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#060708]/82 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-room-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-[6px] hw-faceplate shadow-[0_28px_70px_rgba(0,0,0,0.8)] overflow-hidden"
      >
        {/* Top Rack Faceplate Header */}
        <div className="flex items-start justify-between border-b border-white/[0.08] hw-brushed-strip px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <LedIndicator tone="amber" size="xs" />
              <p className="hw-engraved">Session Bay · Room Patch</p>
            </div>
            <h2 id="create-room-title" className="mt-1 font-display text-2xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
              Host a Listening Room
            </h2>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close modal">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          <div>
            <label htmlFor="room-title-input" className="hw-engraved block mb-2">
              Room Title
            </label>
            <Input
              id="room-title-input"
              placeholder="e.g. Late Night Vinyl & B-Sides"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <span className="hw-engraved block">Broadcast Access Mode</span>
            <TactileSwitch
              checked={visibility === "PUBLIC"}
              onCheckedChange={(isPublic) => setVisibility(isPublic ? "PUBLIC" : "PRIVATE")}
              label={visibility === "PUBLIC" ? "Public Directory Channel" : "Private Invite Channel"}
              onLabel="PUBLIC"
              offLabel="PRIVATE"
              tone={visibility === "PUBLIC" ? "emerald" : "amber"}
              description={
                visibility === "PUBLIC"
                  ? "Listed in the open JamSync lounge directory"
                  : "Accessible only by room code or signed invite link"
              }
            />
            <div className="flex items-center gap-4 pt-0.5 font-mono text-[10px] text-[#88929E]">
              <button
                type="button"
                onClick={() => setVisibility("PUBLIC")}
                className={`inline-flex items-center gap-1 cursor-pointer ${
                  visibility === "PUBLIC" ? "text-[#5CE6A8]" : "hover:text-[#F2EDE2]"
                }`}
              >
                <Globe className="h-3 w-3" />
                Public Directory
              </button>
              <button
                type="button"
                onClick={() => setVisibility("PRIVATE")}
                className={`inline-flex items-center gap-1 cursor-pointer ${
                  visibility === "PRIVATE" ? "text-[#F0BC6B]" : "hover:text-[#F2EDE2]"
                }`}
              >
                <Lock className="h-3 w-3" />
                Private Invite
              </button>
            </div>
          </div>

          {/* Listener Capacity Bay with synced Rotary Dial + Range Fader */}
          <div className="rounded-[5px] hw-gunmetal p-4">
            <div className="flex flex-col sm:flex-row items-center gap-5">
              <RotaryKnob
                value={maxParticipants}
                onChange={setMaxParticipants}
                min={2}
                max={200}
                step={2}
                defaultValue={40}
                size="md"
                accent="amber"
                label="Capacity"
                readout={`${maxParticipants} MAX`}
              />

              <div className="flex-1 w-full space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="room-capacity-slider" className="hw-engraved">
                    Listener Capacity Limit
                  </label>
                  <span className="font-mono text-xs tabular-nums text-[#F0BC6B]">
                    {maxParticipants} listeners
                  </span>
                </div>
                <input
                  id="room-capacity-slider"
                  type="range"
                  min={2}
                  max={200}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Number(e.target.value))}
                  className="lounge-slider w-full cursor-pointer"
                />
                <p className="text-[11px] text-[#88929E]">
                  Drag the rotary dial or slide the fader to allocate listener seats (2–200).
                </p>
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[4px] border border-[#D95D4B]/55 bg-[#1F100E] px-3.5 py-2.5 text-xs text-[#F5B0A6]"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.08] pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Initializing Bay..." : "Open Listening Room"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
