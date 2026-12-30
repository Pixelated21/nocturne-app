import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { Input } from "@nocturne/ui/components/input";
import { Avatar } from "@nocturne/ui/components/social";
import { Tag } from "@nocturne/ui/components/tag";
import { Lock, Mic, MicOff } from "lucide-react";
import * as React from "react";

export type Room = "lobby" | "live" | "reconnecting" | "host_away" | "removed" | "ended" | "full" | "no_relay";

export const roomStates: Record<Room, { title: string; body: string }> = {
  lobby: { title: "Waiting for the host to share", body: "The shared screen appears here. Chat works now." },
  live: { title: "Sharing is live", body: "The host's shared screen appears here." },
  reconnecting: { title: "Reconnecting", body: "Chat and the shared screen return when the connection does." },
  host_away: { title: "Host away", body: "The party ends if the host is not back within 5 minutes." },
  removed: { title: "You were removed from this party", body: "You cannot rejoin it." },
  ended: { title: "This party has ended", body: "Start a new one or find another public party." },
  full: { title: "This party is full", body: "Try again when someone leaves." },
  no_relay: { title: "Could not connect to the host", body: "No relay server is available, so some networks cannot connect. Try another network." },
};

/** Where the shared screen goes. It has no playback controls: Nocturne does not play video. */
export function PartyStage({ room, note }: { room: Room; note?: string }) {
  return (
    <div role="status" className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-md border border-line bg-surface p-4 text-center">
      <Tag ink={room === "live" ? "pink" : "cream"}>{room === "live" ? "Live" : "Party"}</Tag>
      <p className="text-base font-extrabold md:text-xl">{roomStates[room].title}</p>
      <p className="max-w-md text-xs text-muted-foreground md:text-sm">{note ?? roomStates[room].body}</p>
    </div>
  );
}

export function PartyControls({ host, sharing, voice }: { host: boolean; sharing?: boolean; voice?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {host ? <Button variant={sharing ? "secondary" : "default"}>{sharing ? "Stop sharing" : "Share screen"}</Button> : null}
      <Button variant="secondary" aria-pressed={voice}>
        {voice ? <Mic /> : <MicOff />}
        {voice ? "Voice on" : "Voice off"}
      </Button>
      {host ? (
        <Button variant="secondary">
          <Lock /> Lock
        </Button>
      ) : null}
      <Button variant="secondary">{host ? "Copy join code" : "Leave"}</Button>
      {host ? <Button variant="destructive">End party</Button> : null}
    </div>
  );
}

export function MemberList({ members, host, onMute, onRemove }: {
  members: { name: string; role: "Host" | "Guest"; voice: boolean; muted?: boolean; speaking?: boolean; away?: boolean }[];
  host: boolean;
  /** Mute is offered for a guest with voice on, or one already muted. */
  onMute?: (name: string, muted: boolean) => void;
  /** Without it the preview's controls are drawn. */
  onRemove?: (name: string) => void;
}) {
  return (
    <ul className="space-y-2">
      {members.map((m) => (
        <li key={m.name} className="flex min-h-11 flex-wrap items-center gap-3 text-sm">
          <span className={m.speaking ? "rounded-md ring-2 ring-pink ring-offset-2 ring-offset-background" : "rounded-md"}>
            <Avatar name={m.name} />
          </span>
          <span className="flex-1">
            @{m.name}
            <span className="block text-xs text-muted-foreground">
              {m.role}
              {m.muted ? ", muted by host" : m.voice ? ", voice on" : ""}
              {m.speaking ? ", speaking" : ""}
              {m.away ? ", not connected" : ""}
            </span>
          </span>
          {host && m.role === "Guest" ? (
            <>
              {!onRemove || (onMute && (m.voice || m.muted)) ? (
                <Button
                  variant="ghost"
                  aria-label={onRemove ? `${m.muted ? "Unmute" : "Mute"} @${m.name}` : undefined}
                  onClick={() => onMute?.(m.name, !m.muted)}
                >
                  {m.muted ? "Unmute" : "Mute"}
                </Button>
              ) : null}
              <Button variant="ghost" aria-label={onRemove ? `Remove @${m.name}` : undefined} onClick={() => onRemove?.(m.name)}>
                Remove
              </Button>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

type ChatLine = { id?: string; from: string | null; text: string; time: string };

export function ChatPanel({ messages, onSend, status, unsent = [], onResend }: {
  messages: ChatLine[];
  /** Without it the form is drawn but sends nothing, as in the preview. */
  onSend?: (text: string) => void;
  /** Why a message would wait, when the connection is not there. */
  status?: string;
  /** Refused by the server: nothing typed is thrown away. */
  unsent?: { id: string; text: string }[];
  onResend?: (id: string) => void;
}) {
  const [text, setText] = React.useState("");
  const log = React.useRef<HTMLOListElement>(null);
  /** Follow new messages unless the reader has scrolled back. */
  const follow = React.useRef(true);
  const last = messages.at(-1);
  const newest = last?.id ?? last?.time;
  React.useEffect(() => {
    if (log.current && follow.current && newest) log.current.scrollTop = log.current.scrollHeight;
  }, [newest]);
  return (
    <section aria-labelledby="chat" className="flex flex-col rounded-md bg-card">
      <h2 id="chat" className="border-b border-line p-4 text-base">
        Chat
      </h2>
      <ol
        ref={log}
        aria-live="polite"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling log must be reachable by keyboard
        tabIndex={0}
        aria-label="Messages"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          follow.current = scrollHeight - scrollTop - clientHeight < 40;
        }}
        className="max-h-80 flex-1 space-y-3 overflow-y-auto p-4"
      >
        {messages.map((m) => (
          <li key={m.id ?? `${m.time}${m.from}`} className="text-sm break-words">
            {m.from === null ? (
              <p className="text-xs text-muted-foreground">{m.text}</p>
            ) : (
              <>
                <strong>@{m.from}</strong> <span className="text-xs text-muted-foreground">{m.time}</span>
                <p>{m.text}</p>
              </>
            )}
          </li>
        ))}
      </ol>
      {unsent.length ? (
        <ul aria-label="Not sent" className="space-y-1 px-4 pb-2">
          {unsent.map((m) => (
            <li key={m.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block text-xs font-semibold text-destructive">Not sent</span>
                {m.text}
              </span>
              <Button variant="ghost" aria-label={`Send again: ${m.text}`} onClick={() => onResend?.(m.id)}>
                Send again
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {status ? (
        <p role="status" className="px-4 pb-2 text-xs text-muted-foreground">
          {status}
        </p>
      ) : null}
      <form
        className="flex gap-2 border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          const said = text.trim();
          if (!said || !onSend) return;
          follow.current = true;
          onSend(said);
          setText("");
        }}
      >
        <Input aria-label="Message" placeholder="Message" maxLength={500} autoComplete="off" className="flex-1" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="cream">
          Send
        </Button>
      </form>
    </section>
  );
}

export function PartyCard({ name, detail, href, full, action }: {
  name: string;
  detail: string;
  href: string;
  full?: boolean;
  /** Replaces the plain Join link. */
  action?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-md bg-card p-4">
      <div className="min-w-40 flex-1">
        <h3 className="text-base">{name}</h3>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      {action ? (
        action
      ) : full ? (
        <Tag ink="cream">Full</Tag>
      ) : (
        <a href={href} className={buttonVariants({ variant: "secondary" })}>
          Join
        </a>
      )}
    </li>
  );
}
